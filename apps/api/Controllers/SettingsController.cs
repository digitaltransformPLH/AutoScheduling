using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;
using WorkforcePlanning.Domain.Constants;

namespace WorkforcePlanning.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/v1/settings/demand-method")]
public class SettingsController : ControllerBase
{
    private readonly IDemandMethodService _settings;
    private readonly ICurrentUserService _currentUser;

    public SettingsController(IDemandMethodService settings, ICurrentUserService currentUser)
    {
        _settings = settings;
        _currentUser = currentUser;
    }

    [HttpGet]
    public async Task<IActionResult> Get(CancellationToken cancellationToken)
    {
        return Ok(await _settings.GetAsync(cancellationToken));
    }

    [HttpPut]
    public async Task<IActionResult> Put([FromBody] SetDemandMethodRequest request, CancellationToken cancellationToken)
    {
        await _currentUser.EnsurePermissionAsync(PermissionCodes.DemandMethodManage, cancellationToken);
        try
        {
            return Ok(await _settings.SetAsync(request.Method, request.Note, _currentUser.Email, cancellationToken));
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }
}
