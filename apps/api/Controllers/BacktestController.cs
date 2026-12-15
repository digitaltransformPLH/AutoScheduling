using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using WorkforcePlanning.Application.Interfaces;
using WorkforcePlanning.Domain.Constants;

namespace WorkforcePlanning.Api.Controllers;

/// <summary>Back-test: so sánh 3 cách xếp (Palexy / target / đủ người) trên số ly thực tế. Administrator only
/// (Action.Backtest.View is in no default role list). Results come from `python -m auto_scheduling compare3`.</summary>
[ApiController]
[Authorize]
[Route("api/v1/backtest")]
public class BacktestController : ControllerBase
{
    private readonly IBacktestService _backtest;
    private readonly ICurrentUserService _currentUser;
    private readonly ISchedulingRunService _runs;

    public BacktestController(IBacktestService backtest, ICurrentUserService currentUser, ISchedulingRunService runs)
    {
        _runs = runs;
        _backtest = backtest;
        _currentUser = currentUser;
    }

    [HttpGet]
    public async Task<IActionResult> List(CancellationToken cancellationToken)
    {
        await _currentUser.EnsurePermissionAsync(PermissionCodes.BacktestView, cancellationToken);
        return Ok(await _backtest.ListAsync(cancellationToken));
    }

    /// <summary>Upload the Palexy roster (.xlsx) of one store-week: scores the 3 plans on the actual cups and saves the result.</summary>
    [HttpPost("{storeCode}/{week}")]
    [RequestSizeLimit(5_000_000)]
    public async Task<IActionResult> Upload(string storeCode, string week, IFormFile? file, CancellationToken cancellationToken)
    {
        await _currentUser.EnsurePermissionAsync(PermissionCodes.BacktestView, cancellationToken);
        if (!DateOnly.TryParse(week, out var weekStart) || weekStart.DayOfWeek != DayOfWeek.Monday)
            return BadRequest(new { message = "Tuần phải là ngày thứ Hai (yyyy-MM-dd)." });
        if (file is null || file.Length == 0 || !file.FileName.EndsWith(".xlsx", StringComparison.OrdinalIgnoreCase))
            return BadRequest(new { message = "Cần file Excel .xlsx của lịch Palexy." });
        var temp = Path.Combine(Path.GetTempPath(), $"palexy-{Guid.NewGuid():N}.xlsx");
        try
        {
            await using (var fs = System.IO.File.Create(temp))
                await file.CopyToAsync(fs, cancellationToken);
            var r = await _runs.RunBacktestCompareAsync(storeCode.Trim(), weekStart, temp, Path.GetFileName(file.FileName),
                _currentUser.Email, cancellationToken);
            return r.Ok ? Ok(new { ok = true }) : UnprocessableEntity(new { message = r.Message ?? "Không so sánh được." });
        }
        finally
        {
            try { System.IO.File.Delete(temp); } catch { /* ignore */ }
        }
    }

    [HttpGet("{storeCode}/{week}")]
    public async Task<IActionResult> Get(string storeCode, string week, CancellationToken cancellationToken)
    {
        await _currentUser.EnsurePermissionAsync(PermissionCodes.BacktestView, cancellationToken);
        if (!DateOnly.TryParse(week, out var weekStart))
            return BadRequest(new { message = "Tuần không hợp lệ (yyyy-MM-dd)." });
        var json = await _backtest.GetPayloadAsync(storeCode, weekStart, cancellationToken);
        return json is null ? NotFound(new { message = "Chưa có kết quả back-test cho store và tuần này." }) : Content(json, "application/json");
    }
}
