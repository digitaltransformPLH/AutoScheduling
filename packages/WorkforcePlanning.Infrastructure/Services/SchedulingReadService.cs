using System.Data;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;
using WorkforcePlanning.Application.Options;

namespace WorkforcePlanning.Infrastructure.Services;

public class SchedulingReadService : ISchedulingReadService
{
    private readonly string _connectionString;
    private readonly SchedulingOptions _options;

    public SchedulingReadService(IConfiguration configuration, IOptions<SchedulingOptions> options)
    {
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required.");
        _options = options.Value;
    }

    private SqlConnection Connect() => new(_connectionString);

    // schedule week + "lịch cũ" flag (a secondment of the store-week changed after the roster was made)
    private const string WeekSelect =
        "SELECT w.*, st.ChangedAt AS StaleChangedAt, "
        + "(SELECT COUNT(*) FROM sched.vw_schedule_roster r WHERE r.StoreCode = w.StoreCode AND r.WeekStart = w.WeekStart AND r.IsManual = 1) AS ManualEdits "
        + "FROM sched.vw_schedule_week w "
        + "LEFT JOIN sched.vw_schedule_stale st ON st.StoreCode = w.StoreCode AND st.WeekStart = w.WeekStart";

    private ScheduleWeekDto WithBand(ScheduleWeekDto w)
    {
        if (w.TcphTarget is { } t)
        {
            w.TcphMin = Math.Round(t * (1 - _options.TcphBandPct), 2);
            w.TcphMax = Math.Round(t * (1 + _options.TcphBandPct), 2);
        }
        return w;
    }

    public async Task<SchedulingMetaDto> GetMetaAsync(CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var row = await conn.QuerySingleOrDefaultAsync(
            new CommandDefinition(
                "SELECT DataVersion, BuiltAt FROM sched.vw_meta",
                cancellationToken: cancellationToken));
        return BuildMeta(row);
    }

    private SchedulingMetaDto BuildMeta(dynamic? row)
    {
        var dataVersion = row is null ? 0 : SchedulingValueFormatter.ToInt(row.DataVersion);
        var builtAt = row is null ? null : SchedulingValueFormatter.DateTimeToString(row.BuiltAt);
        return new SchedulingMetaDto
        {
            DataVersion = dataVersion,
            BuiltAt = builtAt,
            Source = "sched",
            BackTest = _options.BackTest,
            AvailabilityWeek = _options.DefaultAvailabilityWeek
        };
    }

    private async Task<SchedulingMetaDto> MetaFromConnAsync(SqlConnection conn, CancellationToken ct) =>
        BuildMeta(await conn.QuerySingleOrDefaultAsync(
            new CommandDefinition("SELECT DataVersion, BuiltAt FROM sched.vw_meta", cancellationToken: ct)));

    public async Task<IReadOnlyList<SchedulingStoreItemDto>> ListStoresAsync(
        bool readyOnly,
        IReadOnlySet<string> allowedStoreCodes,
        bool allStores,
        CancellationToken cancellationToken = default)
    {
        var sql = "SELECT * FROM sched.vw_store_list"
            + (readyOnly ? " WHERE ReadyToSchedule = 1" : "")
            + " ORDER BY ReadyToSchedule DESC, ScheduledWeeks DESC, StoreCode";
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var rows = (await conn.QueryAsync(new CommandDefinition(sql, cancellationToken: cancellationToken))).ToList();
        var list = new List<SchedulingStoreItemDto>();
        foreach (var r in rows)
        {
            var code = (string)r.StoreCode;
            if (!allStores && !allowedStoreCodes.Contains(code)) continue;
            list.Add(MapStoreItem(r));
        }
        return list;
    }

    public async Task<IReadOnlyList<ForecastWeekDto>> ListForecastWeeksAsync(CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var rows = await conn.QueryAsync(new CommandDefinition(
            "SELECT * FROM sched.vw_forecast_weeks ORDER BY WeekStart DESC",
            cancellationToken: cancellationToken));
        return rows.Select(MapForecastWeek).ToList();
    }

    public async Task<IReadOnlyList<ScheduleWeekDto>> ListSchedulesAsync(
        string? storeCode,
        IReadOnlySet<string> allowedStoreCodes,
        bool allStores,
        CancellationToken cancellationToken = default)
    {
        var sql = WeekSelect
            + (string.IsNullOrWhiteSpace(storeCode) ? "" : " WHERE w.StoreCode = @s")
            + " ORDER BY w.WeekStart DESC, w.StoreCode";
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var rows = await conn.QueryAsync(new CommandDefinition(sql, new { s = storeCode }, cancellationToken: cancellationToken));
        var list = new List<ScheduleWeekDto>();
        foreach (var r in rows)
        {
            var code = (string)r.StoreCode;
            if (!allStores && !allowedStoreCodes.Contains(code)) continue;
            list.Add(WithBand(MapScheduleWeek(r)));
        }
        return list;
    }

    public async Task<ScheduleWeekDto?> GetScheduleWeekAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var row = await conn.QuerySingleOrDefaultAsync(new CommandDefinition(
            WeekSelect + " WHERE w.StoreCode = @s AND w.WeekStart = @w",
            new { s = storeCode, w = weekStart.ToDateTime(TimeOnly.MinValue) },
            cancellationToken: cancellationToken));
        return row is null ? null : WithBand(MapScheduleWeek(row));
    }

    public async Task<OverviewDto> GetOverviewAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default)
    {
        var week = await GetScheduleWeekAsync(storeCode, weekStart, cancellationToken)
            ?? throw new KeyNotFoundException($"chưa có lịch cho store {storeCode} tuần {weekStart:yyyy-MM-dd}");

        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var p = new { s = storeCode, w = weekStart.ToDateTime(TimeOnly.MinValue) };

        var days = (await conn.QueryAsync(new CommandDefinition(
            "SELECT * FROM sched.vw_schedule_daily WHERE StoreCode = @s AND WeekStart = @w ORDER BY WorkDate",
            p, cancellationToken: cancellationToken))).Select(MapDaySummary).ToList();

        var hourly = (await conn.QueryAsync(new CommandDefinition(
            "SELECT * FROM sched.vw_schedule_hourly WHERE StoreCode = @s AND WeekStart = @w ORDER BY WorkDate, Slot",
            p, cancellationToken: cancellationToken))).Select(MapHourCoverage).ToList();

        var roster = (await conn.QueryAsync(new CommandDefinition(
            "SELECT * FROM sched.vw_schedule_roster WHERE StoreCode = @s AND WeekStart = @w ORDER BY SortOrder, WorkDate",
            p, cancellationToken: cancellationToken))).Select(MapRosterDay).ToList();

        var issues = (await conn.QueryAsync(new CommandDefinition(
            "SELECT * FROM sched.vw_schedule_issues WHERE StoreCode = @s AND WeekStart = @w ORDER BY Id",
            p, cancellationToken: cancellationToken))).Select(MapIssue).ToList();

        return new OverviewDto { Week = week, Days = days, Hourly = hourly, Roster = roster, Issues = issues };
    }

    public async Task<IReadOnlyList<RosterDayDto>> GetRosterAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default)
    {
        if (await GetScheduleWeekAsync(storeCode, weekStart, cancellationToken) is null)
            throw new KeyNotFoundException($"chưa có lịch cho store {storeCode} tuần {weekStart:yyyy-MM-dd}");

        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var rows = await conn.QueryAsync(new CommandDefinition(
            "SELECT * FROM sched.vw_schedule_roster WHERE StoreCode = @s AND WeekStart = @w ORDER BY SortOrder, WorkDate",
            new { s = storeCode, w = weekStart.ToDateTime(TimeOnly.MinValue) },
            cancellationToken: cancellationToken));
        return rows.Select(MapRosterDay).ToList();
    }

    public async Task<RosterBoardDto> GetRosterBoardAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default)
    {
        if (await GetScheduleWeekAsync(storeCode, weekStart, cancellationToken) is null)
            throw new KeyNotFoundException($"chưa có lịch cho store {storeCode} tuần {weekStart:yyyy-MM-dd}");

        var d0 = weekStart.ToDateTime(TimeOnly.MinValue);
        var d1 = weekStart.AddDays(6).ToDateTime(TimeOnly.MinValue);
        // payroll period 26 -> 25 that holds the week's Thursday (e.g. week 16/11 -> 26/10 - 25/11)
        var thu = weekStart.AddDays(3);
        var pStart = thu.Day >= 26 ? new DateOnly(thu.Year, thu.Month, 26) : new DateOnly(thu.Year, thu.Month, 26).AddMonths(-1);
        var pEnd = pStart.AddMonths(1).AddDays(-1);
        var p = new { s = storeCode, w = d0, d0, d1, m0 = pStart.ToDateTime(TimeOnly.MinValue), m1 = pEnd.ToDateTime(TimeOnly.MinValue) };

        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);

        var events = (await conn.QueryAsync(new CommandDefinition(
            "SELECT WorkDate, DayType, EventKey FROM sched.vw_store_day_event WHERE StoreCode = @s AND WorkDate BETWEEN @d0 AND @d1",
            p, cancellationToken: cancellationToken))).ToDictionary(r => (string)SchedulingValueFormatter.DateToString(r.WorkDate)!);
        var weather = (await conn.QueryAsync(new CommandDefinition(
            "SELECT * FROM sched.vw_store_weather_daily WHERE StoreCode = @s AND WeatherDate BETWEEN @d0 AND @d1",
            p, cancellationToken: cancellationToken))).ToDictionary(r => (string)SchedulingValueFormatter.DateToString(r.WeatherDate)!);
        var actual = (await conn.QueryAsync(new CommandDefinition(
            "SELECT BusinessDate, Hour, Tc FROM sched.vw_actual_tc_hourly WHERE StoreCode = @s AND BusinessDate BETWEEN @d0 AND @d1 ORDER BY BusinessDate, Hour",
            p, cancellationToken: cancellationToken)))
            .Select(r => new BoardActualHourDto
            {
                WorkDate = SchedulingValueFormatter.DateToString(r.BusinessDate) ?? "",
                Hour = SchedulingValueFormatter.ToInt(r.Hour),
                Tc = SchedulingValueFormatter.ToDouble(r.Tc) ?? 0
            }).ToList();

        var days = new List<BoardDayDto>();
        for (var i = 0; i < 7; i++)
        {
            var d = weekStart.AddDays(i).ToString("yyyy-MM-dd");
            var day = new BoardDayDto { WorkDate = d };
            if (events.TryGetValue(d, out var e))
            {
                day.DayType = e.DayType;
                day.EventKey = e.EventKey;
            }
            if (weather.TryGetValue(d, out var wx))
            {
                day.WeatherCode = wx.WeatherCode is null ? null : SchedulingValueFormatter.ToInt(wx.WeatherCode);
                day.TempMax = SchedulingValueFormatter.ToDouble(wx.TempMax);
                day.TempMin = SchedulingValueFormatter.ToDouble(wx.TempMin);
                day.PrecipMm = SchedulingValueFormatter.ToDouble(wx.PrecipMm);
                day.PrecipProbMax = wx.PrecipProbMax is null ? null : SchedulingValueFormatter.ToInt(wx.PrecipProbMax);
            }
            var act = actual.Where(a => a.WorkDate == d).ToList();
            day.ActualTc = act.Count == 0 ? null : act.Sum(a => a.Tc);
            days.Add(day);
        }

        var ids = (await conn.QueryAsync<string>(new CommandDefinition(
            "SELECT DISTINCT EmployeeId FROM sched.vw_schedule_roster WHERE StoreCode = @s AND WeekStart = @w",
            p, cancellationToken: cancellationToken))).ToList();
        var skills = ids.Count == 0
            ? new Dictionary<string, dynamic>()
            : (await conn.QueryAsync(new CommandDefinition(
                "SELECT EmployeeId, EmployeeDbId, TeaCoffee, Topping, Bread, Cashier, Lobby, Presenter FROM sched.vw_input_proficiency WHERE EmployeeId IN @ids",
                new { ids }, cancellationToken: cancellationToken)))
                .GroupBy(r => (string)r.EmployeeId).ToDictionary(g => g.Key, g => g.First());
        var month = (await conn.QueryAsync(new CommandDefinition(
            """
            SELECT EmployeeId,
                   SUM(CASE WHEN DayType IN (N'Làm', N'Nghỉ phép') THEN Hours ELSE 0 END) AS PeriodHours,
                   SUM(CASE WHEN DayType IN (N'Làm', N'Đi hỗ trợ') THEN 1 ELSE 0 END) AS PeriodDays,
                   SUM(CASE WHEN DayType = N'Nghỉ phép' THEN 1 ELSE 0 END) AS PeriodAlDays,
                   COUNT(DISTINCT WeekStart) AS PeriodWeeks
            FROM sched.vw_schedule_roster
            WHERE StoreCode = @s AND WorkDate BETWEEN @m0 AND @m1
            GROUP BY EmployeeId
            """,
            p, cancellationToken: cancellationToken))).ToDictionary(r => (string)r.EmployeeId);

        static int? Lv(dynamic? v) => v is null ? null : SchedulingValueFormatter.ToInt(v);
        var employees = ids.Select(id =>
        {
            skills.TryGetValue(id, out var sk);
            month.TryGetValue(id, out var mo);
            return new BoardEmployeeDto
            {
                EmployeeId = id,
                EmployeeDbId = sk is null ? null : (int?)SchedulingValueFormatter.ToInt(sk.EmployeeDbId),
                TeaCoffee = sk is null ? null : Lv(sk.TeaCoffee),
                Topping = sk is null ? null : Lv(sk.Topping),
                Bread = sk is null ? null : Lv(sk.Bread),
                Cashier = sk is null ? null : Lv(sk.Cashier),
                Lobby = sk is null ? null : Lv(sk.Lobby),
                Presenter = sk is null ? null : Lv(sk.Presenter),
                PeriodHours = mo is null ? 0 : SchedulingValueFormatter.ToDouble(mo.PeriodHours) ?? 0,
                PeriodDays = mo is null ? 0 : SchedulingValueFormatter.ToInt(mo.PeriodDays),
                PeriodAlDays = mo is null ? 0 : SchedulingValueFormatter.ToInt(mo.PeriodAlDays),
                PeriodWeeks = mo is null ? 0 : SchedulingValueFormatter.ToInt(mo.PeriodWeeks)
            };
        }).ToList();

        var prev = await GetScheduleWeekAsync(storeCode, weekStart.AddDays(-7), cancellationToken);
        return new RosterBoardDto
        {
            Days = days,
            ActualHourly = actual,
            Employees = employees,
            PeriodStart = pStart.ToString("yyyy-MM-dd"),
            PeriodEnd = pEnd.ToString("yyyy-MM-dd"),
            PrevWeek = prev is null ? null : new BoardPrevWeekDto
            {
                WeekStart = prev.WeekStart,
                WeeklyTcph = prev.WeeklyTcph,
                LaborHours = prev.LaborHours,
                ForecastTc = prev.ForecastTc
            }
        };
    }

    public async Task<IReadOnlyList<WeekTrendDto>> GetWeeklyTrendAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default)
    {
        var a = weekStart.AddDays(-77);
        var b = weekStart.AddDays(28);
        var p = new
        {
            s = storeCode,
            a = a.ToDateTime(TimeOnly.MinValue),
            b = b.ToDateTime(TimeOnly.MinValue),
            bEnd = b.AddDays(6).ToDateTime(TimeOnly.MinValue)
        };
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        static string Key(object? d) => SchedulingValueFormatter.DateToString(d) ?? "";

        var sched = (await conn.QueryAsync(new CommandDefinition(
            "SELECT WeekStart, WeeklyTcph, LaborHours, NsoHours, ForecastTc, TcphTarget, Status FROM sched.vw_schedule_week "
            + "WHERE StoreCode = @s AND WeekStart BETWEEN @a AND @b", p, cancellationToken: cancellationToken)))
            .ToDictionary(r => Key(r.WeekStart));
        var band = (await conn.QueryAsync(new CommandDefinition(
            "SELECT WeekStart, SUM(TargetHoursMin) AS HMin, SUM(TargetHoursMax) AS HMax FROM sched.vw_schedule_daily "
            + "WHERE StoreCode = @s AND WeekStart BETWEEN @a AND @b GROUP BY WeekStart", p, cancellationToken: cancellationToken)))
            .ToDictionary(r => Key(r.WeekStart));
        var al = (await conn.QueryAsync(new CommandDefinition(
            "SELECT WeekStart, SUM(Hours) AS H FROM sched.vw_schedule_roster "
            + "WHERE StoreCode = @s AND WeekStart BETWEEN @a AND @b AND DayType = N'Nghỉ phép' GROUP BY WeekStart",
            p, cancellationToken: cancellationToken))).ToDictionary(r => Key(r.WeekStart));
        // Monday of BusinessDate: 1900-01-01 was a Monday
        var actual = (await conn.QueryAsync(new CommandDefinition(
            """
            SELECT DATEADD(day, -(DATEDIFF(day, '19000101', BusinessDate) % 7), BusinessDate) AS WeekStart,
                   SUM(Tc) AS Tc, COUNT(DISTINCT BusinessDate) AS Days
            FROM sched.vw_actual_tc_hourly
            WHERE StoreCode = @s AND BusinessDate BETWEEN @a AND @bEnd
            GROUP BY DATEADD(day, -(DATEDIFF(day, '19000101', BusinessDate) % 7), BusinessDate)
            """, p, cancellationToken: cancellationToken))).ToDictionary(r => Key(r.WeekStart));

        // forecast of weeks without a schedule: latest run, opening hours of the store only (as the engine does)
        var hours = await conn.QuerySingleOrDefaultAsync(new CommandDefinition(
            "SELECT OpeningTime, ClosingTime FROM sched.vw_store_list WHERE StoreCode = @s", p, cancellationToken: cancellationToken));
        static int? Hour(object? t, bool ceil)
        {
            var v = SchedulingValueFormatter.TimeToString(t);
            if (v is null || !TimeOnly.TryParse(v, out var x)) return null;
            return ceil && x.Minute > 0 ? x.Hour + 1 : x.Hour;
        }
        var oh = hours is null ? null : Hour(hours.OpeningTime, false);
        var ch = hours is null ? null : Hour(hours.ClosingTime, true);
        var forecast = (await conn.QueryAsync(new CommandDefinition(
            """
            WITH f AS (
                SELECT week_start, hour, tc_p50, created_at, MAX(created_at) OVER (PARTITION BY week_start) AS latest
                FROM sched.vw_engine_forecast
                WHERE store_id = @s AND week_start BETWEEN @a AND @b
            )
            SELECT week_start AS WeekStart, SUM(tc_p50) AS Tc FROM f
            WHERE created_at = latest AND (@oh IS NULL OR hour >= @oh) AND (@ch IS NULL OR hour < @ch)
            GROUP BY week_start
            """, new { p.s, p.a, p.b, oh, ch }, cancellationToken: cancellationToken))).ToDictionary(r => Key(r.WeekStart));

        var list = new List<WeekTrendDto>();
        for (var wk = a; wk <= b; wk = wk.AddDays(7))
        {
            var k = wk.ToString("yyyy-MM-dd");
            sched.TryGetValue(k, out var sc);
            band.TryGetValue(k, out var bd);
            al.TryGetValue(k, out var lv);
            actual.TryGetValue(k, out var ac);
            forecast.TryGetValue(k, out var fc);
            var scheduled = sc is not null && (string?)sc.Status == "Nháp";
            if (!scheduled && ac is null && fc is null) continue;
            if (wk > weekStart && !scheduled && fc is null) continue;     // future weeks: only with a schedule / forecast
            var t = new WeekTrendDto
            {
                WeekStart = k,
                HasSchedule = scheduled,
                ForecastTc = scheduled ? SchedulingValueFormatter.ToDouble(sc!.ForecastTc) : fc is null ? null : SchedulingValueFormatter.ToDouble(fc.Tc),
                ActualTc = ac is null ? null : SchedulingValueFormatter.ToDouble(ac.Tc),
                ActualDays = ac is null ? 0 : SchedulingValueFormatter.ToInt(ac.Days),
                LaborHours = scheduled ? SchedulingValueFormatter.ToDouble(sc!.LaborHours) : null,
                NsoHours = scheduled ? SchedulingValueFormatter.ToDouble(sc!.NsoHours) : null,
                AlHours = scheduled ? (lv is null ? 0 : SchedulingValueFormatter.ToDouble(lv.H)) : null,
                TargetHoursMin = scheduled && bd is not null ? SchedulingValueFormatter.ToDouble(bd.HMin) : null,
                TargetHoursMax = scheduled && bd is not null ? SchedulingValueFormatter.ToDouble(bd.HMax) : null,
                Tcph = scheduled ? SchedulingValueFormatter.ToDouble(sc!.WeeklyTcph) : null,
                TcphTarget = sc is null ? null : SchedulingValueFormatter.ToDouble(sc.TcphTarget)
            };
            if (t.TcphTarget is { } tt)
            {
                t.TcphMin = Math.Round(tt * (1 - _options.TcphBandPct), 2);
                t.TcphMax = Math.Round(tt * (1 + _options.TcphBandPct), 2);
            }
            if (t.LaborHours is > 0 && t.ActualTc is { } act && t.ActualDays >= 7)
                t.ActualTcph = Math.Round(act / t.LaborHours.Value, 2);
            list.Add(t);
        }
        return list;
    }

    public async Task<IReadOnlyList<SchedulingRunDto>> ListRunsAsync(
        string? storeCode,
        int limit,
        IReadOnlySet<string> allowedStoreCodes,
        bool allStores,
        CancellationToken cancellationToken = default)
    {
        limit = Math.Clamp(limit, 1, 200);
        var sql = $"SELECT TOP ({limit}) * FROM sched.vw_engine_runs"
            + (string.IsNullOrWhiteSpace(storeCode) ? "" : " WHERE StoreCode = @s")
            + " ORDER BY RunId DESC";
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var rows = await conn.QueryAsync(new CommandDefinition(sql, new { s = storeCode }, cancellationToken: cancellationToken));
        var list = new List<SchedulingRunDto>();
        foreach (var r in rows)
        {
            var code = (string)r.StoreCode;
            if (!allStores && !allowedStoreCodes.Contains(code)) continue;
            list.Add(MapRun(r));
        }
        return list;
    }

    public async Task<SchedulingRunDto?> GetRunAsync(int runId, CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var row = await conn.QuerySingleOrDefaultAsync(new CommandDefinition(
            "SELECT * FROM sched.vw_engine_runs WHERE RunId = @r",
            new { r = runId },
            cancellationToken: cancellationToken));
        return row is null ? null : MapRun(row);
    }

    public async Task<SecondmentHoursDto> GetSecondmentHoursAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var rows = await conn.QueryAsync(new CommandDefinition(
            """
            SELECT * FROM sched.vw_secondment_hours
            WHERE WeekStart = @w AND (HomeStore = @s OR ReceivingStore = @s)
            ORDER BY WorkDate, EmployeeName
            """,
            new { s = storeCode, w = weekStart.ToDateTime(TimeOnly.MinValue) },
            cancellationToken: cancellationToken));
        var list = new List<SecondmentHoursRowDto>();
        foreach (var r in rows)
        {
            var home = (string)r.HomeStore;
            list.Add(new SecondmentHoursRowDto
            {
                WeekStart = SchedulingValueFormatter.DateToString(r.WeekStart) ?? "",
                WorkDate = SchedulingValueFormatter.DateToString(r.WorkDate) ?? "",
                Weekday = r.Weekday ?? "",
                Direction = string.Equals(home, storeCode, StringComparison.OrdinalIgnoreCase) ? "Cho mượn" : "Mượn về",
                HomeStore = home,
                ReceivingStore = r.ReceivingStore ?? "",
                EmployeeId = r.EmployeeId ?? "",
                EmployeeName = r.EmployeeName ?? "",
                Position = r.Position,
                EmploymentType = r.EmploymentType,
                ReceivingDayType = r.ReceivingDayType,
                StartTime = SchedulingValueFormatter.TimeToString(r.StartTime),
                EndTime = SchedulingValueFormatter.TimeToString(r.EndTime),
                ShiftCode = r.ShiftCode,
                Hours = SchedulingValueFormatter.ToDouble(r.Hours) ?? 0,
                ReceivingScheduled = SchedulingValueFormatter.ToBool(r.ReceivingScheduled),
                HomeScheduled = SchedulingValueFormatter.ToBool(r.HomeScheduled)
            });
        }
        var lent = list.Where(x => x.Direction == "Cho mượn").ToList();
        var borrowed = list.Where(x => x.Direction == "Mượn về").ToList();
        return new SecondmentHoursDto
        {
            StoreCode = storeCode,
            WeekStart = weekStart.ToString("yyyy-MM-dd"),
            LentHours = lent.Sum(x => x.Hours),
            BorrowedHours = borrowed.Sum(x => x.Hours),
            LentDays = lent.Count,
            BorrowedDays = borrowed.Count,
            Rows = list
        };
    }

    private static SchedulingStoreItemDto MapStoreItem(dynamic r) => new()
    {
        StoreCode = r.StoreCode,
        StoreName = r.StoreName ?? "",
        OpeningTime = SchedulingValueFormatter.TimeToString(r.OpeningTime),
        ClosingTime = SchedulingValueFormatter.TimeToString(r.ClosingTime),
        TcphTarget = SchedulingValueFormatter.ToDouble(r.TcphTarget),
        EmployeeCount = SchedulingValueFormatter.ToInt(r.EmployeeCount),
        HasForecast = SchedulingValueFormatter.ToBool(r.HasForecast),
        ReadyToSchedule = SchedulingValueFormatter.ToBool(r.ReadyToSchedule),
        ScheduledWeeks = SchedulingValueFormatter.ToInt(r.ScheduledWeeks)
    };

    private static ForecastWeekDto MapForecastWeek(dynamic r) => new()
    {
        WeekStart = SchedulingValueFormatter.DateToString(r.WeekStart) ?? "",
        StoreCount = SchedulingValueFormatter.ToInt(r.StoreCount),
        CreatedAt = SchedulingValueFormatter.DateTimeToString(r.CreatedAt),
        MethodVersion = r.MethodVersion as string
    };

    private static ScheduleWeekDto MapScheduleWeek(dynamic r) => new()
    {
        StoreCode = r.StoreCode,
        WeekStart = SchedulingValueFormatter.DateToString(r.WeekStart) ?? "",
        WeekEnd = SchedulingValueFormatter.DateToString(r.WeekEnd) ?? "",
        StoreName = r.StoreName,
        OpeningTime = SchedulingValueFormatter.TimeToString(r.OpeningTime),
        ClosingTime = SchedulingValueFormatter.TimeToString(r.ClosingTime),
        Status = r.Status ?? "",
        Assessment = r.Assessment,
        TcphTarget = SchedulingValueFormatter.ToDouble(r.TcphTarget),
        WeeklyTcph = SchedulingValueFormatter.ToDouble(r.WeeklyTcph),
        TcphInTarget = r.TcphInTarget is null ? null : SchedulingValueFormatter.ToBool(r.TcphInTarget),
        ForecastTc = SchedulingValueFormatter.ToDouble(r.ForecastTc),
        LaborHours = SchedulingValueFormatter.ToDouble(r.LaborHours),
        NsoHours = SchedulingValueFormatter.ToDouble(r.NsoHours),
        StaffCoveragePct = SchedulingValueFormatter.ToDouble(r.StaffCoveragePct),
        ManagerCoveragePct = SchedulingValueFormatter.ToDouble(r.ManagerCoveragePct),
        EmployeeCount = SchedulingValueFormatter.ToInt(r.EmployeeCount),
        ErrorCount = SchedulingValueFormatter.ToInt(r.ErrorCount),
        WarningCount = SchedulingValueFormatter.ToInt(r.WarningCount),
        AvailabilityWeek = SchedulingValueFormatter.DateToString(r.AvailabilityWeek),
        RunId = r.RunId is null ? null : SchedulingValueFormatter.ToInt(r.RunId),
        Note = r.Note,
        CreatedAt = SchedulingValueFormatter.DateTimeToString(r.CreatedAt) ?? "",
        CreatedBy = r.CreatedBy ?? "",
        RunStatus = r.RunStatus,
        RunFinishedAt = SchedulingValueFormatter.DateTimeToString(r.RunFinishedAt),
        SkillCoveragePct = SchedulingValueFormatter.ToDouble(r.SkillCoveragePct),
        IsStale = r.StaleChangedAt is not null,
        StaleChangedAt = SchedulingValueFormatter.DateTimeToString(r.StaleChangedAt),
        EstLaborCost = SchedulingValueFormatter.ToDouble(r.EstLaborCost),
        EstFtCost = SchedulingValueFormatter.ToDouble(r.EstFtCost),
        EstPtCost = SchedulingValueFormatter.ToDouble(r.EstPtCost),
        EstRevenue = SchedulingValueFormatter.ToDouble(r.EstRevenue),
        EstLaborCostPct = SchedulingValueFormatter.ToDouble(r.EstLaborCostPct),
        ManualEdits = SchedulingValueFormatter.ToInt(r.ManualEdits)
    };

    private static DaySummaryDto MapDaySummary(dynamic r) => new()
    {
        WorkDate = SchedulingValueFormatter.DateToString(r.WorkDate) ?? "",
        Weekday = r.Weekday ?? "",
        DayStatus = r.DayStatus ?? "",
        ForecastTc = SchedulingValueFormatter.ToDouble(r.ForecastTc),
        RegularHours = SchedulingValueFormatter.ToDouble(r.RegularHours),
        TrainingHours = SchedulingValueFormatter.ToDouble(r.TrainingHours),
        NsoHours = SchedulingValueFormatter.ToDouble(r.NsoHours),
        Tcph = SchedulingValueFormatter.ToDouble(r.Tcph),
        TcphInclNso = SchedulingValueFormatter.ToDouble(r.TcphInclNso),
        TcphInTarget = r.TcphInTarget is null ? null : SchedulingValueFormatter.ToBool(r.TcphInTarget),
        TargetHoursMin = SchedulingValueFormatter.ToDouble(r.TargetHoursMin),
        TargetHoursMax = SchedulingValueFormatter.ToDouble(r.TargetHoursMax),
        NeededStaffHours = r.NeededStaffHours is null ? null : SchedulingValueFormatter.ToInt(r.NeededStaffHours),
        ScheduledStaffHours = r.ScheduledStaffHours is null ? null : SchedulingValueFormatter.ToInt(r.ScheduledStaffHours),
        MissingStaffHours = r.MissingStaffHours is null ? null : SchedulingValueFormatter.ToInt(r.MissingStaffHours),
        HoursWithoutManager = r.HoursWithoutManager is null ? null : SchedulingValueFormatter.ToInt(r.HoursWithoutManager),
        Openers = r.Openers is null ? null : SchedulingValueFormatter.ToInt(r.Openers),
        Closers = r.Closers is null ? null : SchedulingValueFormatter.ToInt(r.Closers),
        EstLaborCost = SchedulingValueFormatter.ToDouble(r.EstLaborCost),
        EstFtCost = SchedulingValueFormatter.ToDouble(r.EstFtCost),
        EstPtCost = SchedulingValueFormatter.ToDouble(r.EstPtCost),
        EstRevenue = SchedulingValueFormatter.ToDouble(r.EstRevenue),
        EstLaborCostPct = SchedulingValueFormatter.ToDouble(r.EstLaborCostPct)
    };

    private static HourCoverageDto MapHourCoverage(dynamic r) => new()
    {
        WorkDate = SchedulingValueFormatter.DateToString(r.WorkDate) ?? "",
        Weekday = r.Weekday ?? "",
        Slot = SchedulingValueFormatter.ToInt(r.Slot),
        TimeSlot = r.TimeSlot ?? "",
        ForecastTc = SchedulingValueFormatter.ToDouble(r.ForecastTc) ?? 0,
        IsPeakHour = SchedulingValueFormatter.ToBool(r.IsPeakHour),
        NeededStaff = SchedulingValueFormatter.ToInt(r.NeededStaff),
        ScheduledStaff = SchedulingValueFormatter.ToInt(r.ScheduledStaff),
        ManagersOnDuty = SchedulingValueFormatter.ToInt(r.ManagersOnDuty),
        MissingStaff = SchedulingValueFormatter.ToInt(r.MissingStaff),
        Status = r.Status ?? "",
        SkillNote = r.SkillNote
    };

    private static RosterDayDto MapRosterDay(dynamic r) => new()
    {
        WorkDate = SchedulingValueFormatter.DateToString(r.WorkDate) ?? "",
        Weekday = r.Weekday ?? "",
        EmployeeId = r.EmployeeId ?? "",
        EmployeeName = r.EmployeeName ?? "",
        Position = r.Position ?? "",
        EmploymentType = r.EmploymentType ?? "",
        LaborGroup = r.LaborGroup ?? "",
        HomeStore = r.HomeStore,
        DayType = r.DayType ?? "",
        StartTime = SchedulingValueFormatter.TimeToString(r.StartTime),
        EndTime = SchedulingValueFormatter.TimeToString(r.EndTime),
        Hours = SchedulingValueFormatter.ToDouble(r.Hours) ?? 0,
        ShiftCode = r.ShiftCode,
        ShiftRole = r.ShiftRole,
        Note = r.Note,
        SortOrder = SchedulingValueFormatter.ToInt(r.SortOrder),
        OffReason = r.OffReason,
        SupportStore = r.SupportStore,
        SkillNote = r.SkillNote,
        SkillGapSlots = r.SkillGapSlots,
        IsManual = SchedulingValueFormatter.ToBool(r.IsManual),
        EditedBy = r.EditedBy,
        EditedAt = SchedulingValueFormatter.DateTimeToString(r.EditedAt)
    };

    private static ScheduleIssueDto MapIssue(dynamic r) => new()
    {
        Severity = r.Severity ?? "",
        WorkDate = SchedulingValueFormatter.DateToString(r.WorkDate),
        EmployeeId = r.EmployeeId,
        EmployeeName = r.EmployeeName,
        Message = r.Message ?? "",
        IssueCode = r.IssueCode
    };

    public static SchedulingRunDto MapRun(dynamic r) => new()
    {
        RunId = SchedulingValueFormatter.ToInt(r.RunId),
        StoreCode = r.StoreCode,
        WeekStart = SchedulingValueFormatter.DateToString(r.WeekStart) ?? "",
        AvailabilityWeek = SchedulingValueFormatter.DateToString(r.AvailabilityWeek),
        Status = r.Status ?? "",
        Assessment = r.Assessment,
        Message = r.Message,
        RequestedBy = r.RequestedBy ?? "",
        RequestedAt = SchedulingValueFormatter.DateTimeToString(r.RequestedAt) ?? "",
        StartedAt = SchedulingValueFormatter.DateTimeToString(r.StartedAt),
        FinishedAt = SchedulingValueFormatter.DateTimeToString(r.FinishedAt)
    };
}