using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;
using WorkforcePlanning.Domain.Constants;

namespace WorkforcePlanning.Api.Controllers;

/// <summary>Off-floor activities (training / business trip / meeting) of a store's employees [spec 002]. The SM enters them
/// (Employee.Manage + access to the store); no approval. They change the inputs of the store-week, so a saved schedule shows
/// "Lịch cũ, cần cập nhật" until "Cập nhật lịch".</summary>
[ApiController]
[Authorize]
[Route("api/v1/employee-activities")]
public class EmployeeActivitiesController : ControllerBase
{
    private readonly IEmployeeActivityService _activities;
    private readonly ICurrentUserService _currentUser;

    public EmployeeActivitiesController(IEmployeeActivityService activities, ICurrentUserService currentUser)
    {
        _activities = activities;
        _currentUser = currentUser;
    }

    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<EmployeeActivityDto>>> List(
        [FromQuery] string store, [FromQuery] string from, [FromQuery] string to, CancellationToken cancellationToken)
    {
        var canView = await _currentUser.HasPermissionAsync(PermissionCodes.EmployeeView, cancellationToken)
                      || await _currentUser.HasPermissionAsync(PermissionCodes.EmployeeManage, cancellationToken)
                      || await _currentUser.HasPermissionAsync(PermissionCodes.PlanningOverviewView, cancellationToken);
        if (!canView) throw new UnauthorizedAccessException("Missing Employee.View / Employee.Manage.");
        if (!await _currentUser.CanAccessStoreAsync(store, cancellationToken))
            throw new UnauthorizedAccessException("No access to this store.");
        if (!DateOnly.TryParseExact(from, "yyyy-MM-dd", out var f) || !DateOnly.TryParseExact(to, "yyyy-MM-dd", out var t))
            return BadRequest(new { detail = "from / to phải có dạng yyyy-MM-dd." });
        return Ok(await _activities.ListAsync(store, f, t, cancellationToken));
    }

    [HttpPost]
    public async Task<IActionResult> Create([FromBody] SaveEmployeeActivityRequest request, CancellationToken cancellationToken)
    {
        await EnsureManageAsync(request.StoreCode, cancellationToken);
        try { return Ok(await _activities.SaveAsync(request, null, Who(), cancellationToken)); }
        catch (ArgumentException ex) { return BadRequest(new { detail = ex.Message }); }
    }

    [HttpPut("{id:int}")]
    public async Task<IActionResult> Update(int id, [FromBody] SaveEmployeeActivityRequest request, CancellationToken cancellationToken)
    {
        var item = await _activities.GetAsync(id, cancellationToken);
        if (item is null) return NotFound();
        await EnsureManageAsync(item.StoreCode, cancellationToken);
        request.StoreCode = item.StoreCode;
        request.EmployeeNumber = item.EmployeeNumber;
        try { return Ok(await _activities.SaveAsync(request, id, Who(), cancellationToken)); }
        catch (ArgumentException ex) { return BadRequest(new { detail = ex.Message }); }
        catch (KeyNotFoundException) { return NotFound(); }
    }

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken cancellationToken)
    {
        var item = await _activities.GetAsync(id, cancellationToken);
        if (item is null) return NotFound();
        await EnsureManageAsync(item.StoreCode, cancellationToken);
        await _activities.DeleteAsync(id, cancellationToken);
        return NoContent();
    }

    private string Who() => string.IsNullOrWhiteSpace(_currentUser.Email) ? "unknown" : _currentUser.Email.Trim();

    private async Task EnsureManageAsync(string store, CancellationToken cancellationToken)
    {
        await _currentUser.EnsurePermissionAsync(PermissionCodes.EmployeeManage, cancellationToken);
        if (!await _currentUser.CanAccessStoreAsync(store, cancellationToken))
            throw new UnauthorizedAccessException("No access to this store.");
    }
}
