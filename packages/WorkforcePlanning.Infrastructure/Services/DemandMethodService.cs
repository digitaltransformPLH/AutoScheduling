using System.Globalization;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;

namespace WorkforcePlanning.Infrastructure.Services;

/// <summary>Append-only chain setting (sched.demand_method_setting). Does not re-run any schedule.</summary>
public class DemandMethodService : IDemandMethodService
{
    private readonly string _connectionString;

    public DemandMethodService(IConfiguration configuration)
    {
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required.");
    }

    public async Task<DemandMethodSettingDto> GetAsync(CancellationToken cancellationToken = default)
    {
        await using var conn = new SqlConnection(_connectionString);
        await conn.OpenAsync(cancellationToken);
        return await ReadAsync(conn, cancellationToken);
    }

    public async Task<DemandMethodSettingDto> SetAsync(string method, string? note, string changedBy, CancellationToken cancellationToken = default)
    {
        var v = (method ?? "").Trim().ToLowerInvariant();
        if (v is not ("cpch" or "tcph"))
            throw new ArgumentException("Cách tính nhu cầu không hợp lệ (chỉ nhận cpch / tcph).");
        var now = DateTime.UtcNow.AddHours(7);
        now = now.Date.AddSeconds((int)now.TimeOfDay.TotalSeconds);
        var trimmed = string.IsNullOrWhiteSpace(note) ? null : note.Trim()[..Math.Min(note.Trim().Length, 200)];
        await using var conn = new SqlConnection(_connectionString);
        await conn.OpenAsync(cancellationToken);
        await using var tx = (SqlTransaction)await conn.BeginTransactionAsync(cancellationToken);
        await conn.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO sched.demand_method_setting (Method, ChangedBy, ChangedAt, Note)
            VALUES (@m, @u, @t, @n)
            """,
            new { m = v, u = changedBy, t = now, n = trimmed }, tx, cancellationToken: cancellationToken));
        var ver = await conn.ExecuteScalarAsync<int>(new CommandDefinition(
            "SELECT ISNULL(MAX(DataVersion), 0) + 1 FROM sched.meta_build", transaction: tx, cancellationToken: cancellationToken));
        await conn.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO sched.meta_build (Component, DataVersion, BuiltAt, BuiltBy, Detail)
            VALUES ('demand_method', @v, @t, @u, @d)
            """,
            new { v = ver, t = now, u = changedBy, d = $"demand method = {v}" }, tx, cancellationToken: cancellationToken));
        await tx.CommitAsync(cancellationToken);
        return await ReadAsync(conn, cancellationToken);
    }

    private static async Task<DemandMethodSettingDto> ReadAsync(SqlConnection conn, CancellationToken ct)
    {
        var rows = (await conn.QueryAsync(new CommandDefinition(
            "SELECT TOP 20 Id, Method, ChangedBy, ChangedAt, Note FROM sched.vw_demand_method_history ORDER BY Id DESC",
            cancellationToken: ct))).ToList();
        var current = rows.FirstOrDefault();
        return new DemandMethodSettingDto
        {
            Method = MethodOr(current is null ? null : (object?)current.Method, "cpch"),
            ChangedBy = Text(current?.ChangedBy),
            ChangedAt = current is null ? null : ((DateTime)current.ChangedAt).ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture),
            Note = Text(current?.Note),
            History = rows.Select(r => new DemandMethodHistoryItemDto
            {
                Id = (int)r.Id,
                Method = (Text(r.Method) ?? "").Trim().ToLowerInvariant(),
                ChangedBy = Text(r.ChangedBy) ?? "",
                ChangedAt = ((DateTime)r.ChangedAt).ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture),
                Note = Text(r.Note)
            }).ToList()
        };
    }

    private static string? Text(object? value) => value is null or DBNull ? null : Convert.ToString(value, CultureInfo.InvariantCulture);

    private static string MethodOr(object? value, string fallback)
    {
        var text = Text(value);
        return string.IsNullOrWhiteSpace(text) ? fallback : text.Trim().ToLowerInvariant();
    }
}
