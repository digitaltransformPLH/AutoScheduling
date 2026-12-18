using System.Globalization;
using System.Text.Json;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;

namespace WorkforcePlanning.Infrastructure.Services;

/// <summary>
/// Shift edit requests waiting for an AM / OM (sched.schedule_edit_request, migration 0020) [DECISION 07-Dec-2026, Thanh]:
/// a SM's manual edits whose week TCPH ends outside the band (target x [0.95, 1.05]) and moves away from the target are
/// stored here instead of being written; the approver applies them (same engine call as a direct save) or rejects them.
/// A new request of the same store-week supersedes the older pending one.
/// </summary>
public class ScheduleApprovalService : IScheduleApprovalService
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly string _connectionString;

    public ScheduleApprovalService(IConfiguration configuration)
    {
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required.");
    }

    private SqlConnection Connect() => new(_connectionString);

    /// <summary>Outside the band after the edits, and not closer to the target than before (an edit that brings an
    /// out-of-band week back towards the target needs no approval).</summary>
    public bool NeedsApproval(ShiftCheckSummaryDto? before, ShiftCheckSummaryDto? after)
    {
        if (string.Equals(after?.Method, "cpch", StringComparison.OrdinalIgnoreCase))
        {
            if (after?.Cpch is not { } c || after.CpchMin is not { } clo || after.CpchMax is not { } chi) return false;
            if (c >= clo && c <= chi) return false;
            if (before?.Cpch is { } cb && after.CpchTarget is { } ct)
                return Math.Abs(c - ct) > Math.Abs(cb - ct) + 1e-6;
            return true;
        }
        if (after?.Tcph is not { } t || after.TcphMin is not { } lo || after.TcphMax is not { } hi) return false;
        if (t >= lo && t <= hi) return false;
        if (before?.Tcph is { } b && after.TcphTarget is { } target)
            return Math.Abs(t - target) > Math.Abs(b - target) + 1e-6;
        return true;
    }

    public async Task<int> CreateAsync(
        string storeCode,
        DateOnly weekStart,
        IReadOnlyList<ShiftEditRequest> edits,
        ShiftCheckSummaryDto? before,
        ShiftCheckSummaryDto? after,
        string? note,
        string requestedBy,
        CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        await using var tx = (SqlTransaction)await conn.BeginTransactionAsync(cancellationToken);
        var now = VietnamNow();
        await conn.ExecuteAsync(new CommandDefinition(
            """
            UPDATE sched.schedule_edit_request SET Status = N'Superseded', DecidedBy = @by, DecidedAt = @now,
                   DecisionNote = N'Thay bằng yêu cầu mới của cùng tuần'
            WHERE StoreCode = @s AND WeekStart = @w AND Status = N'Pending'
            """,
            new { s = storeCode, w = weekStart.ToDateTime(TimeOnly.MinValue), by = requestedBy, now }, tx,
            cancellationToken: cancellationToken));
        var id = await conn.ExecuteScalarAsync<int>(new CommandDefinition(
            """
            INSERT INTO sched.schedule_edit_request (StoreCode, WeekStart, Status, EditsJson, EditCount, TcphTarget, TcphMin,
                TcphMax, TcphBefore, TcphAfter, LaborHoursBefore, LaborHoursAfter, RequestNote, RequestedBy, RequestedAt,
                DemandMethod, CpchTarget, CpchMin, CpchMax, CpchBefore, CpchAfter)
            OUTPUT INSERTED.Id
            VALUES (@s, @w, N'Pending', @json, @n, @target, @lo, @hi, @tb, @ta, @hb, @ha, @note, @by, @now,
                @method, @ct, @clo, @chi, @cb, @ca)
            """,
            new
            {
                s = storeCode, w = weekStart.ToDateTime(TimeOnly.MinValue), json = JsonSerializer.Serialize(edits, Json),
                n = edits.Count, target = after?.TcphTarget, lo = after?.TcphMin, hi = after?.TcphMax, tb = before?.Tcph,
                ta = after?.Tcph, hb = before?.LaborHours, ha = after?.LaborHours,
                note = string.IsNullOrWhiteSpace(note) ? null : note.Trim()[..Math.Min(note.Trim().Length, 500)],
                by = requestedBy, now,
                method = string.Equals(after?.Method, "cpch", StringComparison.OrdinalIgnoreCase) ? "cpch" : "tcph",
                ct = after?.CpchTarget, clo = after?.CpchMin, chi = after?.CpchMax, cb = before?.Cpch, ca = after?.Cpch
            }, tx, cancellationToken: cancellationToken));
        await tx.CommitAsync(cancellationToken);
        return id;
    }

    public async Task<IReadOnlyList<ScheduleEditRequestDto>> ListAsync(
        IReadOnlyCollection<string>? stores,
        string? status,
        string? storeCode,
        DateOnly? weekStart,
        CancellationToken cancellationToken = default)
    {
        if (stores is { Count: 0 }) return [];
        var sql = """
            SELECT TOP 200 r.*, s.Name AS StoreName FROM sched.schedule_edit_request r
            LEFT JOIN dbo.dim_store s ON s.Code = r.StoreCode
            WHERE 1 = 1
            """;
        if (stores is not null) sql += " AND r.StoreCode IN @stores";
        if (!string.IsNullOrWhiteSpace(status)) sql += " AND r.Status = @status";
        if (!string.IsNullOrWhiteSpace(storeCode)) sql += " AND r.StoreCode = @store";
        if (weekStart is not null) sql += " AND r.WeekStart = @week";
        sql += " ORDER BY CASE WHEN r.Status = N'Pending' THEN 0 ELSE 1 END, r.RequestedAt DESC";
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var rows = (await conn.QueryAsync(new CommandDefinition(sql, new
        {
            stores, status = status?.Trim(), store = storeCode?.Trim(), week = weekStart?.ToDateTime(TimeOnly.MinValue)
        }, cancellationToken: cancellationToken))).ToList();
        return await MapAsync(conn, rows, cancellationToken);
    }

    public async Task<ScheduleEditRequestDto?> GetAsync(int id, CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var rows = (await conn.QueryAsync(new CommandDefinition(
            """
            SELECT r.*, s.Name AS StoreName FROM sched.schedule_edit_request r
            LEFT JOIN dbo.dim_store s ON s.Code = r.StoreCode WHERE r.Id = @id
            """, new { id }, cancellationToken: cancellationToken))).ToList();
        return (await MapAsync(conn, rows, cancellationToken)).FirstOrDefault();
    }

    public async Task<IReadOnlyList<ShiftEditRequest>> GetEditsAsync(int id, CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var json = await conn.ExecuteScalarAsync<string?>(new CommandDefinition(
            "SELECT EditsJson FROM sched.schedule_edit_request WHERE Id = @id", new { id }, cancellationToken: cancellationToken));
        return json is null ? [] : JsonSerializer.Deserialize<List<ShiftEditRequest>>(json, Json) ?? [];
    }

    public async Task<bool> DecideAsync(int id, string status, string decidedBy, string? note, CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var n = await conn.ExecuteAsync(new CommandDefinition(
            """
            UPDATE sched.schedule_edit_request SET Status = @st, DecidedBy = @by, DecidedAt = @now, DecisionNote = @note
            WHERE Id = @id AND Status = N'Pending'
            """,
            new { id, st = status, by = decidedBy, now = VietnamNow(), note = string.IsNullOrWhiteSpace(note) ? null : note.Trim() },
            cancellationToken: cancellationToken));
        return n == 1;
    }

    public async Task<int> CountPendingAsync(IReadOnlyCollection<string>? stores, string? requestedBy, CancellationToken cancellationToken = default)
    {
        if (stores is { Count: 0 }) return 0;
        var sql = "SELECT COUNT(*) FROM sched.schedule_edit_request WHERE Status = N'Pending'";
        if (stores is not null) sql += " AND StoreCode IN @stores";
        if (requestedBy is not null) sql += " AND RequestedBy = @by";
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        return await conn.ExecuteScalarAsync<int>(new CommandDefinition(sql, new { stores, by = requestedBy }, cancellationToken: cancellationToken));
    }

    // ------------------------------------------------------------------ helpers
    private static DateTime VietnamNow() => DateTime.UtcNow.AddHours(7).Date.AddSeconds((int)DateTime.UtcNow.AddHours(7).TimeOfDay.TotalSeconds);

    private static async Task<List<ScheduleEditRequestDto>> MapAsync(SqlConnection conn, List<dynamic> rows, CancellationToken ct)
    {
        var list = new List<ScheduleEditRequestDto>();
        var reasons = (await conn.QueryAsync<(string Code, string Label)>(new CommandDefinition(
                "SELECT Code, Label FROM sched.edit_reason", cancellationToken: ct)))
            .ToDictionary(x => x.Code, x => x.Label, StringComparer.OrdinalIgnoreCase);
        foreach (var r in rows)
        {
            var edits = JsonSerializer.Deserialize<List<ShiftEditRequest>>((string)r.EditsJson, Json) ?? [];
            DateTime week = r.WeekStart;
            var ids = edits.Select(e => e.EmployeeId).Distinct().ToList();
            var names = ids.Count == 0 ? new Dictionary<string, string>() : (await conn.QueryAsync<(string Id, string Name)>(new CommandDefinition(
                    "SELECT CAST(EmployeeNumber AS NVARCHAR(20)) AS Id, FullName AS Name FROM dbo.dim_employee WHERE CAST(EmployeeNumber AS NVARCHAR(20)) IN @ids",
                    new { ids }, cancellationToken: ct)))
                .GroupBy(x => x.Id).ToDictionary(g => g.Key, g => g.First().Name);
            var stored = ids.Count == 0 ? new Dictionary<(string, DateTime), string>() : (await conn.QueryAsync<(string EmployeeId, DateTime WorkDate, string DayType, TimeSpan? StartTime, TimeSpan? EndTime, string? OffReason)>(
                    new CommandDefinition(
                        "SELECT EmployeeId, WorkDate, DayType, StartTime, EndTime, OffReason FROM sched.ScheduleRoster WHERE StoreCode = @s AND WeekStart = @w AND EmployeeId IN @ids",
                        new { s = (string)r.StoreCode, w = week, ids }, cancellationToken: ct)))
                .ToDictionary(x => (x.EmployeeId, x.WorkDate.Date), x => x.StartTime is { } s && x.EndTime is { } e
                    ? $"{s:hh\\:mm}-{e:hh\\:mm}" : x.OffReason ?? x.DayType);
            list.Add(new ScheduleEditRequestDto
            {
                Id = r.Id,
                StoreCode = r.StoreCode,
                StoreName = r.StoreName,
                WeekStart = week.ToString("yyyy-MM-dd"),
                Status = r.Status,
                EditCount = r.EditCount,
                TcphTarget = ToDouble(r.TcphTarget),
                TcphMin = ToDouble(r.TcphMin),
                TcphMax = ToDouble(r.TcphMax),
                TcphBefore = ToDouble(r.TcphBefore),
                TcphAfter = ToDouble(r.TcphAfter),
                LaborHoursBefore = ToDouble(r.LaborHoursBefore),
                LaborHoursAfter = ToDouble(r.LaborHoursAfter),
                DemandMethod = MethodOr((object?)r.DemandMethod),
                CpchTarget = ToDouble(r.CpchTarget),
                CpchMin = ToDouble(r.CpchMin),
                CpchMax = ToDouble(r.CpchMax),
                CpchBefore = ToDouble(r.CpchBefore),
                CpchAfter = ToDouble(r.CpchAfter),
                RequestNote = r.RequestNote,
                RequestedBy = r.RequestedBy,
                RequestedAt = ((DateTime)r.RequestedAt).ToString("yyyy-MM-dd HH:mm"),
                DecidedBy = r.DecidedBy,
                DecidedAt = r.DecidedAt is DateTime d ? d.ToString("yyyy-MM-dd HH:mm") : null,
                DecisionNote = r.DecisionNote,
                Edits = edits.Select(e => new ScheduleEditRequestItemDto
                {
                    EmployeeId = e.EmployeeId,
                    EmployeeName = names.GetValueOrDefault(e.EmployeeId, e.EmployeeId),
                    WorkDate = e.WorkDate,
                    OldValue = DateTime.TryParseExact(e.WorkDate, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var wd)
                        ? stored.GetValueOrDefault((e.EmployeeId, wd.Date), "—") : "—",
                    NewValue = string.Equals(e.Action, "set", StringComparison.OrdinalIgnoreCase) ? $"{e.StartTime}-{e.EndTime}" : "OFF (Chỉnh tay)",
                    Note = e.Note,
                    ReasonLabel = e.ReasonCode is { } rc ? reasons.GetValueOrDefault(rc, rc) : null
                }).OrderBy(e => e.WorkDate).ThenBy(e => e.EmployeeName).ToList()
            });
        }
        return list;
    }

    private static double? ToDouble(object? v) => v is null ? null : Convert.ToDouble(v, CultureInfo.InvariantCulture);

    private static string MethodOr(object? v)
    {
        var text = v is null or DBNull ? null : Convert.ToString(v, CultureInfo.InvariantCulture);
        return string.IsNullOrWhiteSpace(text) ? "tcph" : text.Trim().ToLowerInvariant();
    }
}
