using System.Globalization;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;

namespace WorkforcePlanning.Infrastructure.Services;

/// <summary>
/// Off-floor activities (sched.employee_activity, migration 0032) [spec 002]: training / business trip / meeting.
/// The employee is paid at the store but is not on the floor, so the engine neither schedules nor counts them that day
/// (whole day) or in the window. One row per employee x day. Saving changes the inputs of the store-week, so an existing
/// schedule becomes "Lịch cũ" until "Cập nhật lịch" (sched.vw_schedule_stale, migration 0033).
/// </summary>
public class EmployeeActivityService : IEmployeeActivityService
{
    public static readonly string[] Types = ["TRAINING", "BUSINESS_TRIP", "MEETING"];
    private readonly string _connectionString;

    public EmployeeActivityService(IConfiguration configuration)
    {
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required.");
    }

    private SqlConnection Connect() => new(_connectionString);

    /// <summary>Vietnam time, as the schedule's CreatedAt (the stale check compares the two).</summary>
    private static DateTime VnNow()
    {
        TimeZoneInfo tz;
        try { tz = TimeZoneInfo.FindSystemTimeZoneById("SE Asia Standard Time"); }
        catch (TimeZoneNotFoundException) { tz = TimeZoneInfo.FindSystemTimeZoneById("Asia/Ho_Chi_Minh"); }
        var t = TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, tz);
        return new DateTime(t.Year, t.Month, t.Day, t.Hour, t.Minute, t.Second);
    }

    private const string Select =
        "SELECT a.Id, a.StoreCode, a.EmployeeId AS EmployeeNumber, ISNULL(e.FullName, a.EmployeeId) AS EmployeeName, e.EmploymentType, "
        + "CONVERT(char(10), a.WorkDate, 23) AS WorkDate, CONVERT(char(5), a.StartTime, 108) AS StartTime, CONVERT(char(5), a.EndTime, 108) AS EndTime, "
        + "a.ActivityType, CAST(a.PaidHours AS float) AS PaidHours, a.Note, a.CreatedBy, a.UpdatedBy "
        + "FROM sched.employee_activity a "
        + "LEFT JOIN dbo.dim_employee e ON CAST(e.EmployeeNumber AS NVARCHAR(20)) = a.EmployeeId AND e.PlantCode = a.StoreCode ";

    public async Task<IReadOnlyList<EmployeeActivityDto>> ListAsync(
        string storeCode, DateOnly from, DateOnly to, CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var rows = await conn.QueryAsync<EmployeeActivityDto>(new CommandDefinition(
            Select + "WHERE a.StoreCode = @s AND a.WorkDate >= @f AND a.WorkDate <= @t ORDER BY a.WorkDate, e.FullName",
            new { s = storeCode, f = from.ToDateTime(TimeOnly.MinValue), t = to.ToDateTime(TimeOnly.MinValue) },
            cancellationToken: cancellationToken));
        return rows.ToList();
    }

    public async Task<EmployeeActivityDto?> GetAsync(int id, CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        return await conn.QuerySingleOrDefaultAsync<EmployeeActivityDto>(new CommandDefinition(
            Select + "WHERE a.Id = @id", new { id }, cancellationToken: cancellationToken));
    }

    public async Task<IReadOnlyList<EmployeeActivityDto>> SaveAsync(
        SaveEmployeeActivityRequest request, int? id, string by, CancellationToken cancellationToken = default)
    {
        var type = (request.ActivityType ?? "").Trim().ToUpperInvariant();
        if (!Types.Contains(type)) throw new ArgumentException("Loại hoạt động không hợp lệ (TRAINING / BUSINESS_TRIP / MEETING).");
        var store = request.StoreCode?.Trim() ?? "";
        var emp = request.EmployeeNumber?.Trim() ?? "";
        if (store.Length == 0 || emp.Length == 0) throw new ArgumentException("Thiếu store hoặc nhân viên.");
        var dates = request.WorkDates
            .Select(d => DateOnly.TryParseExact(d, "yyyy-MM-dd", out var v) ? v : throw new ArgumentException($"Ngày không hợp lệ: {d}"))
            .Distinct().OrderBy(d => d).ToList();
        if (dates.Count == 0) throw new ArgumentException("Chọn ít nhất 1 ngày.");
        if (id is not null && dates.Count != 1) throw new ArgumentException("Sửa một hoạt động chỉ áp dụng cho 1 ngày.");
        if (dates.Count > 31) throw new ArgumentException("Tối đa 31 ngày một lần.");

        TimeOnly? start = null, end = null;
        var hasStart = !string.IsNullOrWhiteSpace(request.StartTime);
        var hasEnd = !string.IsNullOrWhiteSpace(request.EndTime);
        if (hasStart != hasEnd) throw new ArgumentException("Khung giờ cần cả Từ giờ và Đến giờ (hoặc để trống = cả ngày).");
        if (hasStart)
        {
            if (!TimeOnly.TryParseExact(request.StartTime!.Trim(), "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var s)
                || !TimeOnly.TryParseExact(request.EndTime!.Trim(), "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var e))
                throw new ArgumentException("Giờ phải có dạng HH:mm.");
            if (e <= s) throw new ArgumentException("Đến giờ phải sau Từ giờ.");
            if (s.Minute % 30 != 0 || e.Minute % 30 != 0) throw new ArgumentException("Giờ chỉ nhận bội số 30 phút (:00 / :30).");
            start = s;
            end = e;
        }
        var hours = request.PaidHours ?? (start is null ? 8.0 : (end!.Value - start.Value).TotalHours);
        if (hours <= 0 || hours > 24) throw new ArgumentException("Giờ tính công phải trong khoảng 0–24.");
        var note = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim();
        if (note is { Length: > 500 }) throw new ArgumentException("Ghi chú tối đa 500 ký tự.");

        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var exists = await conn.ExecuteScalarAsync<int>(new CommandDefinition(
            "SELECT COUNT(*) FROM dbo.dim_employee WHERE CAST(EmployeeNumber AS NVARCHAR(20)) = @e AND PlantCode = @s",
            new { e = emp, s = store }, cancellationToken: cancellationToken));
        if (exists == 0) throw new ArgumentException($"Nhân viên {emp} không thuộc store {store}.");

        // a day that is already leave / seconded cannot also be an activity
        foreach (var d in dates)
        {
            var day = d.ToDateTime(TimeOnly.MinValue);
            var leave = await conn.ExecuteScalarAsync<int>(new CommandDefinition(
                "SELECT COUNT(*) FROM dbo.employee_availability_slot WHERE PlantCode = @s AND CAST(EmployeeNumber AS NVARCHAR(20)) = @e "
                + "AND WorkDate = @d AND IsPaidLeave = 1", new { s = store, e = emp, d = day }, cancellationToken: cancellationToken));
            if (leave > 0) throw new ArgumentException($"{d:dd/MM}: nhân viên đã đăng ký nghỉ phép ngày này.");
            var away = await conn.ExecuteScalarAsync<int>(new CommandDefinition(
                "SELECT COUNT(*) FROM sched.vw_engine_secondment WHERE employee_id = @e AND home_store = @s AND @d BETWEEN start_date AND end_date",
                new { s = store, e = emp, d = day }, cancellationToken: cancellationToken));
            if (away > 0) throw new ArgumentException($"{d:dd/MM}: nhân viên đang đi hỗ trợ store khác ngày này.");
            var clash = await conn.ExecuteScalarAsync<int>(new CommandDefinition(
                "SELECT COUNT(*) FROM sched.employee_activity WHERE StoreCode = @s AND EmployeeId = @e AND WorkDate = @d AND (@id IS NULL OR Id <> @id)",
                new { s = store, e = emp, d = day, id }, cancellationToken: cancellationToken));
            if (clash > 0) throw new ArgumentException($"{d:dd/MM}: nhân viên đã có hoạt động ngày này (sửa hoặc xóa hoạt động đó).");
        }

        var ids = new List<int>();
        foreach (var d in dates)
        {
            var p = new
            {
                id, s = store, e = emp, d = d.ToDateTime(TimeOnly.MinValue), st = start?.ToTimeSpan(), en = end?.ToTimeSpan(),
                t = type, h = hours, n = note, by, now = VnNow()
            };
            if (id is null)
            {
                ids.Add(await conn.QuerySingleAsync<int>(new CommandDefinition(
                    "INSERT INTO sched.employee_activity (StoreCode, EmployeeId, WorkDate, StartTime, EndTime, ActivityType, PaidHours, Note, CreatedBy, CreatedAt) "
                    + "OUTPUT INSERTED.Id VALUES (@s, @e, @d, @st, @en, @t, @h, @n, @by, @now)", p, cancellationToken: cancellationToken)));
            }
            else
            {
                var n = await conn.ExecuteAsync(new CommandDefinition(
                    "UPDATE sched.employee_activity SET WorkDate = @d, StartTime = @st, EndTime = @en, ActivityType = @t, PaidHours = @h, Note = @n, "
                    + "UpdatedBy = @by, UpdatedAt = @now WHERE Id = @id AND StoreCode = @s", p, cancellationToken: cancellationToken));
                if (n == 0) throw new KeyNotFoundException("Không tìm thấy hoạt động.");
                ids.Add(id.Value);
            }
        }
        var rows = await conn.QueryAsync<EmployeeActivityDto>(new CommandDefinition(
            Select + "WHERE a.Id IN @ids ORDER BY a.WorkDate", new { ids }, cancellationToken: cancellationToken));
        return rows.ToList();
    }

    public async Task<bool> DeleteAsync(int id, CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        return await conn.ExecuteAsync(new CommandDefinition("DELETE FROM sched.employee_activity WHERE Id = @id", new { id },
            cancellationToken: cancellationToken)) > 0;
    }
}
