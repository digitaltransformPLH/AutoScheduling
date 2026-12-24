using System.Globalization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;
using WorkforcePlanning.Domain.Constants;

namespace WorkforcePlanning.Api.Controllers;

/// <summary>
/// "Phê duyệt" [DECISION 07-Dec-2026, Thanh]:
/// * Đi hỗ trợ: the home store lends (Pending), the receiving store (Employee.Manage on that store) approves or rejects.
/// * Duyệt lịch [REQUEST 24-Dec-2026]: the AM / OM approves or sends back every schedule of their stores, edited or not,
///   inside or outside the target. A change after the decision puts the schedule back to "Chờ duyệt". It replaced the approval
///   of shift edits outside the CPCH target (table sched.schedule_edit_request keeps the old requests).
/// </summary>
[ApiController]
[Authorize]
[Route("api/v1/approvals")]
public class ApprovalsController : ControllerBase
{
    private readonly IEmployeeSecondmentService _secondments;
    private readonly IScheduleApprovalService _schedules;
    private readonly ICurrentUserService _currentUser;

    public ApprovalsController(
        IEmployeeSecondmentService secondments,
        IScheduleApprovalService schedules,
        ICurrentUserService currentUser)
    {
        _secondments = secondments;
        _schedules = schedules;
        _currentUser = currentUser;
    }

    [HttpGet("summary")]
    public async Task<ActionResult<ApprovalSummaryDto>> Summary(CancellationToken cancellationToken)
    {
        var stores = await MyStoresAsync(cancellationToken);
        var canSec = await _currentUser.HasPermissionAsync(PermissionCodes.EmployeeManage, cancellationToken);
        var canApprove = await IsApproverAsync(cancellationToken);
        var canRequest = await _currentUser.HasPermissionAsync(PermissionCodes.PublishSchedule, cancellationToken);
        return Ok(new ApprovalSummaryDto
        {
            CanApproveSecondments = canSec,
            CanApproveSchedules = canApprove,
            Secondments = canSec ? (await _secondments.ListPendingForReceivingAsync(stores, cancellationToken)).Count : 0,
            Schedules = canApprove || canRequest
                ? await _schedules.CountSchedulesAsync(stores, canApprove ? "Pending" : "Returned", cancellationToken) : 0
        });
    }

    // ------------------------------------------------------------------ đi hỗ trợ
    [HttpGet("secondments")]
    public async Task<ActionResult<IReadOnlyList<EmployeeSecondmentListItemDto>>> PendingSecondments(CancellationToken cancellationToken)
    {
        await _currentUser.EnsurePermissionAsync(PermissionCodes.EmployeeManage, cancellationToken);
        return Ok(await _secondments.ListPendingForReceivingAsync(await MyStoresAsync(cancellationToken), cancellationToken));
    }

    [HttpPost("secondments/{id:int}/approve")]
    public Task<IActionResult> ApproveSecondment(int id, [FromBody] ApprovalDecisionRequest? body, CancellationToken cancellationToken) =>
        DecideSecondmentAsync(id, approve: true, body?.Note, cancellationToken);

    [HttpPost("secondments/{id:int}/reject")]
    public Task<IActionResult> RejectSecondment(int id, [FromBody] ApprovalDecisionRequest? body, CancellationToken cancellationToken) =>
        DecideSecondmentAsync(id, approve: false, body?.Note, cancellationToken);

    private async Task<IActionResult> DecideSecondmentAsync(int id, bool approve, string? note, CancellationToken cancellationToken)
    {
        await _currentUser.EnsurePermissionAsync(PermissionCodes.EmployeeManage, cancellationToken);
        var item = await _secondments.GetAsync(id, cancellationToken);
        if (item is null) return NotFound();
        if (!await _currentUser.CanAccessStoreAsync(item.ReceivingStoreCode, cancellationToken))
            throw new UnauthorizedAccessException($"Chỉ store nhận ({item.ReceivingStoreCode}) duyệt được điều động này.");
        try
        {
            var result = approve
                ? await _secondments.ApproveAsync(id, _currentUser.Email, note, cancellationToken)
                : await _secondments.RejectAsync(id, _currentUser.Email, note, cancellationToken);
            return result is null ? NotFound() : Ok(result);
        }
        catch (InvalidOperationException ex)
        {
            return Conflict(new { message = ex.Message });
        }
    }

    // ------------------------------------------------------------------ duyệt lịch
    [HttpGet("schedules")]
    public async Task<ActionResult<IReadOnlyList<ScheduleApprovalDto>>> Schedules(
        [FromQuery] string? status = null,
        [FromQuery] string? store = null,
        [FromQuery] string? week = null,
        CancellationToken cancellationToken = default)
    {
        if (!await IsApproverAsync(cancellationToken)
            && !await _currentUser.HasPermissionAsync(PermissionCodes.PlanningOverviewView, cancellationToken)
            && !await _currentUser.HasPermissionAsync(PermissionCodes.PublishSchedule, cancellationToken))
            throw new UnauthorizedAccessException("Missing Action.Planning.Overview.View.");
        DateOnly? wk = DateOnly.TryParseExact(week, "yyyy-MM-dd", out var d) ? d : null;
        return Ok(await _schedules.ListSchedulesAsync(await MyStoresAsync(cancellationToken), status, store, wk, cancellationToken));
    }

    [HttpPost("schedules/approve")]
    public Task<IActionResult> ApproveSchedules([FromBody] ScheduleApprovalDecisionRequest body, CancellationToken cancellationToken) =>
        DecideSchedulesAsync(body, "Approved", cancellationToken);

    /// <summary>Send back to the SM with a reason.</summary>
    [HttpPost("schedules/return")]
    public Task<IActionResult> ReturnSchedules([FromBody] ScheduleApprovalDecisionRequest body, CancellationToken cancellationToken) =>
        DecideSchedulesAsync(body, "Returned", cancellationToken);

    private async Task<IActionResult> DecideSchedulesAsync(ScheduleApprovalDecisionRequest body, string status, CancellationToken ct)
    {
        if (!await IsApproverAsync(ct))
            throw new UnauthorizedAccessException("Chỉ AM / OM duyệt được lịch.");
        if (body.Items.Count == 0) return BadRequest(new { message = "Chọn ít nhất 1 lịch." });
        if (status == "Returned" && string.IsNullOrWhiteSpace(body.Note))
            return BadRequest(new { message = "Ghi lý do trả lại để cửa hàng biết cần sửa gì." });
        var result = new ScheduleApprovalDecisionResult();
        foreach (var item in body.Items)
        {
            if (!DateOnly.TryParseExact(item.WeekStart, "yyyy-MM-dd", out var week)
                || !DateTime.TryParse(item.VersionAt, CultureInfo.InvariantCulture, DateTimeStyles.None, out var version))
                return BadRequest(new { message = "weekStart / versionAt không hợp lệ." });
            if (!await _currentUser.CanAccessStoreAsync(item.StoreCode, ct))
                throw new UnauthorizedAccessException($"No access to store {item.StoreCode}.");
            if (await _schedules.DecideScheduleAsync(item.StoreCode, week, version, status, _currentUser.Email, body.Note, ct)) result.Done++;
            else result.Failed.Add($"{item.StoreCode} tuần {week:dd/MM}: lịch vừa thay đổi, tải lại rồi xem trước khi duyệt");
        }
        return Ok(result);
    }

    // ------------------------------------------------------------------ helpers
    private Task<bool> IsApproverAsync(CancellationToken ct) =>
        _currentUser.HasPermissionAsync(PermissionCodes.PlanningAnalysisView, ct);

    /// <summary>Store codes of the user; null = all stores.</summary>
    private async Task<IReadOnlyCollection<string>?> MyStoresAsync(CancellationToken ct)
    {
        var me = await _currentUser.GetMeAsync(ct) ?? throw new UnauthorizedAccessException("Not authenticated.");
        return me.AllStores ? null : me.Stores.Select(s => s.Code).ToList();
    }
}
