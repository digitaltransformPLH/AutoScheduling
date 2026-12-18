using System.Diagnostics;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;
using WorkforcePlanning.Application.Options;

namespace WorkforcePlanning.Infrastructure.Services;

public class SchedulingRunService : ISchedulingRunService
{
    private static readonly SemaphoreSlim GlobalEngineLock = new(1, 1);

    private readonly string _connectionString;
    private readonly SchedulingOptions _options;
    private readonly ISchedulingReadService _read;
    private readonly ILogger<SchedulingRunService> _logger;

    public SchedulingRunService(
        IConfiguration configuration,
        IOptions<SchedulingOptions> options,
        ISchedulingReadService read,
        ILogger<SchedulingRunService> logger)
    {
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required.");
        _options = options.Value;
        _read = read;
        _logger = logger;
    }

    public async Task<SchedulingRunDto> StartRunAsync(
        StartSchedulingRunRequest request,
        string requestedByEmail,
        CancellationToken cancellationToken = default)
    {
        var store = request.StoreCode.Trim();
        var week = ParseWeekMonday(request.WeekStart);
        EnsurePlanningWindow(week);
        var awRaw = string.IsNullOrWhiteSpace(request.AvailabilityWeek)
            ? _options.DefaultAvailabilityWeek
            : request.AvailabilityWeek;
        DateOnly? availabilityWeek = string.IsNullOrWhiteSpace(awRaw) ? null : ParseWeekMonday(awRaw);

        await using var conn = new SqlConnection(_connectionString);
        await conn.OpenAsync(cancellationToken);

        var busy = await conn.QuerySingleOrDefaultAsync<int?>(new CommandDefinition(
            """
            SELECT TOP 1 RunId FROM sched.vw_engine_runs
            WHERE StoreCode = @s AND WeekStart = @w AND Status IN ('queued','running')
            """,
            new { s = store, w = week.ToDateTime(TimeOnly.MinValue) },
            cancellationToken: cancellationToken));

        if (busy.HasValue)
            throw new InvalidOperationException($"store {store} tuần {week:yyyy-MM-dd} đang được xếp lịch (run {busy.Value})");

        string? demandMethod = null;
        var rawMethod = request.DemandMethod?.Trim().ToLowerInvariant();
        if (!string.IsNullOrEmpty(rawMethod))
        {
            if (rawMethod is not ("cpch" or "tcph"))
                throw new ArgumentException("Cách tính nhu cầu không hợp lệ (chỉ nhận cpch / tcph).");
            demandMethod = rawMethod;
        }

        var priority = request.Priority?.Trim().ToLowerInvariant();
        if (!string.IsNullOrEmpty(priority) && priority is not ("target" or "coverage"))
            throw new ArgumentException("Cách xếp không hợp lệ (chỉ nhận target / coverage).");

        var now = DateTime.Now;
        var runId = await conn.QuerySingleAsync<int>(new CommandDefinition(
            """
            INSERT INTO sched.engine_run (StoreCode, WeekStart, AvailabilityWeek, Status, RequestedBy, RequestedAt)
            OUTPUT INSERTED.RunId
            VALUES (@s, @w, @a, 'queued', @u, @t)
            """,
            new
            {
                s = store,
                w = week.ToDateTime(TimeOnly.MinValue),
                a = availabilityWeek?.ToDateTime(TimeOnly.MinValue),
                u = requestedByEmail,
                t = now
            },
            cancellationToken: cancellationToken));

        var keepBoth = request.KeepBoth;
        _ = Task.Run(() => ExecutePythonRunAsync(runId, store, week, availabilityWeek, requestedByEmail, demandMethod, priority, keepBoth));

        var run = await _read.GetRunAsync(runId, cancellationToken);
        return run ?? throw new InvalidOperationException($"run {runId} not found after create");
    }

    /// <summary>SPEC 8.4: only weeks after the current one (Vietnam time) can be scheduled, unless Scheduling:BackTest.
    /// Checked here so a past week never reaches the engine (a blocked run used to replace the stored schedule).</summary>
    private void EnsurePlanningWindow(DateOnly week)
    {
        if (_options.BackTest) return;
        var first = FirstPlanningWeek(DateTime.UtcNow);
        if (week < first) throw new PlanningWindowException(week, first);
    }

    /// <summary>Monday after the current week (Asia/Ho_Chi_Minh).</summary>
    public static DateOnly FirstPlanningWeek(DateTime utcNow)
    {
        TimeZoneInfo tz;
        try { tz = TimeZoneInfo.FindSystemTimeZoneById("SE Asia Standard Time"); }
        catch (TimeZoneNotFoundException) { tz = TimeZoneInfo.FindSystemTimeZoneById("Asia/Ho_Chi_Minh"); }
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(utcNow, tz));
        var monday = today.AddDays(-(((int)today.DayOfWeek + 6) % 7));
        return monday.AddDays(7);
    }

    private async Task ExecutePythonRunAsync(
        int runId,
        string store,
        DateOnly week,
        DateOnly? availabilityWeek,
        string user,
        string? demandMethod,
        string? priority = null,
        bool keepBoth = false)
    {
        await GlobalEngineLock.WaitAsync();
        string? failure = null;
        try
        {
            var repoRoot = FindRepoRoot(_options.EngineRoot);
            if (repoRoot is null)
            {
                failure = "Không tìm thấy engine Python: đặt Scheduling:EngineRoot = thư mục chứa auto_scheduling/auto_scheduling/service.py.";
                _logger.LogError("Run {RunId}: {Failure} (app folder {Dir})", runId, failure, AppContext.BaseDirectory);
                return;
            }
            var weekIso = week.ToString("yyyy-MM-dd");
            var storeEsc = store.Replace("'", "\\'");
            var userEsc = user.Replace("'", "\\'");
            var awLine = availabilityWeek.HasValue
                ? $"aw = date.fromisoformat('{availabilityWeek:yyyy-MM-dd}')"
                : "aw = None";
            var script = $"""
                from datetime import date
                from auto_scheduling.db import get_engine
                from auto_scheduling.service import execute_run
                {awLine}
                execute_run({runId}, '{storeEsc}', date.fromisoformat('{weekIso}'), aw, '{userEsc}', None, get_engine())
                """;
            var scriptPath = Path.Combine(Path.GetTempPath(), $"sched-run-{runId}-{Guid.NewGuid():N}.py");
            await File.WriteAllTextAsync(scriptPath, script);

            try
            {
            var psi = new ProcessStartInfo
            {
                FileName = _options.PythonExecutable,
                Arguments = $"\"{scriptPath}\"",
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
                WorkingDirectory = repoRoot
            };
            SetEngineEnvironment(psi, repoRoot, demandMethod, priority, keepBoth);

            using var proc = Process.Start(psi);
            if (proc is null)
            {
                failure = $"Không chạy được Python ({_options.PythonExecutable}).";
                _logger.LogError("Failed to start Python engine for run {RunId}", runId);
                return;
            }

            var stdoutTask = proc.StandardOutput.ReadToEndAsync();
            var stderrTask = proc.StandardError.ReadToEndAsync();
            await proc.WaitForExitAsync();
            var stdout = await stdoutTask;
            var stderr = await stderrTask;
            if (proc.ExitCode != 0)
            {
                _logger.LogWarning("Python run {RunId} exit {Code}: {Err} {Out}", runId, proc.ExitCode, stderr, stdout);
                failure = $"Engine Python lỗi (exit {proc.ExitCode}): {LastLine(stderr) ?? LastLine(stdout) ?? "không có thông báo"}";
            }
            }
            finally
            {
                try { File.Delete(scriptPath); } catch { /* ignore */ }
            }
        }
        catch (Exception ex)
        {
            failure = $"Không chạy được engine Python: {ex.Message}";
            _logger.LogError(ex, "Python engine run {RunId} failed", runId);
        }
        finally
        {
            // Python marks the run failed itself once it is running; this covers a Python that never got that far
            // (wrong PythonExecutable / EngineRoot, missing packages, DB login) so the store-week is not left "queued".
            if (failure is not null)
                await MarkFailedAsync(runId, failure);
            GlobalEngineLock.Release();
        }
    }

    private const string EditResultMark = "##SHIFT_EDIT_RESULT##";

    public async Task<ShiftEditBatchResultDto> EditShiftsAsync(
        string storeCode,
        DateOnly weekStart,
        ShiftEditBatchRequest request,
        string editedByEmail,
        CancellationToken cancellationToken = default)
    {
        if (request.Edits.Count == 0)
            return new ShiftEditBatchResultDto { Message = "Chưa có thay đổi nào" };
        if (request.Edits.Count > 500)
            return new ShiftEditBatchResultDto { Message = "Quá nhiều thay đổi trong một lần lưu" };
        foreach (var e in request.Edits)
        {
            if (e.Action is not ("set" or "off"))
                return new ShiftEditBatchResultDto { Message = "Thao tác không hợp lệ" };
            if (!DateOnly.TryParseExact(e.WorkDate, "yyyy-MM-dd", out _))
                return new ShiftEditBatchResultDto { Message = "Ngày không hợp lệ" };
        }

        return await RunEditEngineAsync(storeCode, weekStart, new
        {
            store = storeCode,
            week = weekStart.ToString("yyyy-MM-dd"),
            user = editedByEmail,
            dryRun = request.DryRun,
            edits = request.Edits.Select(e => new
            {
                employeeId = e.EmployeeId,
                workDate = e.WorkDate,
                action = e.Action,
                startTime = e.StartTime,
                endTime = e.EndTime,
                note = e.Note,
                reasonCode = e.ReasonCode
            })
        }, cancellationToken);
    }

    public Task<ShiftEditBatchResultDto> UpdateScheduleAsync(
        string storeCode,
        DateOnly weekStart,
        bool dryRun,
        string editedByEmail,
        CancellationToken cancellationToken = default) =>
        RunEditEngineAsync(storeCode, weekStart, new
        {
            mode = "update",
            store = storeCode,
            week = weekStart.ToString("yyyy-MM-dd"),
            user = editedByEmail,
            dryRun
        }, cancellationToken);

    public Task<ShiftEditBatchResultDto> SwitchVersionAsync(
        string storeCode,
        DateOnly weekStart,
        string byEmail,
        CancellationToken cancellationToken = default) =>
        RunEditEngineAsync(storeCode, weekStart, new
        {
            mode = "switch",
            store = storeCode,
            week = weekStart.ToString("yyyy-MM-dd"),
            user = byEmail
        }, cancellationToken);

    private const string BacktestResultMark = "##BACKTEST_COMPARE##";

    public async Task<BacktestRunResultDto> RunBacktestCompareAsync(string storeCode, DateOnly weekStart, string palexyFilePath,
        string sourceName, string byEmail, CancellationToken cancellationToken = default)
    {
        var repoRoot = FindRepoRoot(_options.EngineRoot);
        if (repoRoot is null)
            return new BacktestRunResultDto(false, "Không tìm thấy engine Python (Scheduling:EngineRoot).");

        var reqPath = Path.Combine(Path.GetTempPath(), $"sched-backtest-{Guid.NewGuid():N}.json");
        var scriptPath = Path.ChangeExtension(reqPath, ".py");
        await File.WriteAllTextAsync(reqPath, System.Text.Json.JsonSerializer.Serialize(new
        {
            store = storeCode,
            week = weekStart.ToString("yyyy-MM-dd"),
            file = palexyFilePath,
            user = byEmail,
            sourceName
        }), cancellationToken);
        await File.WriteAllTextAsync(scriptPath,
            "from auto_scheduling.service import backtest_compare_from_file\n"
            + $"print(backtest_compare_from_file(r'{reqPath}'))\n", cancellationToken);

        if (!await GlobalEngineLock.WaitAsync(TimeSpan.FromMinutes(3), cancellationToken))
            return new BacktestRunResultDto(false, "Engine đang bận xếp lịch, thử lại sau.");
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = _options.PythonExecutable,
                Arguments = $"\"{scriptPath}\"",
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
                WorkingDirectory = repoRoot
            };
            SetEngineEnvironment(psi, repoRoot, "cpch");
            psi.Environment["PYTHONIOENCODING"] = "utf-8";
            psi.StandardOutputEncoding = System.Text.Encoding.UTF8;
            using var proc = Process.Start(psi);
            if (proc is null)
                return new BacktestRunResultDto(false, $"Không chạy được Python ({_options.PythonExecutable}).");
            var stdoutTask = proc.StandardOutput.ReadToEndAsync(cancellationToken);
            var stderrTask = proc.StandardError.ReadToEndAsync(cancellationToken);
            await proc.WaitForExitAsync(cancellationToken);
            var stdout = await stdoutTask;
            var stderr = await stderrTask;
            var line = stdout.Split('\n').Select(l => l.Trim()).LastOrDefault(l => l.StartsWith(BacktestResultMark));
            if (line is null)
            {
                _logger.LogWarning("Backtest compare {Store} {Week}: no result (exit {Code}) {Err}", storeCode, weekStart, proc.ExitCode, stderr);
                return new BacktestRunResultDto(false, $"Engine Python lỗi: {LastLine(stderr) ?? LastLine(stdout) ?? "không có thông báo"}");
            }
            using var doc = System.Text.Json.JsonDocument.Parse(line[BacktestResultMark.Length..]);
            var ok = doc.RootElement.TryGetProperty("ok", out var o) && o.GetBoolean();
            var msg = doc.RootElement.TryGetProperty("message", out var m) && m.ValueKind == System.Text.Json.JsonValueKind.String ? m.GetString() : null;
            return new BacktestRunResultDto(ok, msg);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "Backtest compare {Store} {Week} failed", storeCode, weekStart);
            return new BacktestRunResultDto(false, $"Không chạy được engine Python: {ex.Message}");
        }
        finally
        {
            GlobalEngineLock.Release();
            try { File.Delete(reqPath); File.Delete(scriptPath); } catch { /* ignore */ }
        }
    }

    private const string CompareResultMark = "##PRIORITY_COMPARE##";

    public async Task<PriorityCompareDto> ComparePrioritiesAsync(string storeCode, DateOnly weekStart, CancellationToken cancellationToken = default)
    {
        var repoRoot = FindRepoRoot(_options.EngineRoot);
        if (repoRoot is null)
            return new PriorityCompareDto { Message = "Không tìm thấy engine Python (Scheduling:EngineRoot)." };

        var reqPath = Path.Combine(Path.GetTempPath(), $"sched-compare-{Guid.NewGuid():N}.json");
        var scriptPath = Path.ChangeExtension(reqPath, ".py");
        await File.WriteAllTextAsync(reqPath, System.Text.Json.JsonSerializer.Serialize(new
        {
            store = storeCode,
            week = weekStart.ToString("yyyy-MM-dd"),
            availabilityWeek = string.IsNullOrWhiteSpace(_options.DefaultAvailabilityWeek) ? null : _options.DefaultAvailabilityWeek.Trim()
        }), cancellationToken);
        await File.WriteAllTextAsync(scriptPath,
            "from auto_scheduling.service import compare_priorities_from_file\n"
            + $"print(compare_priorities_from_file(r'{reqPath}'))\n", cancellationToken);

        // two plans take a while and share the one-engine lock with runs
        if (!await GlobalEngineLock.WaitAsync(TimeSpan.FromMinutes(3), cancellationToken))
            return new PriorityCompareDto { Message = "Engine đang bận xếp lịch, thử lại sau." };
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = _options.PythonExecutable,
                Arguments = $"\"{scriptPath}\"",
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
                WorkingDirectory = repoRoot
            };
            SetEngineEnvironment(psi, repoRoot, "cpch");
            psi.Environment["PYTHONIOENCODING"] = "utf-8";
            psi.StandardOutputEncoding = System.Text.Encoding.UTF8;
            using var proc = Process.Start(psi);
            if (proc is null)
                return new PriorityCompareDto { Message = $"Không chạy được Python ({_options.PythonExecutable})." };
            var stdoutTask = proc.StandardOutput.ReadToEndAsync(cancellationToken);
            var stderrTask = proc.StandardError.ReadToEndAsync(cancellationToken);
            await proc.WaitForExitAsync(cancellationToken);
            var stdout = await stdoutTask;
            var stderr = await stderrTask;
            var line = stdout.Split('\n').Select(l => l.Trim()).LastOrDefault(l => l.StartsWith(CompareResultMark));
            if (line is null)
            {
                _logger.LogWarning("Priority compare {Store} {Week}: no result (exit {Code}) {Err}", storeCode, weekStart, proc.ExitCode, stderr);
                return new PriorityCompareDto { Message = $"Engine Python lỗi: {LastLine(stderr) ?? LastLine(stdout) ?? "không có thông báo"}" };
            }
            return System.Text.Json.JsonSerializer.Deserialize<PriorityCompareDto>(line[CompareResultMark.Length..],
                new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true })
                ?? new PriorityCompareDto { Message = "Kết quả không đọc được" };
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "Priority compare {Store} {Week} failed", storeCode, weekStart);
            return new PriorityCompareDto { Message = $"Không chạy được engine Python: {ex.Message}" };
        }
        finally
        {
            GlobalEngineLock.Release();
            try { File.Delete(reqPath); File.Delete(scriptPath); } catch { /* ignore */ }
        }
    }

    /// <summary>Runs auto_scheduling.service.edit_shift_from_file with a JSON request (manual edits or "Cập nhật lịch")
    /// and reads its one result line.</summary>
    private async Task<ShiftEditBatchResultDto> RunEditEngineAsync(
        string storeCode,
        DateOnly weekStart,
        object request,
        CancellationToken cancellationToken)
    {
        var repoRoot = FindRepoRoot(_options.EngineRoot);
        if (repoRoot is null)
            return new ShiftEditBatchResultDto { Message = "Không tìm thấy engine Python (Scheduling:EngineRoot)." };

        var reqPath = Path.Combine(Path.GetTempPath(), $"sched-edit-{Guid.NewGuid():N}.json");
        var scriptPath = Path.ChangeExtension(reqPath, ".py");
        var payload = System.Text.Json.JsonSerializer.Serialize(request);
        await File.WriteAllTextAsync(reqPath, payload, cancellationToken);
        await File.WriteAllTextAsync(scriptPath,
            "from auto_scheduling.service import edit_shift_from_file\n"
            + $"print(edit_shift_from_file(r'{reqPath}'))\n", cancellationToken);

        // one engine process at a time (shared with runs): an edit waits for a run of another store to finish
        if (!await GlobalEngineLock.WaitAsync(TimeSpan.FromMinutes(2), cancellationToken))
            return new ShiftEditBatchResultDto { Message = "Engine đang bận xếp lịch, thử lại sau." };
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = _options.PythonExecutable,
                Arguments = $"\"{scriptPath}\"",
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
                WorkingDirectory = repoRoot
            };
            SetEngineEnvironment(psi, repoRoot);
            psi.Environment["PYTHONIOENCODING"] = "utf-8";
            psi.StandardOutputEncoding = System.Text.Encoding.UTF8;
            using var proc = Process.Start(psi);
            if (proc is null)
                return new ShiftEditBatchResultDto { Message = $"Không chạy được Python ({_options.PythonExecutable})." };
            var stdoutTask = proc.StandardOutput.ReadToEndAsync(cancellationToken);
            var stderrTask = proc.StandardError.ReadToEndAsync(cancellationToken);
            await proc.WaitForExitAsync(cancellationToken);
            var stdout = await stdoutTask;
            var stderr = await stderrTask;
            var line = stdout.Split('\n').Select(l => l.Trim()).LastOrDefault(l => l.StartsWith(EditResultMark));
            if (line is null)
            {
                _logger.LogWarning("Shift edit {Store} {Week}: no result (exit {Code}) {Err}", storeCode, weekStart, proc.ExitCode, stderr);
                return new ShiftEditBatchResultDto { Message = $"Engine Python lỗi: {LastLine(stderr) ?? LastLine(stdout) ?? "không có thông báo"}" };
            }
            var result = System.Text.Json.JsonSerializer.Deserialize<ShiftEditBatchResultDto>(line[EditResultMark.Length..],
                new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true });
            return result ?? new ShiftEditBatchResultDto { Message = "Kết quả không đọc được" };
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "Shift edit {Store} {Week} failed", storeCode, weekStart);
            return new ShiftEditBatchResultDto { Message = $"Không chạy được engine Python: {ex.Message}" };
        }
        finally
        {
            GlobalEngineLock.Release();
            try { File.Delete(reqPath); File.Delete(scriptPath); } catch { /* ignore */ }
        }
    }

    /// <summary>Settings of the Python engine come from appsettings (Scheduling:*), not from the repo .env: an environment
    /// variable wins over .env in the engine, so the deployed API decides back-test (past weeks) and the reused busy week.</summary>
    private void SetEngineEnvironment(ProcessStartInfo psi, string repoRoot, string? demandMethod = null, string? priority = null, bool keepBoth = false)
    {
        psi.Environment["SCHED_SQL_CONN"] = _connectionString;
        psi.Environment["PYTHONPATH"] = Path.Combine(repoRoot, "auto_scheduling");
        psi.Environment["SCHED_ALLOW_PAST_WEEKS"] = _options.BackTest ? "true" : "false";
        // always set: empty = busy data of the schedule week itself (a value in the repo .env must not leak in)
        psi.Environment["SCHED_DEFAULT_AVAILABILITY_WEEK"] = _options.DefaultAvailabilityWeek?.Trim() ?? "";
        // always set: a value on this run wins; otherwise the chain setting. A repo .env must not leak in.
        // always set: empty = the engine default (coverage first); a repo .env must not leak in
        psi.Environment["SCHED_CPCH_PRIORITY"] = priority ?? "";
        psi.Environment["SCHED_KEEP_BOTH"] = keepBoth ? "true" : "false";
        psi.Environment["SCHED_DEMAND_METHOD"] = string.IsNullOrEmpty(demandMethod) ? ReadDemandMethod() : demandMethod;
    }

    /// <summary>Current chain setting (sched.vw_demand_method_current). Empty table -> cpch, the engine default.</summary>
    private string ReadDemandMethod()
    {
        try
        {
            using var conn = new SqlConnection(_connectionString);
            conn.Open();
            var method = conn.ExecuteScalar<string>("SELECT TOP 1 Method FROM sched.vw_demand_method_current");
            return string.IsNullOrWhiteSpace(method) ? "cpch" : method.Trim().ToLowerInvariant();
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Could not read the demand method; the engine default (cpch) is used");
            return "cpch";
        }
    }

    private async Task MarkFailedAsync(int runId, string message)
    {
        try
        {
            await using var conn = new SqlConnection(_connectionString);
            await conn.OpenAsync();
            await conn.ExecuteAsync(
                """
                UPDATE sched.engine_run SET Status = 'failed', FinishedAt = @t, Message = @m
                WHERE RunId = @id AND Status IN ('queued', 'running')
                """,
                new { id = runId, t = DateTime.Now, m = message.Length > 2000 ? message[..2000] : message });
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Could not mark run {RunId} failed", runId);
        }
    }

    private static string? LastLine(string? text) =>
        text?.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).LastOrDefault();

    private static DateOnly ParseWeekMonday(string week)
    {
        if (!DateOnly.TryParseExact(week, "yyyy-MM-dd", out var d))
            throw new ArgumentException("week must be YYYY-MM-DD");
        if (d.DayOfWeek != DayOfWeek.Monday)
            throw new ArgumentException("week must be a Monday");
        return d;
    }

    private static bool HasEngine(string root) =>
        File.Exists(Path.Combine(root, "auto_scheduling", "auto_scheduling", "service.py"));

    /// <summary>Scheduling:EngineRoot if set, else the first parent of the app folder (or the working directory) that
    /// holds the engine package; null when not found.</summary>
    private static string? FindRepoRoot(string? configured)
    {
        if (!string.IsNullOrWhiteSpace(configured))
            return HasEngine(configured) ? Path.GetFullPath(configured) : null;
        foreach (var start in new[] { AppContext.BaseDirectory, Directory.GetCurrentDirectory() })
        {
            for (var dir = new DirectoryInfo(start); dir is not null; dir = dir.Parent)
                if (HasEngine(dir.FullName))
                    return dir.FullName;
        }
        return null;
    }
}