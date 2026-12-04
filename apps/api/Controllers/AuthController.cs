using FluentValidation;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;

namespace WorkforcePlanning.Api.Controllers;

[ApiController]
[Route("api/v1/auth")]
public class AuthController : ControllerBase
{
    private readonly IAuthService _auth;
    private readonly IValidator<LoginRequest> _validator;
    private readonly ICurrentUserService _currentUser;

    public AuthController(IAuthService auth, IValidator<LoginRequest> validator, ICurrentUserService currentUser)
    {
        _auth = auth;
        _validator = validator;
        _currentUser = currentUser;
    }

    [AllowAnonymous]
    [HttpPost("login")]
    public async Task<IActionResult> Login([FromBody] LoginRequest request, CancellationToken cancellationToken)
    {
        var validation = await _validator.ValidateAsync(request ?? new LoginRequest(), cancellationToken);
        if (!validation.IsValid)
            return BadRequest(new { success = false, message = string.Join(" | ", validation.Errors.Select(e => e.ErrorMessage)) });

        var me = await _auth.LoginAsync(request!, cancellationToken);
        if (me is null)
            return Unauthorized(new { success = false, message = "Email hoặc mật khẩu không đúng." });

        return Ok(me);
    }

    [Authorize]
    [HttpPost("change-password")]
    public async Task<IActionResult> ChangePassword([FromBody] ChangePasswordRequest request, CancellationToken cancellationToken)
    {
        if (_currentUser.UserId is not { } id)
            return Unauthorized(new { success = false, message = "Chưa đăng nhập." });
        var error = await _auth.ChangePasswordAsync(id, request ?? new ChangePasswordRequest(), cancellationToken);
        return error is null
            ? Ok(new { success = true, message = "Đã đổi mật khẩu." })
            : BadRequest(new { success = false, message = error });
    }

    [Authorize]
    [HttpPost("logout")]
    public async Task<IActionResult> Logout()
    {
        await _auth.LogoutAsync();
        return Ok(new { success = true });
    }
}
