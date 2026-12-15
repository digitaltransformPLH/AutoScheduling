using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using WorkforcePlanning.Application.Interfaces;

namespace WorkforcePlanning.Infrastructure.Services;

/// <summary>Reads sched.backtest_compare (written by the Python CLI `compare3`). The table is created by Alembic 0034, not EF.</summary>
public class BacktestService : IBacktestService
{
    private readonly string _connectionString;

    public BacktestService(IConfiguration configuration)
    {
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required.");
    }

    public async Task<IReadOnlyList<BacktestCompareItemDto>> ListAsync(CancellationToken cancellationToken = default)
    {
        await using var conn = new SqlConnection(_connectionString);
        await conn.OpenAsync(cancellationToken);
        var rows = await conn.QueryAsync<(string StoreCode, DateTime WeekStart, string? SourceFile, DateTime CreatedAt, string? CreatedBy)>(
            new CommandDefinition(
                """
                SELECT StoreCode, WeekStart, SourceFile, CreatedAt, CreatedBy
                FROM sched.backtest_compare
                ORDER BY WeekStart DESC, StoreCode
                """,
                cancellationToken: cancellationToken));
        return rows.Select(r => new BacktestCompareItemDto(r.StoreCode, DateOnly.FromDateTime(r.WeekStart), r.SourceFile, r.CreatedAt, r.CreatedBy)).ToList();
    }

    public async Task<string?> GetPayloadAsync(string storeCode, DateOnly weekStart, CancellationToken cancellationToken = default)
    {
        await using var conn = new SqlConnection(_connectionString);
        await conn.OpenAsync(cancellationToken);
        return await conn.ExecuteScalarAsync<string?>(new CommandDefinition(
            "SELECT Payload FROM sched.backtest_compare WHERE StoreCode = @s AND WeekStart = @w",
            new { s = storeCode, w = weekStart.ToDateTime(TimeOnly.MinValue) }, cancellationToken: cancellationToken));
    }
}
