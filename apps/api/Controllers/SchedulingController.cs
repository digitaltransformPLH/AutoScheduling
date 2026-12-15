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
        // SM: edits that leave the week TCPH outside the band (and further from the target) wait for an AM / OM
        // (Báo cáo khu vực permission); inside the band they are saved as before. Approvers save directly.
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
                check.Message = $"TCPH tuần sau khi sửa {check.After!.Tcph:0.00} ngoài band {check.After.TcphMin:0.00}–{check.After.TcphMax:0.00}: "
                                + $"đã gửi AM duyệt {request.Edits.Count} ca. Lịch chỉ đổi khi AM duyệt.";
                return Ok(check);
            }
        }
        var result = await _runs.EditShiftsAsync(store, wk, request, _currentUser.Email, cancellationToken);
        return result.Ok ? Ok(result) : Conflict(new { detail = result.Message });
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

    /// <summary>Báo cáo khu vực (OM / AM): stores of the user, week + 7 weeks before. om empty = first assigned OM, "*" = all OMs.</summary>
    [HttpGet("area")]
    public async Task<ActionResult<SchedulingEnvelope<AreaReportDto>>> Area(
        [FromQuery] string week,
        [FromQuery] string? om,
        [FromQuery] string? am,
        CancellationToken cancellationToken)
    {
        if (!await _currentUser.HasPermissionAsync(PermissionCodes.PlanningAnalysisView, cancellationToken))
            throw new UnauthorizedAccessException("Missing Action.Planning.Analysis.View (Báo cáo khu vực).");
        var (allowed, allStores) = await GetStoreScopeAsync(cancellationToken);
        var data = await _read.GetAreaReportAsync(ParseWeek(week), om, am, allowed, allStores, cancellationToken);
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