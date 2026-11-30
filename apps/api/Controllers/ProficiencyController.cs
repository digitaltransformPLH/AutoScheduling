using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;
using WorkforcePlanning.Domain.Constants;

namespace WorkforcePlanning.Api.Controllers;

/// <summary>Store Proficiency Chart (skill levels per station) used by the scheduling skill check.
/// View: Employee.View / Employee.Manage; import / edit: Employee.Manage (SM). Always scoped to the user's stores.</summary>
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

    [HttpGet("template")]
    public async Task<IActionResult> Template([FromQuery] string store, CancellationToken cancellationToken)
    {
        await EnsureCanViewAsync(cancellationToken);
        await EnsureStoreAsync(store, cancellationToken);
        var bytes = await _proficiency.ExportTemplateAsync(store, cancellationToken);
        return File(bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            $"Proficiency_{store.Trim()}_{DateTime.UtcNow.AddHours(7):yyyyMMdd}.xlsx");
    }

    [HttpPost("import")]
    [RequestSizeLimit(20 * 1024 * 1024)]
    public async Task<IActionResult> Import([FromQuery] string store, IFormFile? file, CancellationToken cancellationToken)
    {
        await _currentUser.EnsurePermissionAsync(PermissionCodes.EmployeeManage, cancellationToken);
        await EnsureStoreAsync(store, cancellationToken);
        if (file is null || file.Length == 0)
            return BadRequest(new { success = false, message = "Chọn file Excel (.xlsx)." });
        var ext = Path.GetExtension(file.FileName);
        if (!string.Equals(ext, ".xlsx", StringComparison.OrdinalIgnoreCase)
            && !string.Equals(ext, ".xlsm", StringComparison.OrdinalIgnoreCase))
            return BadRequest(new { success = false, message = "Chỉ hỗ trợ file .xlsx." });
        try
        {
            await using var stream = file.OpenReadStream();
            return Ok(await _proficiency.ImportExcelAsync(store, stream, _currentUser.Email, cancellationToken));
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { success = false, message = ex.Message });
        }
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
