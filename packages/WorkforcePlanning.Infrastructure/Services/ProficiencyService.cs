using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;

namespace WorkforcePlanning.Infrastructure.Services;

/// <summary>
/// Store Proficiency Chart (levels 1..3 for the 6 stations) in dbo.employee_proficiency (created by the scheduling
/// platform, migration 0006). The engine reads it through sched.vw_engine_proficiency for the skill check.
/// Edited one employee at a time here (Nhân viên page / roster drawer); bulk import / export is the one "Nhân viên" Excel
/// (<see cref="EmployeeExcelService"/>: employee columns + Ngày được đánh giá + the 6 stations).
/// </summary>
public class ProficiencyService : IProficiencyService
{
    private readonly string _connectionString;

    public ProficiencyService(IConfiguration configuration)
    {
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required.");
    }

    private SqlConnection Connect() => new(_connectionString);

    public async Task<IReadOnlyList<ProficiencyRowDto>> ListAsync(string storeCode, CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var rows = await conn.QueryAsync(new CommandDefinition(
            "SELECT * FROM sched.vw_input_proficiency WHERE StoreCode = @s AND Status = N'Active' ORDER BY EmployeeName",
            new { s = storeCode.Trim() }, cancellationToken: cancellationToken));
        return rows.Select(Map).ToList();
    }

    public async Task<ProficiencyRowDto?> GetAsync(int employeeDbId, CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var row = await conn.QuerySingleOrDefaultAsync(new CommandDefinition(
            "SELECT * FROM sched.vw_input_proficiency WHERE EmployeeDbId = @id",
            new { id = employeeDbId }, cancellationToken: cancellationToken));
        return row is null ? null : Map(row);
    }

    public async Task<ProficiencyRowDto?> UpdateAsync(
        int employeeDbId,
        UpdateProficiencyRequest request,
        string updatedBy,
        CancellationToken cancellationToken = default)
    {
        var levels = new int?[] { request.TeaCoffee, request.Topping, request.Bread, request.Cashier, request.Lobby, request.Presenter };
        if (levels.Any(l => l is not null and (< 1 or > 3)))
            throw new ArgumentException("Level phải từ 1 đến 3 (để trống = chưa đánh giá).");
        DateOnly? assessed = null;
        if (!string.IsNullOrWhiteSpace(request.AssessedOn))
        {
            if (!DateOnly.TryParseExact(request.AssessedOn, "yyyy-MM-dd", out var d))
                throw new ArgumentException("Ngày đánh giá phải là YYYY-MM-DD.");
            assessed = d;
        }

        var existing = await GetAsync(employeeDbId, cancellationToken);
        if (existing is null) return null;

        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        await using var tx = await conn.BeginTransactionAsync(cancellationToken);
        await WriteLevelsAsync(conn, (SqlTransaction)tx, employeeDbId, levels, assessed, updatedBy, cancellationToken);
        await BumpMetaAsync(conn, (SqlTransaction)tx, updatedBy, $"proficiency {existing.StoreCode} {existing.EmployeeId}", cancellationToken);
        await tx.CommitAsync(cancellationToken);
        return await GetAsync(employeeDbId, cancellationToken);
    }

    // ------------------------------------------------------------------ helpers
    /// <summary>Levels of every employee (dbo.dim_employee.Id -> 6 stations in <see cref="ProficiencyStations.All"/> order
    /// + Ngày được đánh giá); used by the employee list and the "Nhân viên" Excel (employee + skill in one file).</summary>
    internal static async Task<Dictionary<int, SkillLevels>> LoadLevelsAsync(
        System.Data.Common.DbConnection conn, System.Data.Common.DbTransaction? tx, IReadOnlyCollection<int>? employeeIds, CancellationToken ct)
    {
        var map = new Dictionary<int, SkillLevels>();
        if (employeeIds is { Count: 0 }) return map;
        var sql = "SELECT EmployeeId, Station, Level, AssessedOn FROM dbo.employee_proficiency"
                  + (employeeIds is null ? "" : " WHERE EmployeeId IN @ids");
        var rows = await conn.QueryAsync<(int EmployeeId, string Station, byte Level, DateTime? AssessedOn)>(
            new CommandDefinition(sql, new { ids = employeeIds }, tx, cancellationToken: ct));
        foreach (var r in rows)
        {
            var i = Array.FindIndex(ProficiencyStations.All, s => s.Code == r.Station);
            if (i < 0) continue;
            if (!map.TryGetValue(r.EmployeeId, out var x))
                map[r.EmployeeId] = x = new SkillLevels(new int?[ProficiencyStations.All.Length], null);
            x.Levels[i] = r.Level;
            if (r.AssessedOn is { } a && (x.AssessedOn is null || DateOnly.FromDateTime(a) > x.AssessedOn))
                map[r.EmployeeId] = x = x with { AssessedOn = DateOnly.FromDateTime(a) };
        }
        return map;
    }

    internal static async Task WriteLevelsAsync(
        SqlConnection conn, SqlTransaction tx, int employeeDbId, int?[] levels, DateOnly? assessed, string user, CancellationToken ct)
    {
        for (var i = 0; i < ProficiencyStations.All.Length; i++)
        {
            var station = ProficiencyStations.All[i].Code;
            if (levels[i] is null)
            {
                await conn.ExecuteAsync(new CommandDefinition(
                    "DELETE FROM dbo.employee_proficiency WHERE EmployeeId = @e AND Station = @s",
                    new { e = employeeDbId, s = station }, tx, cancellationToken: ct));
                continue;
            }
            await conn.ExecuteAsync(new CommandDefinition(
                """
                MERGE dbo.employee_proficiency AS t
                USING (SELECT @e AS EmployeeId, @s AS Station) AS x ON t.EmployeeId = x.EmployeeId AND t.Station = x.Station
                WHEN MATCHED THEN UPDATE SET Level = @l, AssessedOn = @a, UpdatedAt = SYSDATETIMEOFFSET(), UpdatedBy = @u
                WHEN NOT MATCHED THEN INSERT (EmployeeId, Station, Level, AssessedOn, UpdatedAt, UpdatedBy)
                     VALUES (@e, @s, @l, @a, SYSDATETIMEOFFSET(), @u);
                """,
                new { e = employeeDbId, s = station, l = (byte)levels[i]!.Value, a = assessed?.ToDateTime(TimeOnly.MinValue), u = user },
                tx, cancellationToken: ct));
        }
    }

    /// <summary>Every input write bumps sched.meta_build (Vietnam time), like the platform's other input edits.</summary>
    internal static Task BumpMetaAsync(SqlConnection conn, SqlTransaction tx, string user, string detail, CancellationToken ct) =>
        conn.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO sched.meta_build (Component, DataVersion, BuiltAt, BuiltBy, Detail)
            SELECT N'inputs', ISNULL(MAX(DataVersion), 0) + 1,
                   CAST(SWITCHOFFSET(SYSDATETIMEOFFSET(), '+07:00') AS DATETIME2(0)), @u, @d
            FROM sched.meta_build
            """,
            new { u = user, d = detail }, tx, cancellationToken: ct));

    private static ProficiencyRowDto Map(dynamic r) => new()
    {
        StoreCode = r.StoreCode ?? "",
        EmployeeDbId = SchedulingValueFormatter.ToInt(r.EmployeeDbId),
        EmployeeId = r.EmployeeId ?? "",
        EmployeeName = r.EmployeeName ?? "",
        Position = r.Position,
        EmploymentType = r.EmploymentType,
        Status = r.Status,
        TeaCoffee = r.TeaCoffee is null ? null : SchedulingValueFormatter.ToInt(r.TeaCoffee),
        Topping = r.Topping is null ? null : SchedulingValueFormatter.ToInt(r.Topping),
        Bread = r.Bread is null ? null : SchedulingValueFormatter.ToInt(r.Bread),
        Cashier = r.Cashier is null ? null : SchedulingValueFormatter.ToInt(r.Cashier),
        Lobby = r.Lobby is null ? null : SchedulingValueFormatter.ToInt(r.Lobby),
        Presenter = r.Presenter is null ? null : SchedulingValueFormatter.ToInt(r.Presenter),
        AssessedOn = SchedulingValueFormatter.DateToString(r.AssessedOn),
        UpdatedAt = r.UpdatedAt is DateTimeOffset dto ? dto.ToOffset(TimeSpan.FromHours(7)).ToString("yyyy-MM-dd HH:mm") : null,
        UpdatedBy = r.UpdatedBy
    };

    /// <summary>Levels 1..3 of the 6 stations (null = chưa đánh giá) + Ngày được đánh giá.</summary>
    internal sealed record SkillLevels(int?[] Levels, DateOnly? AssessedOn)
    {
        public bool SameAs(int?[] levels, DateOnly? assessed) =>
            AssessedOn == assessed && Levels.SequenceEqual(levels);
    }
}
