using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;
using WorkforcePlanning.Domain.Constants;

namespace WorkforcePlanning.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/v1/sched")]
public class SchedulingController : ControllerBase
{
    private readonly ISchedulingReadService _read;
    private readonly ISchedulingRunService _runs;
    private readonly ISchedulingFile2ExportService _file2;
    private readonly ICurrentUserService _currentUser;
    private readonly IScheduleApprovalService _approvals;

    public SchedulingController(
        ISchedulingReadService read,
        ISchedulingRunService runs,
        ISchedulingFile2ExportService file2,
        ICurrentUserService currentUser,
        IScheduleApprovalService approvals)
    {
        _read = read;
        _runs = runs;
        _file2 = file2;
        _currentUser = currentUser;
        _approvals = approvals;
    }

    [HttpGet("meta")]
    public async Task<ActionResult<SchedulingMetaDto>> Meta(CancellationToken cancellationToken)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        return Ok(await _read.GetMetaAsync(cancellationToken));
    }

    [HttpGet("stores")]
    public async Task<ActionResult<SchedulingEnvelope<IReadOnlyList<SchedulingStoreItemDto>>>> ListStores(
        [FromQuery(Name = "ready_only")] bool readyOnly = false,
        CancellationToken cancellationToken = default)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        var (allowed, allStores) = await GetStoreScopeAsync(cancellationToken);
        var data = await _read.ListStoresAsync(readyOnly, allowed, allStores, cancellationToken);
        return Ok(await EnvelopeAsync(data, cancellationToken));
    }

    [HttpGet("forecast-weeks")]
    public async Task<ActionResult<SchedulingEnvelope<IReadOnlyList<ForecastWeekDto>>>> ForecastWeeks(
        CancellationToken cancellationToken)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        var data = await _read.ListForecastWeeksAsync(cancellationToken);
        return Ok(await EnvelopeAsync(data, cancellationToken));
    }

    [HttpGet("schedules")]
    public async Task<ActionResult<SchedulingEnvelope<IReadOnlyList<ScheduleWeekDto>>>> Schedules(
        [FromQuery] string? store,
        CancellationToken cancellationToken)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        var (allowed, allStores) = await GetStoreScopeAsync(cancellationToken);
        var data = await _read.ListSchedulesAsync(store, allowed, allStores, cancellationToken);
        return Ok(await EnvelopeAsync(data, cancellationToken));
    }

    [HttpGet("schedules/{store}/{week}/overview")]
    public async Task<ActionResult<SchedulingEnvelope<OverviewDto>>> Overview(
        string store,
        string week,
        CancellationToken cancellationToken)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        await EnsureStoreAsync(store, cancellationToken);
        try
        {
            var wk = ParseWeek(week);
            var data = await _read.GetOverviewAsync(store, wk, cancellationToken);
            return Ok(await EnvelopeAsync(data, cancellationToken));
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { detail = ex.Message });
        }
    }

    [HttpGet("schedules/{store}/{week}/roster")]
    public async Task<ActionResult<SchedulingEnvelope<IReadOnlyList<RosterDayDto>>>> Roster(
        string store,
        string week,
        CancellationToken cancellationToken)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        await EnsureStoreAsync(store, cancellationToken);
        try
        {
            var wk = ParseWeek(week);
            var data = await _read.GetRosterAsync(store, wk, cancellationToken);
            return Ok(await EnvelopeAsync(data, cancellationToken));
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { detail = ex.Message });
        }
    }

    /// <summary>Draft manual shift edits (set / off) of a store-week: dryRun = rule check only (H01-H17, skill, staff, TCPH);
    /// otherwise one write of the stored roster with coverage + KPI recomputed (the optimiser is not run).</summary>
    [HttpPost("schedules/{store}/{week}/shifts")]
    public async Task<ActionResult<ShiftEditBatchResultDto>> EditShifts(
        string store,
        string week,
        [FromBody] ShiftEditBatchRequest request,
        CancellationToken cancellationToken)
    {
        if (!await _currentUser.HasPermissionAsync(PermissionCodes.PublishSchedule, cancellationToken))
            throw new UnauthorizedAccessException("Missing Action.Publish.Schedule.");
        await EnsureStoreAsync(store, cancellationToken);
        var wk = ParseWeek(week);
        if (!request.DryRun && await MissingReasonAsync(request.Edits, cancellationToken) is { } why)
            return BadRequest(new { detail = why });
        // SM: edits that leave the week CPCH outside the target range (and further from it) wait for an AM / OM
        // (Báo cáo khu vực permission); inside the range they are saved as before. Approvers save directly.
        if (!request.DryRun && !await _currentUser.HasPermissionAsync(PermissionCodes.PlanningAnalysisView, cancellationToken))
        {
            var check = await _runs.EditShiftsAsync(store, wk,
                new ShiftEditBatchRequest { Edits = request.Edits, DryRun = true }, _currentUser.Email, cancellationToken);
            if (!check.Ok) return Conflict(new { detail = check.Message });
            if (_approvals.NeedsApproval(check.Before, check.After))
            {
                var id = await _approvals.CreateAsync(store, wk, request.Edits, check.Before, check.After, request.Note,
                    _currentUser.Email, cancellationToken);
                check.PendingApproval = true;
                check.ApprovalRequestId = id;
                check.Saved = false;
                check.Message = $"CPCH tuần sau khi sửa {check.After!.Cpch:0.00} ngoài target {check.After.CpchMin:0.##}–{check.After.CpchMax:0.##}: "
                                + $"đã gửi AM duyệt {request.Edits.Count} ca. Lịch chỉ đổi khi AM duyệt.";
                return Ok(check);
            }
        }
        var result = await _runs.EditShiftsAsync(store, wk, request, _currentUser.Email, cancellationToken);
        return result.Ok ? Ok(result) : Conflict(new { detail = result.Message });
    }

    /// <summary>Trang "Báo cáo pilot" (Quản trị hệ thống, Administrator only = Action.Backtest.View): stores=2189,2030 (only the user's stores are kept), from / to = Mondays
    /// (at most 26 weeks): forecast vs actual, hours, COL and the manual edits with their reasons.</summary>
    [HttpGet("pilot")]
    public async Task<ActionResult<SchedulingEnvelope<PilotReportDto>>> Pilot(
        [FromQuery] string stores,
        [FromQuery] string from,
        [FromQuery] string to,
        CancellationToken cancellationToken)
    {
        await _currentUser.EnsurePermissionAsync(PermissionCodes.BacktestView, cancellationToken);
        var a = ParseWeek(from);
        var b = ParseWeek(to);
        if (b < a || b.DayNumber - a.DayNumber > 26 * 7)
            throw new BadHttpRequestException("to must be on / after from, at most 26 weeks");
        var (allowed, allStores) = await GetStoreScopeAsync(cancellationToken);
        var list = (stores ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Where(s => allStores || allowed.Contains(s)).Distinct(StringComparer.OrdinalIgnoreCase).Take(30).ToList();
        var data = await _read.GetPilotReportAsync(list, a, b, cancellationToken);
        return Ok(await EnvelopeAsync(data, cancellationToken));
    }

    /// <summary>Reasons a manual shift edit can carry (pilot: every edit needs one).</summary>
    [HttpGet("edit-reasons")]
    public async Task<ActionResult<IReadOnlyList<EditReasonDto>>> EditReasons(CancellationToken cancellationToken) =>
        Ok(await _read.ListEditReasonsAsync(cancellationToken));

    /// <summary>Every edit of a user save needs an active reason, plus a note when the reason asks for one (NeedsNote).
    /// Returns the Vietnamese message to show, or null. Approval re-runs skip this (requests made before the reasons existed).</summary>
    private async Task<string?> MissingReasonAsync(IReadOnlyList<ShiftEditRequest> edits, CancellationToken ct)
    {
        var reasons = (await _read.ListEditReasonsAsync(ct)).ToDictionary(r => r.Code, StringComparer.OrdinalIgnoreCase);
        var noReason = edits.Count(e => string.IsNullOrWhiteSpace(e.ReasonCode) || !reasons.ContainsKey(e.ReasonCode.Trim()));
        if (noReason > 0)
            return $"Chọn lý do sửa cho {noReason} ca trước khi lưu";
        var noNote = edits.Count(e => reasons[e.ReasonCode!.Trim()].NeedsNote && string.IsNullOrWhiteSpace(e.Note));
        return noNote > 0 ? $"Ghi chú lý do cho {noNote} ca (lý do đã chọn cần ghi rõ)" : null;
    }

    /// <summary>"Cập nhật lịch" after busy / leave / secondment / employee changes: keeps the stored roster (manual edits and
    /// days not affected), re-plans only the affected days from today on. dryRun = list the changes + rule check.</summary>
    [HttpPost("schedules/{store}/{week}/update")]
    public async Task<ActionResult<ShiftEditBatchResultDto>> UpdateSchedule(
        string store,
        string week,
        [FromBody] ScheduleUpdateRequest request,
        CancellationToken cancellationToken)
    {
        if (!await _currentUser.HasPermissionAsync(PermissionCodes.PublishSchedule, cancellationToken))
            throw new UnauthorizedAccessException("Missing Action.Publish.Schedule.");
        await EnsureStoreAsync(store, cancellationToken);
        var result = await _runs.UpdateScheduleAsync(store, ParseWeek(week), request.DryRun, _currentUser.Email, cancellationToken);
        return result.Ok ? Ok(result) : Conflict(new { detail = result.Message });
    }

    /// <summary>Compare the two ways of planning one store-week on CPCH (by target / by coverage), in memory; nothing is saved.</summary>
    [HttpPost("schedules/{store}/{week}/compare-priorities")]
    public async Task<ActionResult<PriorityCompareDto>> ComparePriorities(string store, string week, CancellationToken cancellationToken)
    {
        if (!await _currentUser.HasPermissionAsync(PermissionCodes.PublishSchedule, cancellationToken))
            throw new UnauthorizedAccessException("Missing Action.Publish.Schedule.");
        await EnsureStoreAsync(store, cancellationToken);
        var result = await _runs.ComparePrioritiesAsync(store, ParseWeek(week), cancellationToken);
        return result.Ok ? Ok(result) : Conflict(new { detail = result.Message });
    }

    /// <summary>The two kept versions of a store-week with their gaps (active = live numbers, parked = snapshot).</summary>
    [HttpGet("schedules/{store}/{week}/versions")]
    public async Task<ActionResult<SchedulingEnvelope<ScheduleVersionsDto?>>> Versions(string store, string week, CancellationToken cancellationToken)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        await EnsureStoreAsync(store, cancellationToken);
        var data = await _read.GetVersionsAsync(store, ParseWeek(week), cancellationToken);
        return Ok(await EnvelopeAsync(data, cancellationToken));
    }

    /// <summary>Swap the active schedule with the parked version (kept by "Dùng cách này &amp; giữ cả 2 bản").</summary>
    [HttpPost("schedules/{store}/{week}/switch-version")]
    public async Task<ActionResult<ShiftEditBatchResultDto>> SwitchVersion(string store, string week, CancellationToken cancellationToken)
    {
        if (!await _currentUser.HasPermissionAsync(PermissionCodes.PublishSchedule, cancellationToken))
            throw new UnauthorizedAccessException("Missing Action.Publish.Schedule.");
        await EnsureStoreAsync(store, cancellationToken);
        var result = await _runs.SwitchVersionAsync(store, ParseWeek(week), _currentUser.Email, cancellationToken);
        return result.Ok ? Ok(result) : Conflict(new { detail = result.Message });
    }

    /// <summary>Weekly trend (TPLH, scheduled paid labor hours, transactions) of a store around a week.</summary>
    [HttpGet("schedules/{store}/{week}/trend")]
    public async Task<ActionResult<SchedulingEnvelope<IReadOnlyList<WeekTrendDto>>>> Trend(
        string store,
        string week,
        CancellationToken cancellationToken)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        await EnsureStoreAsync(store, cancellationToken);
        var data = await _read.GetWeeklyTrendAsync(store, ParseWeek(week), cancellationToken);
        return Ok(await EnvelopeAsync(data, cancellationToken));
    }

    /// <summary>Báo cáo khu vực (OM / AM): every store of the user. segments = from:to,from:to (yyyy-MM-dd; days, weeks or payroll
    /// periods); plan = forecast-only and actual-only sums (Weekly) instead of the mix (MTW / YTW).</summary>
    [HttpGet("area")]
    public async Task<ActionResult<SchedulingEnvelope<AreaReportDto>>> Area(
        [FromQuery] string week,
        [FromQuery] string segments,
        [FromQuery] bool plan,
        CancellationToken cancellationToken)
    {
        if (!await _currentUser.HasPermissionAsync(PermissionCodes.PlanningAnalysisView, cancellationToken))
            throw new UnauthorizedAccessException("Missing Action.Planning.Analysis.View (Báo cáo khu vực).");
        await EnsureScheduleViewAsync(cancellationToken);
        var cuts = new List<(DateOnly From, DateOnly To)>();
        foreach (var part in (segments ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries))
        {
            var x = part.Split(':');
            if (x.Length != 2 || !DateOnly.TryParseExact(x[0], "yyyy-MM-dd", out var from) || !DateOnly.TryParseExact(x[1], "yyyy-MM-dd", out var to) || to < from)
                throw new BadHttpRequestException("segments must be yyyy-MM-dd:yyyy-MM-dd,...");
            cuts.Add((from, to));
        }
        if (cuts.Count is 0 or > 60 || cuts.Max(c => c.To).DayNumber - cuts.Min(c => c.From).DayNumber > 400)
            throw new BadHttpRequestException("segments: 1 to 60 parts within 400 days");
        var (allowed, allStores) = await GetStoreScopeAsync(cancellationToken);
        var data = await _read.GetAreaReportAsync(ParseWeek(week), cuts, plan, allowed, allStores, cancellationToken);
        return Ok(await EnvelopeAsync(data, cancellationToken));
    }

    /// <summary>Giờ công theo tháng (kỳ lương 26 -> 25): month=yyyy-MM, stores=2189,2184 (only stores of the user are kept);
    /// employees=2189 -> rows per employee of that store.</summary>
    [HttpGet("working-time")]
    public async Task<ActionResult<SchedulingEnvelope<WorkingTimeReportDto>>> WorkingTime(
        [FromQuery] string month,
        [FromQuery] string? stores,
        [FromQuery] string? employees,
        CancellationToken cancellationToken)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        if (!DateOnly.TryParseExact($"{month}-01", "yyyy-MM-dd", out var m))
            throw new BadHttpRequestException("month must be yyyy-MM");
        var (allowed, allStores) = await GetStoreScopeAsync(cancellationToken);
        var codes = (employees is { Length: > 0 } ? employees : stores ?? "")
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Where(c => allStores || allowed.Contains(c))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        var data = await _read.GetWorkingTimeAsync(codes, m.Year, m.Month, employees is { Length: > 0 } ? codes.FirstOrDefault() : null,
            cancellationToken);
        return Ok(await EnvelopeAsync(data, cancellationToken));
    }

    /// <summary>Roster tuần board extras (weather, day events, actual TC, proficiency, month hours, previous week).</summary>
    [HttpGet("schedules/{store}/{week}/board")]
    public async Task<ActionResult<SchedulingEnvelope<RosterBoardDto>>> Board(
        string store,
        string week,
        CancellationToken cancellationToken)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        await EnsureStoreAsync(store, cancellationToken);
        try
        {
            var data = await _read.GetRosterBoardAsync(store, ParseWeek(week), cancellationToken);
            return Ok(await EnvelopeAsync(data, cancellationToken));
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { detail = ex.Message });
        }
    }

    /// <summary>Trang "Báo cáo" of a store: daily forecast / actual / hours, payroll year start -> end of W+2.</summary>
    [HttpGet("report/{store}/{week}")]
    public async Task<ActionResult<SchedulingEnvelope<StoreReportDto>>> StoreReport(
        string store,
        string week,
        CancellationToken cancellationToken)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        await EnsureStoreAsync(store, cancellationToken);
        var data = await _read.GetStoreReportAsync(store, ParseWeek(week), cancellationToken);
        return Ok(await EnvelopeAsync(data, cancellationToken));
    }

    [HttpGet("schedules/{store}/{week}/file2")]
    public async Task<IActionResult> File2(string store, string week, CancellationToken cancellationToken)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        await EnsureStoreAsync(store, cancellationToken);
        try
        {
            var wk = ParseWeek(week);
            var file = await _file2.ExportAsync(store, wk, cancellationToken);
            // rows to check (secondment day without the receiving store's roster ...), also listed in sheet "Cần kiểm tra"
            Response.Headers["X-File2-Warnings"] = file.Warnings.Count.ToString();
            Response.Headers.AccessControlExposeHeaders = "X-File2-Warnings";
            return File(
                file.Content,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                file.FileName);
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { detail = ex.Message });
        }
        catch (InvalidOperationException ex)
        {
            return Conflict(new { detail = ex.Message });
        }
    }

    /// <summary>Tracking giờ công mượn: hours lent / borrowed by the store in the week.</summary>
    [HttpGet("secondment-hours")]
    public async Task<ActionResult<SchedulingEnvelope<SecondmentHoursDto>>> SecondmentHours(
        [FromQuery] string store,
        [FromQuery] string week,
        CancellationToken cancellationToken)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        await EnsureStoreAsync(store, cancellationToken);
        var data = await _read.GetSecondmentHoursAsync(store, ParseWeek(week), cancellationToken);
        return Ok(await EnvelopeAsync(data, cancellationToken));
    }

    [HttpGet("runs")]
    public async Task<ActionResult<SchedulingEnvelope<IReadOnlyList<SchedulingRunDto>>>> ListRuns(
        [FromQuery] string? store,
        [FromQuery] int limit = 30,
        CancellationToken cancellationToken = default)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        var (allowed, allStores) = await GetStoreScopeAsync(cancellationToken);
        var data = await _read.ListRunsAsync(store, limit, allowed, allStores, cancellationToken);
        return Ok(await EnvelopeAsync(data, cancellationToken));
    }

    [HttpGet("runs/{runId:int}")]
    public async Task<ActionResult<SchedulingEnvelope<SchedulingRunDto>>> GetRun(int runId, CancellationToken cancellationToken)
    {
        await EnsureScheduleViewAsync(cancellationToken);
        var run = await _read.GetRunAsync(runId, cancellationToken);
        if (run is null)
            return NotFound(new { detail = $"run {runId} not found" });
        if (!await _currentUser.CanAccessStoreAsync(run.StoreCode, cancellationToken))
            return NotFound(new { detail = $"run {runId} not found" });
        return Ok(await EnvelopeAsync(run, cancellationToken));
    }

    [HttpPost("runs")]
    public async Task<ActionResult<SchedulingEnvelope<SchedulingRunDto>>> StartRun(
        [FromBody] StartSchedulingRunRequest request,
        CancellationToken cancellationToken)
    {
        if (!await _currentUser.HasPermissionAsync(PermissionCodes.PublishSchedule, cancellationToken))
            throw new UnauthorizedAccessException("Missing Action.Publish.Schedule.");
        await EnsureStoreAsync(request.StoreCode, cancellationToken);
        try
        {
            var run = await _runs.StartRunAsync(request, _currentUser.Email, cancellationToken);
            var envelope = await EnvelopeAsync(run, cancellationToken);
            return Accepted(envelope);
        }
        catch (PlanningWindowException ex)
        {
            return UnprocessableEntity(new
            {
                detail = ex.Message,
                code = PlanningWindowException.ErrorCode,
                week = ex.Week.ToString("yyyy-MM-dd"),
                firstAllowedWeek = ex.FirstAllowedWeek.ToString("yyyy-MM-dd")
            });
        }
        catch (InvalidOperationException ex)
        {
            return Conflict(new { detail = ex.Message });
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { detail = ex.Message });
        }
    }

    private async Task<SchedulingEnvelope<T>> EnvelopeAsync<T>(T data, CancellationToken cancellationToken) =>
        new() { Data = data, Meta = await _read.GetMetaAsync(cancellationToken) };

    private async Task EnsureScheduleViewAsync(CancellationToken cancellationToken)
    {
        var overview = await _currentUser.HasPermissionAsync(PermissionCodes.PlanningOverviewView, cancellationToken);
        var analysis = await _currentUser.HasPermissionAsync(PermissionCodes.PlanningAnalysisView, cancellationToken);
        if (!overview && !analysis)
            throw new UnauthorizedAccessException("Missing Action.Planning.Overview.View or Action.Planning.Analysis.View.");
    }

    private async Task EnsureStoreAsync(string storeCode, CancellationToken cancellationToken)
    {
        if (!await _currentUser.CanAccessStoreAsync(storeCode, cancellationToken))
            throw new UnauthorizedAccessException($"No access to store {storeCode}.");
    }

    private async Task<(HashSet<string> Allowed, bool AllStores)> GetStoreScopeAsync(CancellationToken cancellationToken)
    {
        var me = await _currentUser.GetMeAsync(cancellationToken);
        if (me is null)
            throw new UnauthorizedAccessException("Not authenticated.");
        if (me.AllStores)
            return (new HashSet<string>(StringComparer.OrdinalIgnoreCase), true);
        var set = me.Stores.Select(s => s.Code).ToHashSet(StringComparer.OrdinalIgnoreCase);
        return (set, false);
    }

    private static DateOnly ParseWeek(string week)
    {
        if (!DateOnly.TryParseExact(week, "yyyy-MM-dd", out var d))
            throw new BadHttpRequestException("week must be YYYY-MM-DD");
        if (d.DayOfWeek != DayOfWeek.Monday)
            throw new BadHttpRequestException("week must be a Monday");
        return d;
    }
}