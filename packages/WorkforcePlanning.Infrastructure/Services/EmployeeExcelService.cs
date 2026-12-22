using System.Globalization;
using System.Text;
using ClosedXML.Excel;
using FluentValidation;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Domain.Constants;
using WorkforcePlanning.Domain.Entities;
using WorkforcePlanning.Infrastructure.Persistence;

namespace WorkforcePlanning.Infrastructure.Services;

/// <summary>
/// The one "Nhân viên" Excel (template = export): employee master (as the Availability File sheet "Employee Master" +
/// column Plant) then the store Proficiency Chart of the employee: "Ngày được đánh giá" + the 6 stations (level 1..3).
/// Files without the skill columns (old employee template) only update the employees.
/// </summary>
internal static class EmployeeExcelColumns
{
    public const string SheetName = "Nhân viên";
    public const string OldSheetName = "Employee Master";
    public const string AssessedHeader = "Ngày được đánh giá";
    /// <summary>Sheet holding the values the dropdown columns accept (also how to fill the file).</summary>
    public const string ListSheetName = "Danh mục";
    /// <summary>Empty rows below the exported data that still carry the dropdowns / checks.</summary>
    public const int BlankRows = 500;

    public static readonly string[] EmployeeHeaders =
    [
        "Employee Name",
        "Employee ID",
        "Position",
        "Employment Type",
        "Labor group",
        "Status",
        "Plant"
    ];

    public static readonly string[] Headers =
        [.. EmployeeHeaders, .. ProficiencyStations.All.Select(s => s.Label), AssessedHeader];
}

internal sealed class EmployeeExcelService
{
    private readonly WorkforcePlanningDbContext _db;
    private readonly IValidator<UpsertEmployeeRequest> _validator;

    public EmployeeExcelService(
        WorkforcePlanningDbContext db,
        IValidator<UpsertEmployeeRequest> validator)
    {
        _db = db;
        _validator = validator;
    }

    public async Task<byte[]> ExportAsync(
        string? plantCode,
        IReadOnlyCollection<string>? accessiblePlantCodes,
        CancellationToken cancellationToken)
    {
        var rows = await QueryForExportAsync(plantCode, accessiblePlantCodes, cancellationToken);
        var skills = await ProficiencyService.LoadLevelsAsync(_db.Database.GetDbConnection(), null, null, cancellationToken);

        using var wb = new XLWorkbook();
        var ws = wb.Worksheets.Add(EmployeeExcelColumns.SheetName);

        for (var c = 0; c < EmployeeExcelColumns.Headers.Length; c++)
            ws.Cell(1, c + 1).Value = EmployeeExcelColumns.Headers[c];

        var headerRow = ws.Row(1);
        headerRow.Style.Font.Bold = true;
        ws.SheetView.FreezeRows(1);
        ws.SheetView.FreezeColumns(2);
        const int firstStation = 8;
        var lastStation = firstStation + ProficiencyStations.All.Length - 1;
        var assessedCol = lastStation + 1;          // last column, may be blank
        var lastCol = assessedCol;
        ws.Range(1, 1, 1, firstStation - 1).Style.Fill.BackgroundColor = XLColor.FromHtml("#DDEBF7");
        ws.Range(1, firstStation, 1, lastCol).Style.Fill.BackgroundColor = XLColor.FromHtml("#E2EFDA");
        ws.Cell(1, assessedCol).GetComment().AddText("Ngày được đánh giá kỹ năng, dạng dd/MM/yyyy; có thể để trống.");
        ws.Cell(1, firstStation).GetComment().AddText(
            "Mức 1-3 cho 6 quầy (3 = đạt ISB mức 3); để trống = chưa đánh giá. Cập nhật trước ngày 15 hàng tháng.");

        var r = 2;
        foreach (var e in rows)
        {
            ws.Cell(r, 1).Value = e.FullName;
            ws.Cell(r, 2).Value = e.EmployeeNumber;
            ws.Cell(r, 3).Value = e.Position;
            ws.Cell(r, 4).Value = e.EmploymentType;
            ws.Cell(r, 5).Value = e.LaborGroup;
            ws.Cell(r, 6).Value = e.Status;
            if (TryParsePlantCodeAsInt(e.PlantCode, out var plantInt))
                ws.Cell(r, 7).Value = plantInt;
            else
                ws.Cell(r, 7).Value = e.PlantCode;
            if (skills.TryGetValue(e.Id, out var sk))
            {
                if (sk.AssessedOn is { } d)
                    ws.Cell(r, assessedCol).Value = d.ToDateTime(TimeOnly.MinValue);
                for (var i = 0; i < sk.Levels.Length; i++)
                    if (sk.Levels[i] is { } v) ws.Cell(r, firstStation + i).Value = v;
            }
            r++;
        }

        ws.Columns().AdjustToContents();
        ws.Column(2).Style.NumberFormat.Format = "0";
        ws.Column(7).Style.NumberFormat.Format = "0";
        ws.Column(assessedCol).Style.DateFormat.Format = "dd/MM/yyyy";
        ws.Column(assessedCol).Width = 19;
        for (var c = firstStation; c <= lastStation; c++)
        {
            ws.Column(c).Width = 15;
            ws.Column(c).Style.Alignment.Horizontal = XLAlignmentHorizontalValues.Center;
        }
        var stores = await _db.Stores.AsNoTracking().Select(s => s.Code).ToListAsync(cancellationToken);
        var plants = stores
            .Where(c => accessiblePlantCodes is null || accessiblePlantCodes.Contains(c, StringComparer.OrdinalIgnoreCase))
            .OrderBy(c => c, StringComparer.Ordinal)
            .ToList();
        AddInputRules(wb, ws, r - 1 + EmployeeExcelColumns.BlankRows, plants, firstStation, lastStation, assessedCol);

        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        return ms.ToArray();
    }

    /// <summary>Column types and input rules: dropdowns (only listed values) for Position / Employment Type / Labor group /
    /// Status / Plant, whole numbers for Employee ID and the skill levels, a date for "Ngày được đánh giá".</summary>
    private static void AddInputRules(XLWorkbook wb, IXLWorksheet ws, int lastRow, IReadOnlyList<string> plants,
        int firstStation, int lastStation, int assessedCol)
    {
        var lists = wb.Worksheets.Add(EmployeeExcelColumns.ListSheetName);
        var catalog = new (int Column, string Header, IReadOnlyList<string> Values)[]
        {
            (3, "Position", EmployeeCatalog.Positions),
            (4, "Employment Type", EmployeeCatalog.EmploymentTypes),
            (5, "Labor group", EmployeeCatalog.LaborGroups),
            (6, "Status", EmployeeCatalog.Statuses),
            (7, "Plant", plants),
        };
        for (var i = 0; i < catalog.Length; i++)
        {
            var (column, header, values) = catalog[i];
            lists.Cell(1, i + 1).Value = header;
            for (var v = 0; v < values.Count; v++)
            {
                // the plant column holds numbers, so its list must hold numbers too
                if (column == 7 && TryParsePlantCodeAsInt(values[v], out var n)) lists.Cell(v + 2, i + 1).Value = n;
                else lists.Cell(v + 2, i + 1).Value = values[v];
            }
            if (values.Count == 0) continue;
            var list = ws.Range(2, column, lastRow, column).CreateDataValidation();
            list.List(lists.Range(2, i + 1, values.Count + 1, i + 1), true);
            Reject(list, header, $"Chọn giá trị có trong danh sách (sheet \"{EmployeeExcelColumns.ListSheetName}\").");
        }
        lists.Row(1).Style.Font.Bold = true;
        lists.Columns(1, catalog.Length).Width = 26;

        var help = catalog.Length + 2;
        lists.Cell(1, help).Value = "Cột";
        lists.Cell(1, help + 1).Value = "Kiểu dữ liệu";
        lists.Cell(1, help + 2).Value = "Quy định nhập";
        var rows = new[]
        {
            ("Employee Name", "Chữ", "Bắt buộc, tối đa 200 ký tự. Dòng trống tên bị bỏ qua."),
            ("Employee ID", "Số nguyên", "Bắt buộc, lớn hơn 0, không trùng trong file."),
            ("Position", "Danh sách", "Chọn trong danh sách."),
            ("Employment Type", "Danh sách", "Chọn trong danh sách."),
            ("Labor group", "Danh sách", "Chọn trong danh sách."),
            ("Status", "Danh sách", "Chọn trong danh sách; để trống = Active. Nghỉ việc chuyển Inactive."),
            ("Plant", "Danh sách", "Chọn mã cửa hàng bạn được quản lý."),
            ("6 cột quầy", "Số nguyên 1-3", "Để trống = chưa đánh giá."),
            (EmployeeExcelColumns.AssessedHeader, "Ngày dd/MM/yyyy", "Có thể để trống."),
        };
        for (var i = 0; i < rows.Length; i++)
        {
            lists.Cell(i + 2, help).Value = rows[i].Item1;
            lists.Cell(i + 2, help + 1).Value = rows[i].Item2;
            lists.Cell(i + 2, help + 2).Value = rows[i].Item3;
        }
        lists.Column(help).Width = 22;
        lists.Column(help + 1).Width = 18;
        lists.Column(help + 2).Width = 62;

        var name = ws.Range(2, 1, lastRow, 1).CreateDataValidation();
        name.TextLength.EqualOrLessThan(200);
        Reject(name, "Employee Name", "Tối đa 200 ký tự.");
        var id = ws.Range(2, 2, lastRow, 2).CreateDataValidation();
        id.WholeNumber.EqualOrGreaterThan(1);
        Reject(id, "Employee ID", "Nhập số nguyên lớn hơn 0.");
        var level = ws.Range(2, firstStation, lastRow, lastStation).CreateDataValidation();
        level.WholeNumber.Between(1, 3);
        Reject(level, "Mức kỹ năng", "Nhập 1, 2 hoặc 3 (để trống = chưa đánh giá).");
        var date = ws.Range(2, assessedCol, lastRow, assessedCol).CreateDataValidation();
        date.Date.Between(new DateTime(2000, 1, 1), new DateTime(2100, 12, 31));
        Reject(date, EmployeeExcelColumns.AssessedHeader, "Nhập ngày dạng dd/MM/yyyy.");

        ws.Range(2, 1, lastRow, 1).Style.NumberFormat.Format = "@";
        ws.Range(2, 2, lastRow, 2).Style.NumberFormat.Format = "0";
        ws.Range(2, 7, lastRow, 7).Style.NumberFormat.Format = "0";
        ws.Range(2, assessedCol, lastRow, assessedCol).Style.DateFormat.Format = "dd/MM/yyyy";
    }

    private static void Reject(IXLDataValidation rule, string title, string message)
    {
        rule.IgnoreBlanks = true;
        rule.ShowErrorMessage = true;
        rule.ErrorStyle = XLErrorStyle.Stop;
        rule.ErrorTitle = title;
        rule.ErrorMessage = message;
    }

    public async Task<EmployeeImportResultDto> ImportAsync(
        Stream content,
        IReadOnlyCollection<string>? accessiblePlantCodes,
        string updatedBy,
        CancellationToken cancellationToken)
    {
        var result = new EmployeeImportResultDto();
        var storeCodes = await _db.Stores.AsNoTracking().Select(s => s.Code).ToListAsync(cancellationToken);
        var storeCodeSet = storeCodes.ToHashSet(StringComparer.OrdinalIgnoreCase);

        using var wb = new XLWorkbook(content);
        var ws = wb.Worksheets.FirstOrDefault(w =>
                string.Equals(w.Name, EmployeeExcelColumns.SheetName, StringComparison.OrdinalIgnoreCase))
            ?? wb.Worksheets.FirstOrDefault(w =>
                string.Equals(w.Name, EmployeeExcelColumns.OldSheetName, StringComparison.OrdinalIgnoreCase))
            ?? wb.Worksheets.First();

        var headerMap = ReadHeaderMap(ws);
        if (headerMap.Count == 0)
        {
            result.Failed = 1;
            result.Errors.Add(new EmployeeImportRowErrorDto { Row = 1, Message = "Không tìm thấy dòng tiêu đề." });
            return result;
        }

        var required = new[]
        {
            "employee name", "employee id", "position", "employment type", "labor group", "status", "plant"
        };
        foreach (var key in required)
        {
            if (!headerMap.ContainsKey(key))
            {
                result.Failed = 1;
                result.Errors.Add(new EmployeeImportRowErrorDto
                {
                    Row = 1,
                    Message = $"Thiếu cột bắt buộc: {key}."
                });
                return result;
            }
        }

        // skill columns: all 6 stations (+ optional "Ngày được đánh giá") or none (old employee template)
        var stationCols = ProficiencyStations.All
            .Select(s => headerMap.TryGetValue(NormalizeHeader(s.Label), out var c) ? c : 0).ToArray();
        var hasSkills = stationCols.All(c => c > 0);
        if (!hasSkills && stationCols.Any(c => c > 0))
        {
            var missing = ProficiencyStations.All.Where((_, i) => stationCols[i] == 0).Select(s => s.Label);
            result.Failed = 1;
            result.Errors.Add(new EmployeeImportRowErrorDto
            {
                Row = 1,
                Message = $"Thiếu cột kỹ năng: {string.Join(", ", missing)} (cần đủ 6 quầy hoặc bỏ hết)."
            });
            return result;
        }
        var assessedCol = headerMap.TryGetValue(NormalizeHeader(EmployeeExcelColumns.AssessedHeader), out var ac) ? ac
            : headerMap.TryGetValue(NormalizeHeader("Ngày đánh giá"), out ac) ? ac : 0;

        var lastRow = ws.LastRowUsed()?.RowNumber() ?? 1;
        var seenEmployeeIds = new HashSet<long>();
        var existingByNumber = await _db.Employees.ToDictionaryAsync(e => e.EmployeeNumber, cancellationToken);
        var skillRows = new List<(Employee Entity, int?[] Levels, DateOnly? Assessed)>();

        for (var row = 2; row <= lastRow; row++)
        {
            var name = GetCellString(ws, row, headerMap["employee name"]);
            if (string.IsNullOrWhiteSpace(name))
                continue;

            try
            {
                if (!TryGetEmployeeId(ws, row, headerMap["employee id"], out var employeeNumber))
                    throw new ArgumentException("Employee ID không hợp lệ.");

                if (!seenEmployeeIds.Add(employeeNumber))
                    throw new ArgumentException($"Employee ID {employeeNumber} trùng trong file.");

                if (!TryResolvePlantCode(ws, row, headerMap["plant"], storeCodeSet, out var plantCode))
                    throw new ArgumentException("Plant không hợp lệ hoặc cửa hàng không tồn tại.");

                if (accessiblePlantCodes is not null && !accessiblePlantCodes.Contains(plantCode, StringComparer.OrdinalIgnoreCase))
                    throw new ArgumentException($"Không có quyền trên Plant {plantCode}.");

                var request = new UpsertEmployeeRequest
                {
                    FullName = name.Trim(),
                    EmployeeNumber = employeeNumber,
                    PlantCode = plantCode,
                    Position = Canonical(GetCellString(ws, row, headerMap["position"]), EmployeeCatalog.Positions),
                    EmploymentType = Canonical(GetCellString(ws, row, headerMap["employment type"]), EmployeeCatalog.EmploymentTypes),
                    LaborGroup = Canonical(GetCellString(ws, row, headerMap["labor group"]), EmployeeCatalog.LaborGroups),
                    Status = NormalizeStatus(GetCellString(ws, row, headerMap["status"]))
                };

                await _validator.ValidateAndThrowAsync(request, cancellationToken);

                int?[] levels = [];
                DateOnly? assessed = null;
                if (hasSkills)
                {
                    levels = stationCols.Select((c, i) => ParseLevel(ws.Cell(row, c), ProficiencyStations.All[i].Label)).ToArray();
                    if (assessedCol > 0) assessed = ParseDate(ws.Cell(row, assessedCol));
                }

                if (existingByNumber.TryGetValue(employeeNumber, out var entity))
                {
                    entity.FullName = request.FullName;
                    entity.PlantCode = request.PlantCode;
                    entity.Position = request.Position;
                    entity.EmploymentType = request.EmploymentType;
                    entity.LaborGroup = request.LaborGroup;
                    entity.Status = request.Status;
                    entity.UpdatedAt = DateTimeOffset.UtcNow;
                    result.Updated++;
                }
                else
                {
                    var now = DateTimeOffset.UtcNow;
                    var created = new Employee
                    {
                        FullName = request.FullName,
                        EmployeeNumber = request.EmployeeNumber,
                        PlantCode = request.PlantCode,
                        Position = request.Position,
                        EmploymentType = request.EmploymentType,
                        LaborGroup = request.LaborGroup,
                        Status = request.Status,
                        CreatedAt = now,
                        UpdatedAt = now
                    };
                    _db.Employees.Add(created);
                    existingByNumber[employeeNumber] = created;
                    entity = created;
                    result.Created++;
                }
                if (hasSkills) skillRows.Add((entity, levels, assessed));
            }
            catch (Exception ex)
            {
                result.Failed++;
                result.Errors.Add(new EmployeeImportRowErrorDto
                {
                    Row = row,
                    Message = ex is ValidationException ve
                        ? string.Join("; ", ve.Errors.Select(e => e.ErrorMessage))
                        : ex.Message
                });
            }
        }

        if (result.Created == 0 && result.Updated == 0)
            return result;

        // employees, then their skill levels (only the ones that changed), in one transaction
        await using var tx = await _db.Database.BeginTransactionAsync(cancellationToken);
        await _db.SaveChangesAsync(cancellationToken);
        var conn = (SqlConnection)_db.Database.GetDbConnection();
        var sqlTx = (SqlTransaction)tx.GetDbTransaction();
        if (skillRows.Count > 0)
        {
            var current = await ProficiencyService.LoadLevelsAsync(
                conn, sqlTx, skillRows.Select(x => x.Entity.Id).ToList(), cancellationToken);
            foreach (var (entity, levels, assessed) in skillRows)
            {
                if (current.TryGetValue(entity.Id, out var old) ? old.SameAs(levels, assessed) : levels.All(l => l is null))
                    continue;
                await ProficiencyService.WriteLevelsAsync(conn, sqlTx, entity.Id, levels, assessed, updatedBy, cancellationToken);
                result.SkillsUpdated++;
            }
        }
        await ProficiencyService.BumpMetaAsync(conn, sqlTx, updatedBy,
            $"employees import +{result.Created} ~{result.Updated} skills {result.SkillsUpdated}", cancellationToken);
        await tx.CommitAsync(cancellationToken);
        return result;
    }

    /// <summary>Skill level cell: blank = chưa đánh giá, else 1, 2 or 3.</summary>
    private static int? ParseLevel(IXLCell cell, string station)
    {
        if (cell.IsEmpty()) return null;
        var s = cell.DataType == XLDataType.Number
            ? cell.GetDouble().ToString(CultureInfo.InvariantCulture)
            : cell.GetFormattedString().Trim();
        if (s.Length == 0) return null;
        if (double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var v)
            && v is >= 1 and <= 3 && Math.Abs(v - Math.Round(v)) < 1e-9)
            return (int)Math.Round(v);
        throw new ArgumentException($"{station} = \"{s}\" (mức kỹ năng phải là 1, 2 hoặc 3; để trống = chưa đánh giá).");
    }

    private static DateOnly? ParseDate(IXLCell cell)
    {
        if (cell.IsEmpty()) return null;
        if (cell.DataType == XLDataType.DateTime) return DateOnly.FromDateTime(cell.GetDateTime());
        if (cell.DataType == XLDataType.Number) return DateOnly.FromDateTime(DateTime.FromOADate(cell.GetDouble()));
        var s = cell.GetFormattedString().Trim();
        if (s.Length == 0) return null;
        string[] formats = ["dd/MM/yyyy", "d/M/yyyy", "yyyy-MM-dd", "dd.MM.yyyy"];
        if (DateOnly.TryParseExact(s, formats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)) return d;
        throw new ArgumentException($"Ngày được đánh giá = \"{s}\" (dạng dd/MM/yyyy).");
    }

    private async Task<List<Employee>> QueryForExportAsync(
        string? plantCode,
        IReadOnlyCollection<string>? accessiblePlantCodes,
        CancellationToken cancellationToken)
    {
        var q = _db.Employees.AsNoTracking().AsQueryable();

        if (accessiblePlantCodes is not null)
        {
            if (accessiblePlantCodes.Count == 0) return [];
            q = q.Where(e => accessiblePlantCodes.Contains(e.PlantCode));
        }

        if (!string.IsNullOrWhiteSpace(plantCode))
            q = q.Where(e => e.PlantCode == plantCode.Trim());

        return await q
            .OrderBy(e => e.PlantCode)
            .ThenBy(EmployeeAdminService.RoleRank)
            .ThenBy(e => e.FullName)
            .ToListAsync(cancellationToken);
    }

    private static Dictionary<string, int> ReadHeaderMap(IXLWorksheet ws)
    {
        var map = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var lastCol = ws.LastColumnUsed()?.ColumnNumber() ?? 0;
        for (var col = 1; col <= lastCol; col++)
        {
            var raw = ws.Cell(1, col).GetString().Trim();
            if (string.IsNullOrEmpty(raw)) continue;
            var key = NormalizeHeader(raw);
            map[key] = col;
        }

        return map;
    }

    private static string NormalizeHeader(string raw) =>
        string.Join(' ', raw.Normalize(NormalizationForm.FormC).Trim().ToLowerInvariant()
            .Split(' ', StringSplitOptions.RemoveEmptyEntries));

    private static string GetCellString(IXLWorksheet ws, int row, int col)
    {
        var cell = ws.Cell(row, col);
        if (cell.DataType == XLDataType.DateTime)
            return cell.GetDateTime().ToString("yyyy-MM-dd");
        return cell.GetString().Trim();
    }

    private static bool TryGetEmployeeId(IXLWorksheet ws, int row, int col, out long employeeNumber)
    {
        employeeNumber = 0;
        var cell = ws.Cell(row, col);
        if (cell.DataType == XLDataType.Number)
        {
            var n = cell.GetDouble();
            if (n <= 0 || n != Math.Floor(n)) return false;
            employeeNumber = (long)n;
            return true;
        }

        var s = cell.GetString().Trim();
        return long.TryParse(s, out employeeNumber) && employeeNumber > 0;
    }

    private static bool TryResolvePlantCode(
        IXLWorksheet ws,
        int row,
        int col,
        HashSet<string> storeCodes,
        out string plantCode)
    {
        plantCode = string.Empty;
        var cell = ws.Cell(row, col);

        if (cell.DataType == XLDataType.Number)
        {
            var n = cell.GetDouble();
            if (n <= 0 || n != Math.Floor(n)) return false;
            return TryMatchStoreCode((long)n, storeCodes, out plantCode);
        }

        var s = cell.GetString().Trim();
        if (string.IsNullOrEmpty(s)) return false;

        if (storeCodes.Contains(s))
        {
            plantCode = storeCodes.First(c => string.Equals(c, s, StringComparison.OrdinalIgnoreCase));
            return true;
        }

        if (long.TryParse(s, out var parsed))
            return TryMatchStoreCode(parsed, storeCodes, out plantCode);

        return false;
    }

    private static bool TryMatchStoreCode(long plant, HashSet<string> storeCodes, out string plantCode)
    {
        plantCode = string.Empty;
        var asString = plant.ToString();
        if (storeCodes.Contains(asString))
        {
            plantCode = storeCodes.First(c => string.Equals(c, asString, StringComparison.OrdinalIgnoreCase));
            return true;
        }

        foreach (var code in storeCodes)
        {
            if (long.TryParse(code, out var n) && n == plant)
            {
                plantCode = code;
                return true;
            }
        }

        return false;
    }

    private static bool TryParsePlantCodeAsInt(string plantCode, out int value)
    {
        value = 0;
        if (int.TryParse(plantCode, out value)) return true;
        return false;
    }

    private static string NormalizeStatus(string raw)
    {
        var s = raw.Trim();
        return string.IsNullOrEmpty(s) ? "Active" : Canonical(s, EmployeeCatalog.Statuses);
    }

    /// <summary>The catalog spelling of a typed value ("store manager" -> "Store Manager"); unknown values go to the validator.</summary>
    private static string Canonical(string raw, string[] allowed)
    {
        var s = raw.Trim();
        return allowed.FirstOrDefault(x => string.Equals(x, s, StringComparison.OrdinalIgnoreCase)) ?? s;
    }
}