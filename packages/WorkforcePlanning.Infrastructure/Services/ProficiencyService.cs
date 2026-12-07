using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using ClosedXML.Excel;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;

namespace WorkforcePlanning.Infrastructure.Services;

/// <summary>
/// Store Proficiency Chart (levels 1..3 for the 6 stations) in dbo.employee_proficiency (created by the scheduling
/// platform, migration 0006). The engine reads it through sched.vw_engine_proficiency for the skill check.
/// Import accepts the PLH chart as it is (header row with the station names, "Họ và tên", optional "Mã NV") or the
/// template from <see cref="ExportTemplateAsync"/>; rows are matched by "Mã NV", else by name within the store.
/// A blank level clears that station; employees not in the file keep their levels.
/// </summary>
public partial class ProficiencyService : IProficiencyService
{
    private const string SheetName = "Proficiency";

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

    public async Task<byte[]> ExportTemplateAsync(string storeCode, CancellationToken cancellationToken = default)
    {
        var rows = await ListAsync(storeCode, cancellationToken);
        using var wb = new XLWorkbook();
        var ws = wb.Worksheets.Add(SheetName);
        ws.Cell(1, 1).Value = "Tên Cửa hàng";
        ws.Cell(1, 2).Value = storeCode;
        ws.Cell(2, 1).Value = "Level 1-3 (3 = đạt ISB level 3); để trống = chưa đánh giá. Ngày đánh giá dạng dd/MM/yyyy.";
        string[] headers = ["Mã NV", "Họ và tên", "Chức danh", "Ngày được đánh giá",
            .. ProficiencyStations.All.Select(s => s.Label)];
        const int headerRow = 4;
        for (var c = 0; c < headers.Length; c++)
            ws.Cell(headerRow, c + 1).Value = headers[c];
        ws.Row(headerRow).Style.Font.Bold = true;
        var r = headerRow + 1;
        foreach (var e in rows)
        {
            ws.Cell(r, 1).Value = e.EmployeeId;
            ws.Cell(r, 2).Value = e.EmployeeName;
            ws.Cell(r, 3).Value = e.Position;
            if (e.AssessedOn is not null && DateOnly.TryParseExact(e.AssessedOn, "yyyy-MM-dd", out var d))
            {
                ws.Cell(r, 4).Value = d.ToDateTime(TimeOnly.MinValue);
                ws.Cell(r, 4).Style.DateFormat.Format = "dd/MM/yyyy";
            }
            int?[] lv = [e.TeaCoffee, e.Topping, e.Bread, e.Cashier, e.Lobby, e.Presenter];
            for (var i = 0; i < lv.Length; i++)
                if (lv[i] is { } v) ws.Cell(r, 5 + i).Value = v;
            r++;
        }
        ws.Column(1).Width = 12;
        ws.Column(2).Width = 28;
        ws.Column(3).Width = 18;
        ws.Column(4).Width = 18;
        for (var i = 0; i < ProficiencyStations.All.Length; i++) ws.Column(5 + i).Width = 15;
        ws.SheetView.FreezeRows(headerRow);
        using var buf = new MemoryStream();
        wb.SaveAs(buf);
        return buf.ToArray();
    }

    public async Task<ProficiencyImportResultDto> ImportExcelAsync(
        string storeCode,
        Stream content,
        string updatedBy,
        CancellationToken cancellationToken = default)
    {
        storeCode = storeCode.Trim();
        var result = new ProficiencyImportResultDto { StoreCode = storeCode };
        using var wb = new XLWorkbook(content);
        var ws = wb.Worksheets.FirstOrDefault(w => FindHeader(w) is not null)
            ?? throw new ArgumentException("Không tìm thấy dòng tiêu đề có các quầy (Cashier, Topping, ...).");
        var (headerRow, cols) = FindHeader(ws)!.Value;
        if (!cols.ContainsKey("name") && !cols.ContainsKey("code"))
            throw new ArgumentException("Thiếu cột \"Mã NV\" hoặc \"Họ và tên\".");

        var fileStore = FileStoreCode(ws, headerRow);
        if (fileStore is not null && fileStore != storeCode)
            throw new ArgumentException($"File là của store {fileStore}, đang import cho store {storeCode}.");

        var employees = await ListAsync(storeCode, cancellationToken);
        var byCode = employees.ToDictionary(e => e.EmployeeId, StringComparer.OrdinalIgnoreCase);
        var byName = employees.GroupBy(e => NormName(e.EmployeeName)).ToDictionary(g => g.Key, g => g.ToList());

        var updates = new List<(ProficiencyRowDto Emp, int?[] Levels, DateOnly? Assessed)>();
        var seen = new HashSet<int>();
        var last = ws.LastRowUsed()?.RowNumber() ?? headerRow;
        for (var r = headerRow + 1; r <= last; r++)
        {
            var code = cols.TryGetValue("code", out var cc) ? CellText(ws.Cell(r, cc)) : "";
            var name = cols.TryGetValue("name", out var nc) ? CellText(ws.Cell(r, nc)) : "";
            // "Mã NV" and "Họ và tên" filled the other way round (name under Mã NV, number under Họ và tên): swap
            if (code.Length > 0 && !code.All(char.IsDigit) && name.Length > 0 && name.All(char.IsDigit))
                (code, name) = (name, code);
            var stationCells = ProficiencyStations.All.Select(s => CellText(ws.Cell(r, cols[s.Code]))).ToArray();
            if (code.Length == 0 && name.Length == 0) continue;
            if (code.Length == 0 && stationCells.All(x => x.Length == 0) && IsFooter(name)) continue;
            result.RowsRead++;
            var label = code.Length > 0 ? $"{code} {name}".Trim() : name;

            ProficiencyRowDto? emp = null;
            if (code.Length > 0)
            {
                if (!byCode.TryGetValue(code, out emp))
                {
                    result.Unmatched.Add($"Dòng {r}: {label} (mã không thuộc store {storeCode})");
                    continue;
                }
            }
            else if (byName.TryGetValue(NormName(name), out var same))
            {
                if (same.Count > 1)
                {
                    result.Unmatched.Add($"Dòng {r}: {label} (trùng tên, cần thêm Mã NV)");
                    continue;
                }
                emp = same[0];
                result.MatchedByName++;
            }
            else
            {
                result.Unmatched.Add($"Dòng {r}: {label} (không tìm thấy tên trong store {storeCode})");
                continue;
            }

            var levels = new int?[stationCells.Length];
            var bad = false;
            for (var i = 0; i < stationCells.Length; i++)
            {
                if (stationCells[i].Length == 0) continue;
                if (int.TryParse(stationCells[i], NumberStyles.Integer, CultureInfo.InvariantCulture, out var lv) && lv is >= 1 and <= 3)
                    levels[i] = lv;
                else if (double.TryParse(stationCells[i], NumberStyles.Float, CultureInfo.InvariantCulture, out var dv)
                         && dv is >= 1 and <= 3 && Math.Abs(dv - Math.Round(dv)) < 1e-9)
                    levels[i] = (int)Math.Round(dv);
                else
                {
                    result.Errors.Add($"Dòng {r}: {label} — {ProficiencyStations.All[i].Label} = \"{stationCells[i]}\" (phải là 1, 2 hoặc 3)");
                    bad = true;
                }
            }
            if (bad) continue;
            if (!seen.Add(emp.EmployeeDbId))
            {
                result.Errors.Add($"Dòng {r}: {label} xuất hiện nhiều lần trong file");
                continue;
            }
            DateOnly? assessed = cols.TryGetValue("assessed", out var ac) ? CellDate(ws.Cell(r, ac)) : null;
            updates.Add((emp, levels, assessed));
        }

        if (result.Errors.Count > 0)
            return result;                       // nothing written until the file is clean

        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        await using var tx = await conn.BeginTransactionAsync(cancellationToken);
        foreach (var (emp, levels, assessed) in updates)
            await WriteLevelsAsync(conn, (SqlTransaction)tx, emp.EmployeeDbId, levels, assessed, updatedBy, cancellationToken);
        if (updates.Count > 0)
            await BumpMetaAsync(conn, (SqlTransaction)tx, updatedBy, $"proficiency {storeCode} import {updates.Count}", cancellationToken);
        await tx.CommitAsync(cancellationToken);

        result.EmployeesUpdated = updates.Count;
        result.NotInFile = employees.Where(e => !seen.Contains(e.EmployeeDbId))
            .Select(e => $"{e.EmployeeId} {e.EmployeeName}").ToList();
        return result;
    }

    // ------------------------------------------------------------------ helpers
    private static async Task WriteLevelsAsync(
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
    private static Task BumpMetaAsync(SqlConnection conn, SqlTransaction tx, string user, string detail, CancellationToken ct) =>
        conn.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO sched.meta_build (Component, DataVersion, BuiltAt, BuiltBy, Detail)
            SELECT N'inputs', ISNULL(MAX(DataVersion), 0) + 1,
                   CAST(SWITCHOFFSET(SYSDATETIMEOFFSET(), '+07:00') AS DATETIME2(0)), @u, @d
            FROM sched.meta_build
            """,
            new { u = user, d = detail }, tx, cancellationToken: ct));

    /// <summary>Header row = first row (of the first 30) where every station label is found; -> column per key.</summary>
    private static (int Row, Dictionary<string, int> Cols)? FindHeader(IXLWorksheet ws)
    {
        var maxCol = Math.Min(ws.LastColumnUsed()?.ColumnNumber() ?? 0, 60);
        for (var r = 1; r <= 30; r++)
        {
            var cols = new Dictionary<string, int>();
            for (var c = 1; c <= maxCol; c++)
            {
                var h = NormHeader(CellText(ws.Cell(r, c)));
                if (h.Length == 0) continue;
                foreach (var (code, label) in ProficiencyStations.All)
                    if (h == NormHeader(label) && !cols.ContainsKey(code)) cols[code] = c;
                if (h is "ma nv" or "ma nhan vien" or "employee id" or "msnv" or "ma so nhan vien") cols.TryAdd("code", c);
                if (h is "ho va ten" or "ho ten" or "ten nhan vien" or "employee name") cols.TryAdd("name", c);
                if (h is "ngay duoc danh gia" or "ngay danh gia") cols.TryAdd("assessed", c);
            }
            if (ProficiencyStations.All.All(s => cols.ContainsKey(s.Code)))
            {
                // the PLH chart puts "Họ và tên" etc. in merged cells above the station row
                for (var up = r - 1; up >= Math.Max(1, r - 3) && (!cols.ContainsKey("name") || !cols.ContainsKey("assessed")); up--)
                    for (var c = 1; c <= maxCol; c++)
                    {
                        var h = NormHeader(CellText(ws.Cell(up, c)));
                        if (h is "ho va ten" or "ho ten") cols.TryAdd("name", c);
                        if (h is "ma nv" or "ma nhan vien") cols.TryAdd("code", c);
                        if (h is "ngay duoc danh gia" or "ngay danh gia") cols.TryAdd("assessed", c);
                    }
                return (r, cols);
            }
        }
        return null;
    }

    /// <summary>"Tên Cửa hàng" cell above the header ("2184 - Celadon Tân Phú" or "2184") -> "2184".</summary>
    private static string? FileStoreCode(IXLWorksheet ws, int headerRow)
    {
        for (var r = 1; r < headerRow; r++)
        {
            var row = ws.Row(r);
            var cells = row.CellsUsed().ToList();
            for (var i = 0; i < cells.Count; i++)
            {
                if (NormHeader(cells[i].GetString()) != "ten cua hang") continue;
                for (var j = i + 1; j < cells.Count; j++)
                {
                    var m = StoreCodeRegex().Match(cells[j].GetString());
                    if (m.Success) return m.Value;
                }
            }
        }
        return null;
    }

    private static bool IsFooter(string s)
    {
        var n = NormHeader(s);
        return n.StartsWith("tong") || n.StartsWith("phong") || n.StartsWith("nguoi soan");
    }

    private static string CellText(IXLCell cell)
    {
        if (cell.IsEmpty()) return "";
        if (cell.DataType == XLDataType.Number)
            return cell.GetDouble().ToString(CultureInfo.InvariantCulture);
        return cell.GetFormattedString().Trim();
    }

    private static DateOnly? CellDate(IXLCell cell)
    {
        if (cell.IsEmpty()) return null;
        if (cell.DataType == XLDataType.DateTime) return DateOnly.FromDateTime(cell.GetDateTime());
        var s = cell.GetFormattedString().Trim();
        string[] formats = ["dd/MM/yyyy", "d/M/yyyy", "yyyy-MM-dd", "dd.MM.yyyy"];
        return DateOnly.TryParseExact(s, formats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;
    }

    private static string RemoveDiacritics(string s)
    {
        var n = s.Replace('đ', 'd').Replace('Đ', 'D').Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(n.Length);
        foreach (var ch in n)
            if (CharUnicodeInfo.GetUnicodeCategory(ch) != UnicodeCategory.NonSpacingMark) sb.Append(ch);
        return sb.ToString().Normalize(NormalizationForm.FormC);
    }

    private static string NormHeader(string s) => Spaces().Replace(RemoveDiacritics(s).ToLowerInvariant(), " ").Trim();

    /// <summary>Name key: no diacritics, lower case, single spaces ("Nguyễn  Văn A" == "nguyen van a").</summary>
    private static string NormName(string s) => NormHeader(s);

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

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    [GeneratedRegex(@"\d{3,5}")]
    private static partial Regex StoreCodeRegex();
}
