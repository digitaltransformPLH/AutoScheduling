using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;
using WorkforcePlanning.Domain.Constants;

namespace WorkforcePlanning.Api.Controllers;

/// <summary>Store Proficiency Chart (skill levels per station) used by the scheduling skill check.
/// View: Employee.View / Employee.Manage; edit: Employee.Manage (SM). Always scoped to the user's stores.
/// Bulk import / export: the one "Nhân viên" Excel (api/v1/employees/export, /import).</summary>
[ApiController]
[Authorize]
[Route("api/v1/proficiency")]
public class ProficiencyController : ControllerBase
{
    private readonly IProficiencyService _proficiency;
    private readonly ICurrentUserService _currentUser;

    public ProficiencyController(IProficiencyService proficiency, ICurrentUserService currentUser)
    {
        _proficiency = proficiency;
        _currentUser = currentUser;
    }

    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<ProficiencyRowDto>>> List([FromQuery] string store, CancellationToken cancellationToken)
    {
        await EnsureCanViewAsync(cancellationToken);
        await EnsureStoreAsync(store, cancellationToken);
        return Ok(await _proficiency.ListAsync(store, cancellationToken));
    }

    [HttpPut("{employeeDbId:int}")]
    public async Task<IActionResult> Update(int employeeDbId, [FromBody] UpdateProficiencyRequest request, CancellationToken cancellationToken)
    {
        await _currentUser.EnsurePermissionAsync(PermissionCodes.EmployeeManage, cancellationToken);
        var existing = await _proficiency.GetAsync(employeeDbId, cancellationToken);
        if (existing is null) return NotFound();
        await EnsureStoreAsync(existing.StoreCode, cancellationToken);
        try
        {
            var updated = await _proficiency.UpdateAsync(employeeDbId, request, _currentUser.Email, cancellationToken);
            return updated is null ? NotFound() : Ok(updated);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { success = false, message = ex.Message });
        }
    }

    private async Task EnsureCanViewAsync(CancellationToken cancellationToken)
    {
        var canView = await _currentUser.HasPermissionAsync(PermissionCodes.EmployeeView, cancellationToken);
        var canManage = await _currentUser.HasPermissionAsync(PermissionCodes.EmployeeManage, cancellationToken);
        if (!canView && !canManage)
            throw new UnauthorizedAccessException("Missing Employee.View or Employee.Manage.");
    }

    private async Task EnsureStoreAsync(string? storeCode, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(storeCode))
            throw new BadHttpRequestException("store is required");
        if (!await _currentUser.CanAccessStoreAsync(storeCode.Trim(), cancellationToken))
            throw new UnauthorizedAccessException($"No access to store {storeCode}.");
    }
}
