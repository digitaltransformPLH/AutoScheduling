using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;
using WorkforcePlanning.Domain.Constants;

namespace WorkforcePlanning.Api.Controllers;

/// <summary>
/// "Phê duyệt" [DECISION 07-Dec-2026, Thanh]:
/// * Đi hỗ trợ: the home store lends (Pending), the receiving store (Employee.Manage on that store) approves or rejects.
/// * Sửa ca tay ngoài target CPCH: an AM / OM (Báo cáo khu vực permission, access to the store) applies or rejects the
///   SM's request. The SM sees the state of their own requests.
/// </summary>
[ApiController]
[Authorize]
[Route("api/v1/approvals")]
public class ApprovalsController : ControllerBase
{
    private readonly IEmployeeSecondmentService _secondments;
    private readonly IScheduleApprovalService _edits;
    private readonly ISchedulingRunService _runs;
    private readonly ICurrentUserService _currentUser;

    public ApprovalsController(
        IEmployeeSecondmentService secondments,
        IScheduleApprovalService edits,
        ISchedulingRunService runs,
        ICurrentUserService currentUser)
    {
        _secondments = secondments;
        _edits = edits;
        _runs = runs;
        _currentUser = currentUser;
    }

    [HttpGet("summary")]
    public async Task<ActionResult<ApprovalSummaryDto>> Summary(CancellationToken cancellationToken)
    {
        var stores = await MyStoresAsync(cancellationToken);
        var canSec = await _currentUser.HasPermissionAsync(PermissionCodes.EmployeeManage, cancellationToken);
        var canEdit = await IsEditApproverAsync(cancellationToken);
        var canRequest = await _currentUser.HasPermissionAsync(PermissionCodes.PublishSchedule, cancellationToken);
        return Ok(new ApprovalSummaryDto
        {
            CanApproveSecondments = canSec,
            CanApproveScheduleEdits = canEdit,
            Secondments = canSec ? (await _secondments.ListPendingForReceivingAsync(stores, cancellationToken)).Count : 0,
            ScheduleEdits = canEdit ? await _edits.CountPendingAsync(stores, null, cancellationToken) : 0,
            MyRequests = canRequest ? await _edits.CountPendingAsync(stores, _currentUser.Email, cancellationToken) : 0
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

    // ------------------------------------------------------------------ sửa ca ngoài target CPCH
    [HttpGet("schedule-edits")]
    public async Task<ActionResult<IReadOnlyList<ScheduleEditRequestDto>>> ScheduleEdits(
        [FromQuery] string? status = null,
        [FromQuery] string? store = null,
        [FromQuery] string? week = null,
        CancellationToken cancellationToken = default)
    {
        if (!await IsEditApproverAsync(cancellationToken)
            && !await _currentUser.HasPermissionAsync(PermissionCodes.PublishSchedule, cancellationToken))
            throw new UnauthorizedAccessException("Missing Action.Publish.Schedule or Action.Planning.Analysis.View.");
        DateOnly? wk = DateOnly.TryParseExact(week, "yyyy-MM-dd", out var d) ? d : null;
        return Ok(await _edits.ListAsync(await MyStoresAsync(cancellationToken), status, store, wk, cancellationToken));
    }

    [HttpPost("schedule-edits/{id:int}/approve")]
    public async Task<IActionResult> ApproveScheduleEdit(int id, [FromBody] ApprovalDecisionRequest? body, CancellationToken cancellationToken)
    {
        var req = await LoadEditForApproverAsync(id, cancellationToken);
        if (req is null) return NotFound();
        if (req.Status != "Pending") return Conflict(new { message = "Yêu cầu này đã được xử lý." });
        var edits = await _edits.GetEditsAsync(id, cancellationToken);
        var week = DateOnly.ParseExact(req.WeekStart, "yyyy-MM-dd");
        // same engine call as a direct save; the shifts are recorded as edited by the SM who asked
        var result = await _runs.EditShiftsAsync(req.StoreCode, week,
            new ShiftEditBatchRequest { Edits = edits.ToList(), DryRun = false }, req.RequestedBy, cancellationToken);
        if (!result.Ok || !result.Saved)
            return Conflict(new { message = $"Không áp dụng được: {result.Message}" });
        await _edits.DecideAsync(id, "Approved", _currentUser.Email, body?.Note, cancellationToken);
        result.Message = $"Đã duyệt và lưu {edits.Count} ca của {req.RequestedBy}";
        return Ok(result);
    }

    [HttpPost("schedule-edits/{id:int}/reject")]
    public async Task<IActionResult> RejectScheduleEdit(int id, [FromBody] ApprovalDecisionRequest? body, CancellationToken cancellationToken)
    {
        var req = await LoadEditForApproverAsync(id, cancellationToken);
        if (req is null) return NotFound();
        if (!await _edits.DecideAsync(id, "Rejected", _currentUser.Email, body?.Note, cancellationToken))
            return Conflict(new { message = "Yêu cầu này đã được xử lý." });
        return Ok(await _edits.GetAsync(id, cancellationToken));
    }

    /// <summary>The SM withdraws their own pending request.</summary>
    [HttpPost("schedule-edits/{id:int}/cancel")]
    public async Task<IActionResult> CancelScheduleEdit(int id, CancellationToken cancellationToken)
    {
        var req = await _edits.GetAsync(id, cancellationToken);
        if (req is null) return NotFound();
        if (!string.Equals(req.RequestedBy, _currentUser.Email, StringComparison.OrdinalIgnoreCase))
            throw new UnauthorizedAccessException("Chỉ người gửi rút được yêu cầu.");
        if (!await _edits.DecideAsync(id, "Cancelled", _currentUser.Email, "Người gửi rút yêu cầu", cancellationToken))
            return Conflict(new { message = "Yêu cầu này đã được xử lý." });
        return Ok(await _edits.GetAsync(id, cancellationToken));
    }

    // ------------------------------------------------------------------ helpers
    private Task<bool> IsEditApproverAsync(CancellationToken ct) =>
        _currentUser.HasPermissionAsync(PermissionCodes.PlanningAnalysisView, ct);

    private async Task<ScheduleEditRequestDto?> LoadEditForApproverAsync(int id, CancellationToken ct)
    {
        if (!await IsEditApproverAsync(ct))
            throw new UnauthorizedAccessException("Chỉ AM / OM duyệt được yêu cầu sửa lịch.");
        var req = await _edits.GetAsync(id, ct);
        if (req is not null && !await _currentUser.CanAccessStoreAsync(req.StoreCode, ct))
            throw new UnauthorizedAccessException($"No access to store {req.StoreCode}.");
        return req;
    }

    /// <summary>Store codes of the user; null = all stores.</summary>
    private async Task<IReadOnlyCollection<string>?> MyStoresAsync(CancellationToken ct)
    {
        var me = await _currentUser.GetMeAsync(ct) ?? throw new UnauthorizedAccessException("Not authenticated.");
        return me.AllStores ? null : me.Stores.Select(s => s.Code).ToList();
    }
}
