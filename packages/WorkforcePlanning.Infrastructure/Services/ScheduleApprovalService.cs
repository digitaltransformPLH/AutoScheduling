using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;

namespace WorkforcePlanning.Infrastructure.Services;

/// <summary>
/// Approval of the stored schedules by an AM / OM (sched.vw_schedule_approval, migration 0039) [REQUEST 24-Dec-2026, Thanh].
/// It replaced the approval of shift edits outside the CPCH target (sched.schedule_edit_request, migration 0020): a SM's
/// edits are saved at once and put the schedule back to Pending.
/// </summary>
public class ScheduleApprovalService : IScheduleApprovalService
{
    private readonly string _connectionString;

    public ScheduleApprovalService(IConfiguration configuration)
    {
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required.");
    }

    private SqlConnection Connect() => new(_connectionString);

    public async Task<IReadOnlyList<ScheduleApprovalDto>> ListSchedulesAsync(
        IReadOnlyCollection<string>? stores,
        string? status,
        string? storeCode,
        DateOnly? weekStart,
        CancellationToken cancellationToken = default)
    {
        if (stores is { Count: 0 }) return [];
        var sql = """
            SELECT a.StoreCode, s.Name AS StoreName, CONVERT(CHAR(10), a.WeekStart, 23) AS WeekStart, a.Status,
                   CONVERT(CHAR(19), a.VersionAt, 126) AS VersionAt, CONVERT(CHAR(16), a.CreatedAt, 120) AS CreatedAt, a.CreatedBy,
                   CAST(a.LaborHours AS FLOAT) AS LaborHours, CAST(a.WeeklyCpch AS FLOAT) AS Cpch, a.ErrorCount, a.WarningCount,
                   a.ManualShifts, CAST(CASE WHEN st.StoreCode IS NULL THEN 0 ELSE 1 END AS BIT) AS IsStale,
                   a.LastDecision, a.DecidedBy, CONVERT(CHAR(16), a.DecidedAt, 120) AS DecidedAt, a.DecisionNote,
                   w.DemandMethod, CAST(w.CpchTarget AS FLOAT) AS CpchTarget, CAST(w.StoreIsb AS FLOAT) AS StoreIsb, CAST(w.LaborHours AS FLOAT) AS RegularHours, CAST(w.NsoHours AS FLOAT) AS NsoHours,
                   CAST(w.ForecastCups AS FLOAT) AS ForecastCups, CAST(w.EstLaborCostPct AS FLOAT) AS ColPct,
                   CAST(r.FtHours AS FLOAT) AS FtHours, CAST(r.PtHours AS FLOAT) AS PtHours,
                   g.OverHours, g.OverHours / NULLIF(g.StaffHours, 0) * 100 AS OverPct,
                   g.UnderHours, g.UnderHours / NULLIF(g.NeedHours, 0) * 100 AS UnderPct,
                   m.HoursWithoutManager
            FROM sched.vw_schedule_approval a
            JOIN sched.vw_schedule_week w ON w.StoreCode = a.StoreCode AND w.WeekStart = a.WeekStart
            LEFT JOIN dbo.dim_store s ON s.Code = a.StoreCode
            LEFT JOIN sched.vw_schedule_stale st ON st.StoreCode = a.StoreCode AND st.WeekStart = a.WeekStart
            -- same formulas as the cards of Lịch làm việc (BoardSummary.tsx, staffingGap in rosterBoard.ts)
            OUTER APPLY (SELECT SUM(CASE WHEN x.EmploymentType = N'FT' THEN x.Hours ELSE 0 END) AS FtHours,
                                SUM(CASE WHEN x.EmploymentType = N'FT' THEN 0 ELSE x.Hours END) AS PtHours
                         FROM sched.vw_schedule_roster x
                         WHERE x.StoreCode = a.StoreCode AND x.WeekStart = a.WeekStart AND x.DayType = N'Làm' AND x.LaborGroup <> N'NSO') r
            OUTER APPLY (SELECT SUM(x.ScheduledStaff) * 0.5E0 AS StaffHours, SUM(x.NeededStaff) * 0.5E0 AS NeedHours,
                                SUM(CASE WHEN x.ScheduledStaff > x.NeededStaff THEN x.ScheduledStaff - x.NeededStaff ELSE 0 END) * 0.5E0 AS OverHours,
                                SUM(CASE WHEN x.NeededStaff > x.ScheduledStaff THEN x.NeededStaff - x.ScheduledStaff ELSE 0 END) * 0.5E0 AS UnderHours
                         FROM sched.vw_schedule_slot x WHERE x.StoreCode = a.StoreCode AND x.WeekStart = a.WeekStart) g
            OUTER APPLY (SELECT CAST(SUM(x.HoursWithoutManager) AS FLOAT) AS HoursWithoutManager FROM sched.vw_schedule_daily x
                         WHERE x.StoreCode = a.StoreCode AND x.WeekStart = a.WeekStart) m
            WHERE 1 = 1
            """;
        sql += weekStart is null ? " AND a.WeekEnd >= @today" : " AND a.WeekStart = @week";
        if (stores is not null) sql += " AND a.StoreCode IN @stores";
        if (!string.IsNullOrWhiteSpace(status)) sql += " AND a.Status = @status";
        if (!string.IsNullOrWhiteSpace(storeCode)) sql += " AND a.StoreCode = @store";
        sql += " ORDER BY CASE a.Status WHEN N'Pending' THEN 0 WHEN N'Returned' THEN 1 ELSE 2 END, a.WeekStart, a.StoreCode";
        await using var conn = Connect();
        return (await conn.QueryAsync<ScheduleApprovalDto>(new CommandDefinition(sql, new
        {
            stores, status = status?.Trim(), store = storeCode?.Trim(), week = weekStart?.ToDateTime(TimeOnly.MinValue),
            today = VietnamNow().Date
        }, cancellationToken: cancellationToken))).ToList();
    }

    public async Task<int> CountSchedulesAsync(IReadOnlyCollection<string>? stores, string status, CancellationToken cancellationToken = default)
    {
        if (stores is { Count: 0 }) return 0;
        var sql = "SELECT COUNT(*) FROM sched.vw_schedule_approval WHERE Status = @status AND WeekEnd >= @today";
        if (stores is not null) sql += " AND StoreCode IN @stores";
        await using var conn = Connect();
        return await conn.ExecuteScalarAsync<int>(new CommandDefinition(sql, new { stores, status, today = VietnamNow().Date },
            cancellationToken: cancellationToken));
    }

    public async Task<bool> DecideScheduleAsync(
        string storeCode,
        DateOnly weekStart,
        DateTime versionAt,
        string status,
        string decidedBy,
        string? note,
        CancellationToken cancellationToken = default)
    {
        var text = note?.Trim();
        await using var conn = Connect();
        return await conn.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO sched.schedule_approval (StoreCode, WeekStart, VersionAt, Status, Note, DecidedBy, DecidedAt)
            SELECT StoreCode, WeekStart, VersionAt, @status, @note, @by, @now FROM sched.vw_schedule_approval
            WHERE StoreCode = @store AND WeekStart = @week AND VersionAt = @version
            """,
            new
            {
                store = storeCode, week = weekStart.ToDateTime(TimeOnly.MinValue), version = versionAt, status, by = decidedBy, now = VietnamNow(),
                note = string.IsNullOrEmpty(text) ? null : text[..Math.Min(text.Length, 500)]
            }, cancellationToken: cancellationToken)) == 1;
    }

    // ------------------------------------------------------------------ helpers
    private static DateTime VietnamNow() => DateTime.UtcNow.AddHours(7).Date.AddSeconds((int)DateTime.UtcNow.AddHours(7).TimeOfDay.TotalSeconds);
}
