using ClosedXML.Excel;
using Microsoft.EntityFrameworkCore;
using WorkforcePlanning.Application.Common;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Domain.Constants;
using WorkforcePlanning.Domain.Entities;
using WorkforcePlanning.Infrastructure.Persistence;

namespace WorkforcePlanning.Infrastructure.Services;

internal static class EmployeeAvailabilityExcelColumns
{
    public const string SheetName = "Availability";

    public static readonly string[] Headers =
    [
        "Employee Name",
        "Employee ID",
        "Plant",
        "Ngày",
        "Bận từ",
        "Bận đến"
    ];

    public const string ListSheetName = "Danh mục";
    /// <summary>Empty rows below the exported data that still carry the dropdowns.</summary>
    public const int BlankRows = 500;
    public static readonly string[] Weekdays = ["Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật"];
    /// <summary>Busy times offered: every 30 minutes, 23:59 for "to the end of the day", AL = paid leave (both columns).</summary>
    public static readonly string[] Times =
        [.. Enumerable.Range(0, 48).Select(i => $"{i / 2:00}:{i % 2 * 30:00}"), "23:59", "AL"];

    public static string WeekdayName(DateOnly d) => Weekdays[((int)d.DayOfWeek + 6) % 7];
}

internal sealed class EmployeeAvailabilityExcelService
{
    private readonly WorkforcePlanningDbContext _db;

    public EmployeeAvailabilityExcelService(WorkforcePlanningDbContext db) => _db = db;

    public async Task<byte[]> ExportAsync(
        string plantCode,
        DateOnly weekStartMonday,
        IReadOnlyCollection<string>? accessiblePlantCodes,
        CancellationToken cancellationToken)
    {
        if (accessiblePlantCodes is { Count: 0 })
            return BuildWorkbook([], plantCode.Trim(), []);

        var q = _db.EmployeeAvailabilitySlots.AsNoTracking()
            .Include(s => s.Employee)
            .Where(s => s.PlantCode == plantCode.Trim() && s.WeekStartMonday == weekStartMonday);

        if (accessiblePlantCodes is not null)
            q = q.Where(s => accessiblePlantCodes.Contains(s.PlantCode));

        var rows = await q
            .OrderBy(s => s.EmployeeNumber)
            .ThenBy(s => s.WorkDate)
            .ThenBy(s => s.BusyFrom)
            .ToListAsync(cancellationToken);

        var plant = plantCode.Trim();
        var people = new List<(long Number, string Name)>();
        if (accessiblePlantCodes is null || accessiblePlantCodes.Contains(plant, StringComparer.OrdinalIgnoreCase))
        {
            // the store's active employees + the ones borrowed during the week (their busy time counts for this store)
            var weekEnd = WeekCalendar.WeekEndSunday(weekStartMonday);
            var borrowed = _db.EmployeeSecondments.AsNoTracking()
                .Where(x => x.ReceivingStoreCode == plant && x.Status == SecondmentStatuses.Active
                            && x.StartDate <= weekEnd && x.EndDate >= weekStartMonday)
                .Select(x => x.EmployeeId);
            var found = await _db.Employees.AsNoTracking()
                .Where(e => (e.PlantCode == plant && e.Status == "Active") || borrowed.Contains(e.Id))
                .OrderBy(e => e.FullName)
                .Select(e => new { e.EmployeeNumber, e.FullName })
                .ToListAsync(cancellationToken);
            people = found.Select(e => (e.EmployeeNumber, e.FullName)).ToList();
        }

        return BuildWorkbook(rows, plant, people);
    }

    public async Task<EmployeeAvailabilityImportResultDto> ImportAsync(
        Stream content,
        DateOnly weekStartMonday,
        IReadOnlyCollection<string>? accessiblePlantCodes,
        CancellationToken cancellationToken)
    {
        var weekEnd = WeekCalendar.WeekEndSunday(weekStartMonday);
        var result = new EmployeeAvailabilityImportResultDto
        {
            WeekStartMonday = weekStartMonday.ToString("yyyy-MM-dd"),
            WeekEndSunday = weekEnd.ToString("yyyy-MM-dd")
        };

        var storeCodes = await _db.Stores.AsNoTracking().Select(s => s.Code).ToListAsync(cancellationToken);
        var storeCodeSet = storeCodes.ToHashSet(StringComparer.OrdinalIgnoreCase);
        var employees = await _db.Employees.AsNoTracking().ToListAsync(cancellationToken);
        var employeeByNumber = employees.ToDictionary(e => e.EmployeeNumber);

        using var wb = new XLWorkbook(content);
        var ws = wb.Worksheets.FirstOrDefault(w =>
            string.Equals(w.Name, EmployeeAvailabilityExcelColumns.SheetName, StringComparison.OrdinalIgnoreCase))
            ?? wb.Worksheets.First();

        var headerMap = ReadHeaderMap(ws);
        if (headerMap.Count == 0)
        {
            result.Failed = 1;
            result.Errors.Add(new EmployeeImportRowErrorDto { Row = 1, Message = "Không tìm thấy dòng tiêu đề." });
            return result;
        }

        if (!headerMap.ContainsKey("employee name") || !headerMap.ContainsKey("employee id") || !headerMap.ContainsKey("plant"))
        {
            result.Failed = 1;
            result.Errors.Add(new EmployeeImportRowErrorDto { Row = 1, Message = "Thiếu cột bắt buộc (Employee Name, Employee ID, Plant)." });
            return result;
        }

        var dayCol = ResolveColumn(headerMap, "ngày", "ngay", "day", "weekday");
        var fromCol = ResolveColumn(headerMap, "bận từ", "ban tu", "busy from", "busy start", "from");
        var toCol = ResolveColumn(headerMap, "bận đến", "ban den", "busy to", "busy end", "to");
        if (dayCol == 0 || fromCol == 0 || toCol == 0)
        {
            result.Failed = 1;
            result.Errors.Add(new EmployeeImportRowErrorDto { Row = 1, Message = "Thiếu cột Ngày / Bận từ / Bận đến." });
            return result;
        }

        var lastRow = ws.LastRowUsed()?.RowNumber() ?? 1;
        var parsedSlots = new List<(int Row, EmployeeAvailabilitySlot Slot)>();
        var plantsInFile = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        for (var row = 2; row <= lastRow; row++)
        {
            var name = GetCellString(ws, row, headerMap["employee name"]);
            if (string.IsNullOrWhiteSpace(name))
                continue;

            try
            {
                if (!TryGetEmployeeId(ws, row, headerMap["employee id"], out var employeeNumber))
                    throw new ArgumentException("Employee ID không hợp lệ.");

                if (!TryResolvePlantCode(ws, row, headerMap["plant"], storeCodeSet, out var plantCode))
                    throw new ArgumentException("Plant không hợp lệ hoặc cửa hàng không tồn tại.");

                if (accessiblePlantCodes is not null && !accessiblePlantCodes.Contains(plantCode, StringComparer.OrdinalIgnoreCase))
                    throw new ArgumentException($"Không có quyền trên Plant {plantCode}.");

                if (!employeeByNumber.TryGetValue(employeeNumber, out var emp))
                    throw new ArgumentException($"Employee ID {employeeNumber} không có trong master.");

                var rawFrom = GetCellString(ws, row, fromCol);
                var rawTo = GetCellString(ws, row, toCol);
                // Bận từ / Bận đến both blank = available all day (same as the Python loader): no slot, no error,
                // but the plant still counts as "in the file" so its old slots for the week are replaced.
                if (string.IsNullOrWhiteSpace(rawFrom) && string.IsNullOrWhiteSpace(rawTo))
                {
                    plantsInFile.Add(plantCode);
                    continue;
                }

                var rawDay = GetCellString(ws, row, dayCol);
                if (!WeekdayParser.TryParseToWorkDate(rawDay, weekStartMonday, out var workDate))
                    throw new ArgumentException($"Ngày không hợp lệ: {rawDay}.");

                if (!await EmployeeAvailabilityPlantEligibility.IsEmployeeEligibleAsync(
                        _db, emp, plantCode, workDate, cancellationToken))
                    throw new ArgumentException(
                        $"Nhân viên {employeeNumber} không thuộc Plant {plantCode} và không mượn vào cửa hàng trong ngày {rawDay}.");

                if (string.IsNullOrWhiteSpace(rawFrom))
                    throw new ArgumentException("Thiếu Bận từ (để trống cả Bận từ và Bận đến = rảnh cả ngày).");
                if (string.IsNullOrWhiteSpace(rawTo))
                    throw new ArgumentException("Thiếu Bận đến (để trống cả Bận từ và Bận đến = rảnh cả ngày).");
                var isAl = BusyTimeParser.IsPaidLeaveToken(rawFrom) && BusyTimeParser.IsPaidLeaveToken(rawTo);

                TimeOnly? busyFrom = null;
                TimeOnly? busyTo = null;
                if (isAl)
                {
                    if (!string.IsNullOrWhiteSpace(rawFrom) || !string.IsNullOrWhiteSpace(rawTo))
                    {
                        if (!BusyTimeParser.IsPaidLeaveToken(rawFrom) || !BusyTimeParser.IsPaidLeaveToken(rawTo))
                            throw new ArgumentException("Nghỉ phép phải ghi AL ở cả Bận từ và Bận đến.");
                    }
                }
                else
                {
                    if (!BusyTimeParser.TryParse(rawFrom, out busyFrom) || busyFrom is null)
                        throw new ArgumentException("Bận từ không hợp lệ.");
                    if (!BusyTimeParser.TryParse(rawTo, out busyTo) || busyTo is null)
                        throw new ArgumentException("Bận đến không hợp lệ.");
                    if (busyTo <= busyFrom)
                        throw new ArgumentException("Bận đến phải sau Bận từ.");
                }

                var now = DateTimeOffset.UtcNow;
                var slot = new EmployeeAvailabilitySlot
                {
                    PlantCode = plantCode,
                    EmployeeNumber = employeeNumber,
                    EmployeeId = emp.Id,
                    WeekStartMonday = weekStartMonday,
                    WorkDate = workDate,
                    BusyFrom = isAl ? null : busyFrom,
                    BusyTo = isAl ? null : busyTo,
                    IsPaidLeave = isAl,
                    CreatedAt = now,
                    UpdatedAt = now
                };
                foreach (var (otherRow, other) in parsedSlots.Where(p => p.Slot.EmployeeNumber == employeeNumber
                             && p.Slot.WorkDate == workDate && string.Equals(p.Slot.PlantCode, plantCode, StringComparison.OrdinalIgnoreCase)))
                {
                    if (BusySlotRules.Conflict(slot, other) is { } conflict)
                        throw new ArgumentException($"{conflict} (dòng {otherRow})");
                }
                parsedSlots.Add((row, slot));
                plantsInFile.Add(plantCode);
            }
            catch (Exception ex)
            {
                result.Failed++;
                result.Errors.Add(new EmployeeImportRowErrorDto { Row = row, Message = ex.Message });
            }
        }

        if (plantsInFile.Count == 0)
            return result;

        await using var tx = await _db.Database.BeginTransactionAsync(cancellationToken);
        foreach (var plant in plantsInFile)
        {
            await _db.EmployeeAvailabilitySlots
                .Where(s => s.PlantCode == plant && s.WeekStartMonday == weekStartMonday)
                .ExecuteDeleteAsync(cancellationToken);
        }

        foreach (var (_, slot) in parsedSlots)
            _db.EmployeeAvailabilitySlots.Add(slot);

        await _db.SaveChangesAsync(cancellationToken);
        await tx.CommitAsync(cancellationToken);
        result.Created = parsedSlots.Count;
        return result;
    }

    private static byte[] BuildWorkbook(IReadOnlyList<EmployeeAvailabilitySlot> rows, string plantCode,
        IReadOnlyList<(long Number, string Name)> people)
    {
        using var wb = new XLWorkbook();
        var ws = wb.Worksheets.Add(EmployeeAvailabilityExcelColumns.SheetName);

        for (var c = 0; c < EmployeeAvailabilityExcelColumns.Headers.Length; c++)
            ws.Cell(1, c + 1).Value = EmployeeAvailabilityExcelColumns.Headers[c];

        ws.Row(1).Style.Font.Bold = true;
        ws.SheetView.FreezeRows(1);

        var r = 2;
        foreach (var slot in rows)
        {
            var name = slot.Employee?.FullName ?? "";
            ws.Cell(r, 1).Value = name;
            ws.Cell(r, 2).Value = slot.EmployeeNumber;
            SetPlant(ws.Cell(r, 3), slot.PlantCode);
            ws.Cell(r, 4).Value = EmployeeAvailabilityExcelColumns.WeekdayName(slot.WorkDate);
            ws.Cell(r, 5).Value = BusyTimeParser.FormatForExcel(slot.BusyFrom, slot.IsPaidLeave);
            ws.Cell(r, 6).Value = BusyTimeParser.FormatForExcel(slot.BusyTo, slot.IsPaidLeave);
            r++;
        }

        AddInputRules(wb, ws, r - 1 + EmployeeAvailabilityExcelColumns.BlankRows, plantCode, people);
        ws.Columns().AdjustToContents();
        ws.Column(1).Width = Math.Max(ws.Column(1).Width, 28);
        foreach (var c in new[] { 2, 4, 5, 6 }) ws.Column(c).Width = Math.Max(ws.Column(c).Width, 14);
        ws.Column(2).Style.NumberFormat.Format = "0";

        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        return ms.ToArray();
    }

    private static void SetPlant(IXLCell cell, string plantCode)
    {
        if (int.TryParse(plantCode, out var n)) cell.Value = n;
        else cell.Value = plantCode;
    }

    /// <summary>Dropdowns (only listed values): the store's employees, the plant, the weekday and the busy times.</summary>
    private static void AddInputRules(XLWorkbook wb, IXLWorksheet ws, int lastRow, string plantCode,
        IReadOnlyList<(long Number, string Name)> people)
    {
        var lists = wb.Worksheets.Add(EmployeeAvailabilityExcelColumns.ListSheetName);
        var headers = new[] { "Employee Name", "Employee ID", "Plant", "Ngày", "Bận từ / Bận đến" };
        for (var i = 0; i < headers.Length; i++) lists.Cell(1, i + 1).Value = headers[i];
        for (var i = 0; i < people.Count; i++)
        {
            lists.Cell(i + 2, 1).Value = people[i].Name;
            lists.Cell(i + 2, 2).Value = people[i].Number;
        }
        SetPlant(lists.Cell(2, 3), plantCode);
        var days = EmployeeAvailabilityExcelColumns.Weekdays;
        var times = EmployeeAvailabilityExcelColumns.Times;
        for (var i = 0; i < days.Length; i++) lists.Cell(i + 2, 4).Value = days[i];
        for (var i = 0; i < times.Length; i++) lists.Cell(i + 2, 5).Value = times[i];
        lists.Row(1).Style.Font.Bold = true;
        lists.Column(1).Width = 28;
        lists.Columns(2, 5).Width = 18;
        lists.Column(2).Style.NumberFormat.Format = "0";

        void Dropdown(int column, int listColumn, int count, string title)
        {
            if (count == 0) return;
            var rule = ws.Range(2, column, lastRow, column).CreateDataValidation();
            rule.List(lists.Range(2, listColumn, count + 1, listColumn), true);
            rule.IgnoreBlanks = true;
            rule.ShowErrorMessage = true;
            rule.ErrorStyle = XLErrorStyle.Stop;
            rule.ErrorTitle = title;
            rule.ErrorMessage = $"Chọn giá trị có trong danh sách (sheet \"{EmployeeAvailabilityExcelColumns.ListSheetName}\").";
        }

        ws.Range(2, 5, lastRow, 6).Style.NumberFormat.Format = "@";
        Dropdown(1, 1, people.Count, "Employee Name");
        Dropdown(2, 2, people.Count, "Employee ID");
        Dropdown(3, 3, 1, "Plant");
        Dropdown(4, 4, days.Length, "Ngày");
        Dropdown(5, 5, times.Length, "Bận từ");
        Dropdown(6, 5, times.Length, "Bận đến");
    }

    private static Dictionary<string, int> ReadHeaderMap(IXLWorksheet ws)
    {
        var map = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var lastCol = ws.LastColumnUsed()?.ColumnNumber() ?? 0;
        for (var col = 1; col <= lastCol; col++)
        {
            var raw = ws.Cell(1, col).GetString().Trim();
            if (string.IsNullOrEmpty(raw)) continue;
            map[NormalizeHeader(raw)] = col;
        }

        return map;
    }

    private static string NormalizeHeader(string raw) => raw.Trim().ToLowerInvariant();

    private static int ResolveColumn(Dictionary<string, int> headerMap, params string[] keys)
    {
        foreach (var key in keys)
        {
            if (headerMap.TryGetValue(key, out var col))
                return col;
        }

        return 0;
    }

    private static string GetCellString(IXLWorksheet ws, int row, int col)
    {
        var cell = ws.Cell(row, col);
        if (cell.DataType == XLDataType.DateTime)
            return cell.GetDateTime().ToString("yyyy-MM-dd");
        if (cell.DataType == XLDataType.TimeSpan)
            return TimeOnly.FromTimeSpan(cell.GetTimeSpan()).ToString("HH:mm");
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
        out string plantCode) =>
        EmployeeExcelPlantHelper.TryResolvePlantCode(ws, row, col, storeCodes, out plantCode);
}

internal static class EmployeeExcelPlantHelper
{
    public static bool TryResolvePlantCode(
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
}