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
        + "(SELECT COUNT(*) FROM sched.vw_schedule_roster r WHERE r.StoreCode = w.StoreCode AND r.WeekStart = w.WeekStart AND r.IsManual = 1) AS ManualEdits, "
        + "lr.HourlyCost AS LaborHourlyCost, lr.EffectiveFrom AS LaborRateFrom "
        + "FROM sched.vw_schedule_week w "
        + "LEFT JOIN sched.vw_schedule_stale st ON st.StoreCode = w.StoreCode AND st.WeekStart = w.WeekStart "
        // COL hourly rate of the week, same choice as the engine (inputs.sql_source.load_sql_labor_cost):
        // latest EffectiveFrom <= week end, else the earliest one
        + "OUTER APPLY (SELECT TOP 1 x.HourlyCost, x.EffectiveFrom FROM sched.labor_cost_rate x WHERE x.StoreCode = w.StoreCode "
        + "ORDER BY CASE WHEN x.EffectiveFrom <= DATEADD(day, 6, w.WeekStart) THEN 0 ELSE 1 END, "
        + "CASE WHEN x.EffectiveFrom <= DATEADD(day, 6, w.WeekStart) THEN x.EffectiveFrom END DESC, x.EffectiveFrom) lr";

    private ScheduleWeekDto WithBand(ScheduleWeekDto w)
    {
        if (w.TcphTarget is { } t && t > 0)
        {
            w.TcphMin = Math.Round(t * (1 - _options.TcphBandPct), 2);
            w.TcphMax = Math.Round(t * (1 + _options.TcphBandPct), 2);
        }
        if (w.CpchTarget is { } c && c > 0)
        {
            w.CpchMin = Math.Round(c * (1 - _options.CpchBandPct), 2);
            w.CpchMax = Math.Round(c * (1 + _options.CpchBandPct), 2);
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

    public async Task<IReadOnlyList<EditReasonDto>> ListEditReasonsAsync(CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var rows = await conn.QueryAsync<EditReasonDto>(new CommandDefinition(
            "SELECT Code, Label, NeedsNote FROM sched.edit_reason WHERE IsActive = 1 ORDER BY SortOrder, Code",
            cancellationToken: cancellationToken));
        return rows.ToList();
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
        if (row is null) return null;
        ScheduleWeekDto week = WithBand(MapScheduleWeek(row));
        if (week.IsStale)
        {
            // the reasons behind "Lịch cũ, cần cập nhật" (migration 0021)
            var reasons = await conn.QueryAsync<(string? EmployeeName, string Detail)>(new CommandDefinition(
                "SELECT TOP 20 EmployeeName, Detail FROM sched.vw_schedule_stale_detail "
                + "WHERE StoreCode = @s AND WeekStart = @w ORDER BY ChangedAt DESC",
                new { s = storeCode, w = weekStart.ToDateTime(TimeOnly.MinValue) },
                cancellationToken: cancellationToken));
            week.StaleReasons = reasons
                .Select(x => string.IsNullOrWhiteSpace(x.EmployeeName) ? x.Detail : $"{x.EmployeeName} · {x.Detail}")
                .Distinct()
                .ToList();
        }
        return week;
    }

    private static readonly Dictionary<string, string> VersionNames = new()
    {
        ["target"] = "Xếp theo target",
        ["coverage"] = "Xếp đảm bảo đủ người"
    };

    public async Task<ScheduleVersionsDto?> GetVersionsAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var p = new { s = storeCode, w = weekStart.ToDateTime(TimeOnly.MinValue) };
        var wk = await conn.QuerySingleOrDefaultAsync(new CommandDefinition(
            "SELECT LaborHours, WeeklyCpch, CpchTarget, CpchInTarget, StaffCoveragePct, ManagerCoveragePct, ErrorCount, WarningCount, "
            + "Assessment, PlanPriority FROM sched.ScheduleWeeks WHERE StoreCode = @s AND WeekStart = @w",
            p, cancellationToken: cancellationToken));
        if (wk is null) return null;
        string key = (string?)wk.PlanPriority ?? "coverage";
        var slots = (await conn.QueryAsync<SlotRow>(new CommandDefinition(
            "SELECT WorkDate, SlotStartMin, ForecastTc, NeededStaff, ScheduledStaff, ForecastCups, LaborHours FROM sched.ScheduleSlotCoverage WHERE StoreCode = @s AND WeekStart = @w",
            p, cancellationToken: cancellationToken))).ToList();
        var regular = (await conn.QueryAsync<DayRow>(new CommandDefinition(
            "SELECT WorkDate, RegularHours FROM sched.ScheduleDailySummary WHERE StoreCode = @s AND WeekStart = @w",
            p, cancellationToken: cancellationToken))).ToDictionary(x => x.WorkDate.Date, x => (double)(x.RegularHours ?? 0));

        const double slotH = 0.5;
        double need = slots.Sum(x => x.NeededStaff) * slotH;
        double under = slots.Sum(x => Math.Max(x.NeededStaff - x.ScheduledStaff, 0)) * slotH;
        double over = slots.Sum(x => Math.Max(x.ScheduledStaff - x.NeededStaff, 0)) * slotH;
        double? target = wk.CpchTarget is null ? null : (double?)Convert.ToDouble(wk.CpchTarget);
        var active = new PriorityVariantDto
        {
            Key = key,
            Label = VersionNames.GetValueOrDefault(key, key),
            ScheduledHours = Math.Round(Convert.ToDouble(wk.LaborHours ?? 0m), 1),
            DemandHours = Math.Round(slots.Sum(x => (double)(x.LaborHours ?? 0)), 1),
            WeeklyCpch = wk.WeeklyCpch is null ? null : (double?)Convert.ToDouble(wk.WeeklyCpch),
            CpchTarget = target,
            CpchBandMin = target is null ? null : Math.Round(target.Value * (1 - _options.CpchBandPct), 2),
            CpchBandMax = target is null ? null : Math.Round(target.Value * (1 + _options.CpchBandPct), 2),
            CpchInBand = wk.CpchInTarget is null ? null : (bool?)Convert.ToBoolean(wk.CpchInTarget),
            CoveragePct = Math.Round(Convert.ToDouble(wk.StaffCoveragePct ?? 0m), 1),
            ManagerCoveragePct = Math.Round(Convert.ToDouble(wk.ManagerCoveragePct ?? 0m), 1),
            UnderHours = Math.Round(under, 1),
            OverHours = Math.Round(over, 1),
            UnderPct = need > 0 ? Math.Round(100 * under / need, 1) : null,
            OverPct = need > 0 ? Math.Round(100 * over / need, 1) : null,
            Errors = Convert.ToInt32(wk.ErrorCount ?? 0),
            Warnings = Convert.ToInt32(wk.WarningCount ?? 0),
            StatusLabel = (string?)wk.Assessment ?? string.Empty,
            Days = slots.GroupBy(x => x.WorkDate.Date).OrderBy(g => g.Key).Select(g =>
            {
                var cups = g.Sum(x => (double)(x.ForecastCups ?? 0));
                regular.TryGetValue(g.Key, out var reg);
                return new PriorityDayDto
                {
                    Date = g.Key.ToString("yyyy-MM-dd"),
                    ScheduledHours = Math.Round(g.Sum(x => x.ScheduledStaff) * slotH, 1),
                    UnderHours = Math.Round(g.Sum(x => Math.Max(x.NeededStaff - x.ScheduledStaff, 0)) * slotH, 1),
                    OverHours = Math.Round(g.Sum(x => Math.Max(x.ScheduledStaff - x.NeededStaff, 0)) * slotH, 1),
                    Cpch = reg > 0 ? Math.Round(cups / reg, 2) : null
                };
            }).ToList()
        };
        active.Slots = slots.Select(x => new PrioritySlotDto
        {
            Date = x.WorkDate.ToString("yyyy-MM-dd"), Start = x.SlotStartMin, Need = x.NeededStaff, Staff = x.ScheduledStaff,
            Cups = x.ForecastCups is null ? null : (double)x.ForecastCups, Tc = (double)(x.ForecastTc ?? 0)
        }).ToList();
        var shifts = await conn.QueryAsync<ShiftRow>(new CommandDefinition(
            "SELECT WorkDate, CONVERT(varchar(5), StartTime, 108) AS StartTime, CONVERT(varchar(5), EndTime, 108) AS EndTime, LaborGroup "
            + "FROM sched.ScheduleRoster WHERE StoreCode = @s AND WeekStart = @w AND DayType = N'Làm' AND StartTime IS NOT NULL AND EndTime IS NOT NULL",
            p, cancellationToken: cancellationToken));
        active.Shifts = shifts.Select(x => new PriorityShiftDto
            { Date = x.WorkDate.ToString("yyyy-MM-dd"), Start = x.StartTime, End = x.EndTime, Group = x.LaborGroup }).ToList();
        var result = new ScheduleVersionsDto { ActiveKey = key, Active = active };
        var parked = await conn.QuerySingleOrDefaultAsync(new CommandDefinition(
            "SELECT Summary, ParkedAt, ParkedBy FROM sched.ScheduleVariant WHERE StoreCode = @s AND WeekStart = @w",
            p, cancellationToken: cancellationToken));
        if (parked is not null)
        {
            result.Parked = System.Text.Json.JsonSerializer.Deserialize<PriorityVariantDto>((string)parked.Summary,
                new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true });
            result.ParkedAt = ((DateTime)parked.ParkedAt).ToString("yyyy-MM-dd HH:mm");
            result.ParkedBy = (string?)parked.ParkedBy;
        }
        return result;
    }

    private sealed class SlotRow
    {
        public DateTime WorkDate { get; set; }
        public int SlotStartMin { get; set; }
        public decimal? ForecastTc { get; set; }
        public int NeededStaff { get; set; }
        public int ScheduledStaff { get; set; }
        public decimal? ForecastCups { get; set; }
        public decimal? LaborHours { get; set; }
    }

    private sealed class ShiftRow
    {
        public DateTime WorkDate { get; set; }
        public string StartTime { get; set; } = string.Empty;
        public string EndTime { get; set; } = string.Empty;
        public string? LaborGroup { get; set; }
    }

    private sealed class DayRow
    {
        public DateTime WorkDate { get; set; }
        public decimal? RegularHours { get; set; }
    }

    public async Task<OverviewDto> GetOverviewAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default)
    {
        var week = await GetScheduleWeekAsync(storeCode, weekStart, cancellationToken);
        if (week is null)
            return await GetPreviewOverviewAsync(storeCode, weekStart, cancellationToken)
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

        var slots = (await conn.QueryAsync(new CommandDefinition(
            "SELECT * FROM sched.vw_schedule_slot WHERE StoreCode = @s AND WeekStart = @w ORDER BY WorkDate, SlotStartMin",
            p, cancellationToken: cancellationToken))).Select(MapSlot).ToList();
        await FillMissingCupRatesAsync(conn, storeCode, weekStart, week.CupPerTcWindowEnd, slots, cancellationToken);

        return new OverviewDto { Week = week, Days = days, Hourly = hourly, Roster = roster, Issues = issues, Slots = slots };
    }

    private static readonly string[] WeekdayVi = { "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật" };

    /// <summary>
    /// A store-week without a schedule [DECISION 18-Dec-2026, Thanh]: the Lịch làm việc page still shows everything but the
    /// shifts. Forecast (sched.vw_engine_forecast_30min, opening hours only) x cup per TC of the snapshot the engine would
    /// use, people needed per slot = max(2, round_half_up(cups ÷ CPCH target ÷ 0.5)) like the engine, target hours =
    /// cups ÷ 10 .. cups ÷ 8, and the active employees of the store with empty days. CPCH target = the store's latest
    /// schedule (engine ISB target), else 8. null = no store / no forecast for the week.
    /// </summary>
    private async Task<OverviewDto?> GetPreviewOverviewAsync(string storeCode, DateOnly weekStart, CancellationToken cancellationToken)
    {
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var w0 = weekStart.ToDateTime(TimeOnly.MinValue);
        var p = new { s = storeCode, w = w0, d0 = w0, d1 = weekStart.AddDays(6).ToDateTime(TimeOnly.MinValue) };
        var store = await conn.QueryFirstOrDefaultAsync(new CommandDefinition(
            "SELECT short_name, opening_time, closing_time, closed_weekdays FROM sched.vw_engine_store WHERE store_id = @s",
            p, cancellationToken: cancellationToken));
        if (store is null)
            return null;
        var fc = (await conn.QueryAsync(new CommandDefinition(
            "SELECT forecast_date, slot_start, tc_dine_in, tc_delivery, tc_p50, is_peak FROM sched.vw_engine_forecast_30min "
            + "WHERE store_id = @s AND forecast_date BETWEEN @d0 AND @d1",
            p, cancellationToken: cancellationToken))).ToList();
        var last = await conn.QueryFirstOrDefaultAsync(new CommandDefinition(
            "SELECT TOP 1 CpchTarget FROM sched.ScheduleWeeks WHERE StoreCode = @s AND CpchTarget IS NOT NULL ORDER BY ABS(DATEDIFF(day, WeekStart, @w))",
            p, cancellationToken: cancellationToken));
        var target = SchedulingValueFormatter.ToDouble(last?.CpchTarget) ?? 8.0;

        string open = (string?)store.opening_time ?? "07:00";
        string close = (string?)store.closing_time ?? "22:00";
        static int Min(string hhmm) => int.Parse(hhmm[..2]) * 60 + int.Parse(hhmm.Substring(3, 2));
        var openMin = Min(open);
        var closeMin = close is "00:00" or "23:59" ? 1440 : Min(close);
        if (closeMin <= openMin) closeMin = 1440;
        var closed = ((string?)store.closed_weekdays ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToHashSet();

        var slots = new List<SlotCoverageDto>();
        foreach (var r in fc)
        {
            var date = DateOnly.FromDateTime((DateTime)r.forecast_date);
            var wd = (int)date.DayOfWeek == 0 ? 7 : (int)date.DayOfWeek;
            var start = Min((string)r.slot_start);
            if (closed.Contains(wd.ToString()) || start < openMin || start >= closeMin)
                continue;                                     // forecast outside opening hours is ignored (INFO in the engine)
            var tin = SchedulingValueFormatter.ToDouble(r.tc_dine_in);
            var tdl = SchedulingValueFormatter.ToDouble(r.tc_delivery);
            slots.Add(new SlotCoverageDto
            {
                WorkDate = date.ToString("yyyy-MM-dd"),
                Weekday = WeekdayVi[wd - 1],
                SlotStartMin = start,
                TimeSlot = $"{start / 60:00}:{start % 60:00}-{(start + 30) / 60 % 24:00}:{(start + 30) % 60:00}",
                ForecastTc = SchedulingValueFormatter.ToDouble(r.tc_p50) ?? ((tin ?? 0) + (tdl ?? 0)),
                ForecastTcInstore = tin,
                ForecastTcDelivery = tdl,
                IsPeak = r.is_peak is bool b && b,
                Status = ""
            });
        }
        if (slots.Count == 0)
            return null;
        slots = slots.OrderBy(x => x.WorkDate).ThenBy(x => x.SlotStartMin).ToList();
        await FillMissingCupRatesAsync(conn, storeCode, weekStart, null, slots, cancellationToken);
        foreach (var x in slots)
        {
            x.ForecastCups = (x.ForecastTcInstore ?? 0) * (x.CupPerTcInstore ?? 1) + (x.ForecastTcDelivery ?? 0) * (x.CupPerTcDelivery ?? 1);
            x.NeededStaff = Math.Max(2, (int)Math.Floor(x.ForecastCups.Value / target / 0.5 + 0.5));
            x.MissingStaff = x.NeededStaff;
        }

        var hourly = slots.GroupBy(x => (x.WorkDate, x.Weekday, Hour: x.SlotStartMin / 60))
            .Select(g => new HourCoverageDto
            {
                WorkDate = g.Key.WorkDate, Weekday = g.Key.Weekday, Slot = g.Key.Hour,
                TimeSlot = $"{g.Key.Hour:00}:00-{(g.Key.Hour + 1) % 24:00}:00",
                ForecastTc = Math.Round(g.Sum(x => x.ForecastTc), 2), IsPeakHour = g.Any(x => x.IsPeak),
                NeededStaff = g.Max(x => x.NeededStaff), MissingStaff = g.Max(x => x.NeededStaff), Status = ""
            }).ToList();

        var days = new List<DaySummaryDto>();
        for (var i = 0; i < 7; i++)
        {
            var date = weekStart.AddDays(i).ToString("yyyy-MM-dd");
            var ds = slots.Where(x => x.WorkDate == date).ToList();
            var cups = ds.Sum(x => x.ForecastCups ?? 0);
            days.Add(new DaySummaryDto
            {
                WorkDate = date, Weekday = WeekdayVi[i],
                DayStatus = ds.Count == 0 ? "Đóng cửa" : "Mở cửa",
                ForecastTc = Math.Round(ds.Sum(x => x.ForecastTc), 2),
                ForecastCups = Math.Round(cups, 1),
                NeededStaffHours = (int)Math.Round(ds.Sum(x => x.NeededStaff) * 0.5),
                CpchHoursMin = Math.Round(cups / 10, 1),
                CpchHoursMax = Math.Round(cups / 8, 1)
            });
        }

        // active employees of the store (borrowed staff appear once the schedule is made)
        var emps = (await conn.QueryAsync(new CommandDefinition(
            "SELECT EmployeeId, EmployeeName, Position, EmploymentType, LaborGroup, StoreCode FROM sched.vw_input_employees "
            + "WHERE StoreCode = @s AND Status = 'Active'",
            p, cancellationToken: cancellationToken))).ToList();
        static int Rank(dynamic e)
        {
            var pos = (string?)e.Position ?? "";
            var grp = (string?)e.LaborGroup ?? "";
            if (grp is "NSO" or "Training") return 3;
            if (pos.Contains("Manager", StringComparison.OrdinalIgnoreCase) || pos.Contains("Supervisor", StringComparison.OrdinalIgnoreCase)) return 0;
            return (string?)e.EmploymentType == "FT" ? 1 : 2;
        }
        var roster = new List<RosterDayDto>();
        var order = 0;
        foreach (var e in emps.OrderBy(e => Rank(e)).ThenBy(e => (string?)e.EmployeeName))
        {
            order++;
            for (var i = 0; i < 7; i++)
                roster.Add(new RosterDayDto
                {
                    WorkDate = weekStart.AddDays(i).ToString("yyyy-MM-dd"), Weekday = WeekdayVi[i],
                    EmployeeId = (string)e.EmployeeId, EmployeeName = (string?)e.EmployeeName ?? "",
                    Position = (string?)e.Position ?? "", EmploymentType = (string?)e.EmploymentType ?? "",
                    LaborGroup = (string?)e.LaborGroup ?? "Regular", HomeStore = (string?)e.StoreCode,
                    DayType = "", SortOrder = order
                });
        }

        var totalCups = days.Sum(d => d.ForecastCups ?? 0);
        var week = new ScheduleWeekDto
        {
            StoreCode = storeCode, WeekStart = weekStart.ToString("yyyy-MM-dd"), WeekEnd = weekStart.AddDays(6).ToString("yyyy-MM-dd"),
            StoreName = (string?)store.short_name, OpeningTime = open, ClosingTime = close,
            Status = "Chưa tạo lịch", IsPreview = true, DemandMethod = "cpch", PlanPriority = "coverage",
            ForecastTc = Math.Round(days.Sum(d => d.ForecastTc ?? 0), 1), ForecastCups = Math.Round(totalCups, 1),
            CpchTarget = target, CpchMin = 8, CpchMax = 10, EmployeeCount = emps.Count
        };
        return new OverviewDto { Week = week, Days = days, Hourly = hourly, Roster = roster, Issues = new(), Slots = slots };
    }

    // TCPH weeks store null CupPerTc. Read the engine rate (store x channel x weekday x hour) from the snapshot
    // the engine would use. The row already applied L0→L3 when bills < 30. Do not write it back onto the slot.
    private static async Task FillMissingCupRatesAsync(
        SqlConnection conn, string storeCode, DateOnly weekStart, string? storedWindow,
        List<SlotCoverageDto> slots, CancellationToken cancellationToken)
    {
        if (slots.Count == 0 || slots.TrueForAll(s => s.CupPerTcInstore is not null && s.CupPerTcDelivery is not null))
            return;
        DateTime? window = null;
        if (!string.IsNullOrWhiteSpace(storedWindow)
            && DateOnly.TryParse(storedWindow, System.Globalization.CultureInfo.InvariantCulture, out var stored))
            window = stored.ToDateTime(TimeOnly.MinValue);
        else
            window = await conn.ExecuteScalarAsync<DateTime?>(new CommandDefinition(
                "SELECT MAX(WindowEnd) FROM sched.vw_engine_cup_per_tc WHERE StoreCode = @s AND WindowEnd < @w",
                new { s = storeCode, w = weekStart.ToDateTime(TimeOnly.MinValue) },
                cancellationToken: cancellationToken));
        if (window is null)
            return;
        var rows = await conn.QueryAsync(new CommandDefinition(
            "SELECT Channel, Weekday, Hour, CupPerTc FROM sched.vw_engine_cup_per_tc WHERE StoreCode = @s AND WindowEnd = @e",
            new { s = storeCode, e = window.Value },
            cancellationToken: cancellationToken));
        var map = new Dictionary<(string Channel, int Weekday, int Hour), double>();
        foreach (var r in rows)
            map[((string)r.Channel, Convert.ToInt32(r.Weekday), Convert.ToInt32(r.Hour))] = Convert.ToDouble(r.CupPerTc);
        foreach (var slot in slots)
        {
            if (!DateOnly.TryParse(slot.WorkDate, System.Globalization.CultureInfo.InvariantCulture, out var day))
                continue;
            var weekday = day.DayOfWeek == DayOfWeek.Sunday ? 7 : (int)day.DayOfWeek;
            var hour = slot.SlotStartMin / 60;
            if (slot.CupPerTcInstore is null && map.TryGetValue(("INSTORE", weekday, hour), out var cin))
                slot.CupPerTcInstore = cin;
            if (slot.CupPerTcDelivery is null && map.TryGetValue(("DELIVERY", weekday, hour), out var cdel))
                slot.CupPerTcDelivery = cdel;
        }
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
        // no existence check: a week without a schedule still shows weather / events / actual TC (preview board)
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

        // actual drink cups per day (sched.actual_sales_daily.Cups, from sync-actuals); NULL = day loaded before the column existed
        var cupsByDay = (await conn.QueryAsync(new CommandDefinition(
            "SELECT BusinessDate, Cups FROM sched.actual_sales_daily WHERE StoreCode = @s AND BusinessDate BETWEEN @d0 AND @d1 AND Cups IS NOT NULL",
            p, cancellationToken: cancellationToken)))
            .ToDictionary(r => (string)SchedulingValueFormatter.DateToString(r.BusinessDate)!, r => SchedulingValueFormatter.ToDouble(r.Cups));
        // actual net sales per day (VND, after discount, VAT included; sched.vw_actual_sales_daily, migration 0016)
        var salesByDay = (await conn.QueryAsync(new CommandDefinition(
            "SELECT BusinessDate, NetSales FROM sched.vw_actual_sales_daily WHERE StoreCode = @s AND BusinessDate BETWEEN @d0 AND @d1 AND NetSales IS NOT NULL",
            p, cancellationToken: cancellationToken)))
            .ToDictionary(r => (string)SchedulingValueFormatter.DateToString(r.BusinessDate)!, r => SchedulingValueFormatter.ToDouble(r.NetSales));

        var promotions = (await conn.QueryAsync(new CommandDefinition(
            "SELECT DISTINCT WorkDate, OrderType, ChannelName, ChannelGroup, Description, Kind, Detail FROM sched.vw_promotion_day "
            + "WHERE WorkDate BETWEEN @d0 AND @d1 AND (SiteGroup = N'ALL' OR SiteGroup = @s) ORDER BY WorkDate, OrderType, Description",
            p, cancellationToken: cancellationToken)))
            .Select(r => new BoardPromotionDto
            {
                WorkDate = SchedulingValueFormatter.DateToString(r.WorkDate) ?? "",
                OrderType = (string)r.OrderType,
                Channel = (string)r.ChannelName,
                ChannelGroup = (string)r.ChannelGroup,
                Description = (string?)r.Description ?? "",
                Kind = (string)r.Kind,
                Detail = (string?)r.Detail ?? ""
            }).ToList();

        var col = (await conn.QueryAsync(new CommandDefinition(
            "SELECT WorkDate, LaborCost, PaidHours, Workers FROM sched.vw_actual_labor_cost_daily WHERE StoreCode = @s AND WorkDate BETWEEN @d0 AND @d1",
            p, cancellationToken: cancellationToken))).ToDictionary(r => (string)SchedulingValueFormatter.DateToString(r.WorkDate)!);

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
            if (col.TryGetValue(d, out var cl))
            {
                day.ActualLaborCost = SchedulingValueFormatter.ToDouble(cl.LaborCost);
                day.ActualPaidHours = SchedulingValueFormatter.ToDouble(cl.PaidHours);
                day.Workers = SchedulingValueFormatter.ToInt(cl.Workers);
            }
            var act = actual.Where(a => a.WorkDate == d).ToList();
            day.ActualTc = act.Count == 0 ? null : act.Sum(a => a.Tc);
            day.ActualCups = cupsByDay.TryGetValue(d, out var cu) ? cu : null;
            day.ActualSales = salesByDay.TryGetValue(d, out var sa) ? sa : null;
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
            Promotions = promotions,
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
            "SELECT WeekStart, WeeklyTcph, LaborHours, NsoHours, ForecastTc, TcphTarget, Status, EstLaborCost, EstLaborCostPct, StaffCoveragePct, EstRevenue "
            + "FROM sched.vw_schedule_week "
            + "WHERE StoreCode = @s AND WeekStart BETWEEN @a AND @b", p, cancellationToken: cancellationToken)))
            .ToDictionary(r => Key(r.WeekStart));
        var band = (await conn.QueryAsync(new CommandDefinition(
            "SELECT WeekStart, SUM(TargetHoursMin) AS HMin, SUM(TargetHoursMax) AS HMax, SUM(RegularHours) AS Reg, SUM(TrainingHours) AS Train, "
            // weekday (Mon-Fri) / weekend (Sat-Sun) TC and Regular hours -> TCPH split (NSO / Training outside TCPH; 1900-01-01 was a Monday)
            + "SUM(CASE WHEN DATEDIFF(day, '19000101', WorkDate) % 7 < 5 THEN ForecastTc END) AS WdTc, "
            + "SUM(CASE WHEN DATEDIFF(day, '19000101', WorkDate) % 7 < 5 THEN ISNULL(RegularHours, 0) END) AS WdH, "
            + "SUM(CASE WHEN DATEDIFF(day, '19000101', WorkDate) % 7 >= 5 THEN ForecastTc END) AS WeTc, "
            + "SUM(CASE WHEN DATEDIFF(day, '19000101', WorkDate) % 7 >= 5 THEN ISNULL(RegularHours, 0) END) AS WeH "
            + "FROM sched.vw_schedule_daily "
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

        var col = (await conn.QueryAsync(new CommandDefinition(
            ActualColByWeek + " WHERE StoreCode = @s AND WorkDate BETWEEN @a AND @bEnd GROUP BY StoreCode, " + MondayOf,
            p, cancellationToken: cancellationToken))).ToDictionary(r => Key(r.WeekStart));
        // actual net sales per week (Databricks bills, sched.actual_sales_daily, migration 0016)
        var sales = (await conn.QueryAsync(new CommandDefinition(
            """
            SELECT DATEADD(day, -(DATEDIFF(day, '19000101', BusinessDate) % 7), BusinessDate) AS WeekStart,
                   SUM(NetSales) AS Sales, COUNT(*) AS Days
            FROM sched.vw_actual_sales_daily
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
                FROM sched.vw_engine_forecast_30min
                WHERE store_id = @s AND week_start BETWEEN @a AND @b
                  -- weekly closing days ("Cấu hình cửa hàng") are not forecast days, as in the engine
                  AND NOT EXISTS (SELECT 1 FROM sched.vw_engine_store cs WHERE cs.store_id = vw_engine_forecast_30min.store_id
                      AND N',' + ISNULL(cs.closed_weekdays, N'') + N',' LIKE
                          N'%,' + CAST(DATEDIFF(day, '19000101', vw_engine_forecast_30min.forecast_date) % 7 + 1 AS NVARCHAR(1)) + N',%')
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
            col.TryGetValue(k, out var cl);
            sales.TryGetValue(k, out var sa);
            var scheduled = sc is not null && (string?)sc.Status == "Nháp";
            if (!scheduled && ac is null && fc is null && cl is null && sa is null) continue;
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
                TcphTarget = sc is null ? null : SchedulingValueFormatter.ToDouble(sc.TcphTarget),
                RegularHours = scheduled && bd is not null ? SchedulingValueFormatter.ToDouble(bd.Reg) : null,
                TrainingHours = scheduled && bd is not null ? SchedulingValueFormatter.ToDouble(bd.Train) : null,
                EstLaborCost = scheduled ? SchedulingValueFormatter.ToDouble(sc!.EstLaborCost) : null,
                EstLaborCostPct = scheduled ? SchedulingValueFormatter.ToDouble(sc!.EstLaborCostPct) : null,
                StaffCoveragePct = scheduled ? SchedulingValueFormatter.ToDouble(sc!.StaffCoveragePct) : null,
                EstRevenue = scheduled ? SchedulingValueFormatter.ToDouble(sc!.EstRevenue) : null,
                ActualSales = sa is null ? null : SchedulingValueFormatter.ToDouble(sa.Sales),
                SalesDays = sa is null ? 0 : SchedulingValueFormatter.ToInt(sa.Days),
                ScheduledStores = scheduled ? 1 : 0,
                StoreCount = 1
            };
            t.ScheduledForecastTc = scheduled ? t.ForecastTc : null;
            if (scheduled && bd is not null)
            {
                static double? Ratio(object? tc, object? h) =>
                    SchedulingValueFormatter.ToDouble(h) is double hh && hh > 0 && SchedulingValueFormatter.ToDouble(tc) is double c
                        ? Math.Round(c / hh, 2) : null;
                t.WeekdayTcph = Ratio(bd.WdTc, bd.WdH);
                t.WeekendTcph = Ratio(bd.WeTc, bd.WeH);
            }
            SetActualCol(t, cl);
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

    // Monday of WorkDate (1900-01-01 was a Monday) + weekly COL from attendance (sched.vw_actual_labor_cost_daily, migration 0013)
    private const string MondayOf = "DATEADD(day, -(DATEDIFF(day, '19000101', WorkDate) % 7), WorkDate)";
    private const string ActualColByWeek =
        "SELECT StoreCode, " + MondayOf + " AS WeekStart, SUM(LaborCost) AS LaborCost, SUM(Revenue) AS Revenue, "
        + "COUNT(*) AS Days FROM sched.vw_actual_labor_cost_daily";

    private static void SetActualCol(WeekTrendDto t, dynamic? cl)
    {
        if (cl is null) return;
        t.ActualLaborCost = SchedulingValueFormatter.ToDouble(cl.LaborCost);
        t.ActualLaborRevenue = SchedulingValueFormatter.ToDouble(cl.Revenue);
        t.AttendanceDays = SchedulingValueFormatter.ToInt(cl.Days);
        t.ActualLaborCostPct = t.ActualLaborRevenue is > 0 && t.ActualLaborCost is { } c
            ? Math.Round(100 * c / t.ActualLaborRevenue.Value, 1) : null;
    }

    public const string NoOm = "Chưa phân công OM";
    public const string NoAm = "Chưa phân công AM";

    public async Task<AreaReportDto> GetAreaReportAsync(
        DateOnly weekStart,
        string? operationManager,
        string? areaManager,
        IReadOnlySet<string> allowedStoreCodes,
        bool allStores,
        CancellationToken cancellationToken = default)
    {
        var a = weekStart.AddDays(-49);
        var weeks = Enumerable.Range(0, 8).Select(i => a.AddDays(7 * i).ToString("yyyy-MM-dd")).ToList();
        var report = new AreaReportDto
        {
            WeekStart = weekStart.ToString("yyyy-MM-dd"),
            Weeks = weeks,
            TcphBandPct = _options.TcphBandPct
        };
        static string Key(object? d) => SchedulingValueFormatter.DateToString(d) ?? "";
        static double? D(object? v) => SchedulingValueFormatter.ToDouble(v);
        static int I(object? v) => v is null ? 0 : SchedulingValueFormatter.ToInt(v);

        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);

        var org = (await conn.QueryAsync(new CommandDefinition(
                "SELECT * FROM sched.vw_store_org", cancellationToken: cancellationToken)))
            .Where(r => allStores || allowedStoreCodes.Contains((string)r.StoreCode))
            .ToList();
        string Om(dynamic r) => (string?)r.OperationManager ?? NoOm;
        string Am(dynamic r) => (string?)r.AreaManager ?? NoAm;
        report.Org = org
            .GroupBy(r => (Om(r), Am(r)))
            .Select(g => new AreaOrgOptionDto { OperationManager = g.Key.Item1, AreaManager = g.Key.Item2, StoreCount = g.Count() })
            .OrderBy(o => o.OperationManager == NoOm).ThenBy(o => o.OperationManager)
            .ThenBy(o => o.AreaManager == NoAm).ThenBy(o => o.AreaManager)
            .ToList();

        // no OM given: first assigned OM (opening the page stays fast); "*" = every store of the user
        if (string.IsNullOrEmpty(operationManager))
            operationManager = report.Org.FirstOrDefault()?.OperationManager;
        if (operationManager == "*") operationManager = null;
        report.OperationManager = operationManager;
        var scope = org
            .Where(r => string.IsNullOrEmpty(operationManager) || Om(r) == operationManager)
            .Where(r => string.IsNullOrEmpty(areaManager) || Am(r) == areaManager)
            .ToList();
        var codes = scope.Select(r => (string)r.StoreCode).ToList();
        if (codes.Count == 0) return report;

        var p = new
        {
            c = codes,
            a = a.ToDateTime(TimeOnly.MinValue),
            w = weekStart.ToDateTime(TimeOnly.MinValue),
            wEnd = weekStart.AddDays(6).ToDateTime(TimeOnly.MinValue)
        };
        var sk = (Func<dynamic, string>)(r => $"{(string)r.StoreCode}|{Key(r.WeekStart)}");

        var sched = (await conn.QueryAsync(new CommandDefinition(
                WeekSelect + " WHERE w.StoreCode IN @c AND w.WeekStart BETWEEN @a AND @w", p, cancellationToken: cancellationToken)))
            .ToDictionary(sk);
        var daily = (await conn.QueryAsync(new CommandDefinition(
                """
                SELECT StoreCode, WeekStart, COUNT(*) AS OpenDays, SUM(CAST(TcphInTarget AS INT)) AS DaysIn,
                       SUM(RegularHours) AS Reg, SUM(TrainingHours) AS Train, SUM(TargetHoursMin) AS HMin, SUM(TargetHoursMax) AS HMax,
                       SUM(NeededStaffHours) AS Needed, SUM(MissingStaffHours) AS Missing, SUM(HoursWithoutManager) AS NoMgr
                FROM sched.vw_schedule_daily
                WHERE StoreCode IN @c AND WeekStart BETWEEN @a AND @w AND DayStatus = N'Mở cửa'
                GROUP BY StoreCode, WeekStart
                """, p, cancellationToken: cancellationToken)))
            .ToDictionary(sk);
        var slots = (await conn.QueryAsync(new CommandDefinition(
                "SELECT StoreCode, WeekStart, COUNT(*) AS Slots, SUM(CASE WHEN MissingStaff > 0 THEN 1 ELSE 0 END) AS GapSlots "
                + "FROM sched.vw_schedule_hourly "
                + "WHERE StoreCode IN @c AND WeekStart BETWEEN @a AND @w GROUP BY StoreCode, WeekStart",
                p, cancellationToken: cancellationToken)))
            .ToDictionary(sk);
        var al = (await conn.QueryAsync(new CommandDefinition(
                "SELECT StoreCode, WeekStart, SUM(Hours) AS H FROM sched.vw_schedule_roster "
                + "WHERE StoreCode IN @c AND WeekStart BETWEEN @a AND @w AND DayType = N'Nghỉ phép' GROUP BY StoreCode, WeekStart",
                p, cancellationToken: cancellationToken)))
            .ToDictionary(sk);
        var actual = (await conn.QueryAsync(new CommandDefinition(
                """
                SELECT StoreCode, DATEADD(day, -(DATEDIFF(day, '19000101', BusinessDate) % 7), BusinessDate) AS WeekStart,
                       SUM(Tc) AS Tc, COUNT(DISTINCT BusinessDate) AS Days
                FROM sched.vw_actual_tc_hourly
                WHERE StoreCode IN @c AND BusinessDate BETWEEN @a AND @wEnd
                GROUP BY StoreCode, DATEADD(day, -(DATEDIFF(day, '19000101', BusinessDate) % 7), BusinessDate)
                """, p, cancellationToken: cancellationToken)))
            .ToDictionary(sk);
        var colWeek = (await conn.QueryAsync(new CommandDefinition(
                ActualColByWeek + " WHERE StoreCode IN @c AND WorkDate BETWEEN @a AND @wEnd GROUP BY StoreCode, " + MondayOf,
                p, cancellationToken: cancellationToken)))
            .ToDictionary(sk);
        // forecast of weeks without a schedule: latest run, opening hours of the store only (as the engine does)
        var fcHourly = await conn.QueryAsync(new CommandDefinition(
            """
            WITH f AS (
                SELECT store_id, week_start, hour, tc_p50, created_at,
                       MAX(created_at) OVER (PARTITION BY store_id, week_start) AS latest
                FROM sched.vw_engine_forecast_30min
                WHERE store_id IN @c AND week_start BETWEEN @a AND @w
                  -- weekly closing days ("Cấu hình cửa hàng") are not forecast days, as in the engine
                  AND NOT EXISTS (SELECT 1 FROM sched.vw_engine_store cs WHERE cs.store_id = vw_engine_forecast_30min.store_id
                      AND N',' + ISNULL(cs.closed_weekdays, N'') + N',' LIKE
                          N'%,' + CAST(DATEDIFF(day, '19000101', vw_engine_forecast_30min.forecast_date) % 7 + 1 AS NVARCHAR(1)) + N',%')
            )
            SELECT store_id AS StoreCode, week_start AS WeekStart, hour AS Hour, SUM(tc_p50) AS Tc
            FROM f WHERE created_at = latest
            GROUP BY store_id, week_start, hour
            """, p, cancellationToken: cancellationToken));
        static int? Hour(object? t, bool ceil)
        {
            var v = SchedulingValueFormatter.TimeToString(t);
            if (v is null || !TimeOnly.TryParse(v, out var x)) return null;
            return ceil && x.Minute > 0 ? x.Hour + 1 : x.Hour;
        }
        var openHours = scope.ToDictionary(r => (string)r.StoreCode, r => (o: Hour(r.OpeningTime, false), c: Hour(r.ClosingTime, true)));
        var forecast = new Dictionary<string, double>();
        foreach (var f in fcHourly)
        {
            var (oh, ch) = openHours[(string)f.StoreCode];
            var h = I(f.Hour);
            if ((oh is not null && h < oh) || (ch is not null && h >= ch)) continue;
            string k = sk(f);
            forecast[k] = forecast.GetValueOrDefault(k) + (D(f.Tc) ?? 0);
        }

        static string StatusOf(dynamic? sc) =>
            sc is null ? "Chưa có lịch"
            : (string?)sc.Status != "Nháp" ? "Không xếp được"
            : sc.StaleChangedAt is not null ? "Lịch cũ" : "Có lịch";

        AreaStoreRowDto Build(dynamic st, string week)
        {
            var code = (string)st.StoreCode;
            var k = $"{code}|{week}";
            sched.TryGetValue(k, out var sc);
            daily.TryGetValue(k, out var dy);
            slots.TryGetValue(k, out var sl);
            al.TryGetValue(k, out var lv);
            actual.TryGetValue(k, out var ac);
            colWeek.TryGetValue(k, out var cw);
            var status = StatusOf(sc);
            var ok = status is "Có lịch" or "Lịch cũ";
            var reasons = new List<string>();
            if (st.TcphTarget is null) reasons.Add("Thiếu TCPH target");
            if (st.OpeningTime is null || st.ClosingTime is null) reasons.Add("Thiếu giờ mở cửa");
            if (I(st.EmployeeCount) == 0) reasons.Add("Chưa có nhân viên Active");
            if (!SchedulingValueFormatter.ToBool(st.HasForecast)) reasons.Add("Chưa có forecast");
            var row = new AreaStoreRowDto
            {
                StoreCode = code,
                StoreName = (string?)st.StoreName ?? "",
                OperationManager = Om(st),
                AreaManager = Am(st),
                Region = st.Region,
                ReadyToSchedule = SchedulingValueFormatter.ToBool(st.ReadyToSchedule),
                NotReadyReason = reasons.Count == 0 ? null : string.Join("; ", reasons),
                EmployeeCount = I(st.EmployeeCount),
                Status = status,
                CreatedAt = sc is null ? null : SchedulingValueFormatter.DateTimeToString(sc.CreatedAt),
                CreatedBy = sc?.CreatedBy,
                StaleChangedAt = sc is null ? null : SchedulingValueFormatter.DateTimeToString(sc.StaleChangedAt),
                ManualEdits = sc is null ? 0 : I(sc.ManualEdits),
                ErrorCount = sc is null ? 0 : I(sc.ErrorCount),
                WarningCount = sc is null ? 0 : I(sc.WarningCount),
                ForecastTc = ok ? D(sc!.ForecastTc) : forecast.TryGetValue(k, out var fc) ? Math.Round(fc, 1) : null,
                ActualTc = ac is null ? null : D(ac.Tc),
                ActualDays = ac is null ? 0 : I(ac.Days),
                TcphTarget = sc is not null ? D(sc.TcphTarget) : D(st.TcphTarget)
            };
            if (ok)
            {
                row.LaborHours = D(sc!.LaborHours);
                row.NsoHours = D(sc.NsoHours);
                row.AlHours = lv is null ? 0 : D(lv.H);
                row.Tcph = D(sc.WeeklyTcph);
                row.TcphInTarget = sc.TcphInTarget is null ? null : SchedulingValueFormatter.ToBool(sc.TcphInTarget);
                row.StaffCoveragePct = D(sc.StaffCoveragePct);
                row.ManagerCoveragePct = D(sc.ManagerCoveragePct);
                row.SkillCoveragePct = D(sc.SkillCoveragePct);
                row.EstLaborCost = D(sc.EstLaborCost);
                row.EstRevenue = D(sc.EstRevenue);
                row.EstLaborCostPct = D(sc.EstLaborCostPct);
                row.Slots = sl is null ? 0 : I(sl.Slots);
                row.StaffGapSlots = sl is null ? 0 : I(sl.GapSlots);
                if (dy is not null)
                {
                    row.OpenDays = I(dy.OpenDays);
                    row.DaysInTarget = I(dy.DaysIn);
                    row.RegularHours = D(dy.Reg);
                    row.TrainingHours = D(dy.Train);
                    row.TargetHoursMin = D(dy.HMin);
                    row.TargetHoursMax = D(dy.HMax);
                    row.NeededStaffHours = I(dy.Needed);
                    row.MissingStaffHours = I(dy.Missing);
                    row.HoursWithoutManager = I(dy.NoMgr);
                }
                if (row.LaborHours is > 0 && row.ActualTc is { } act && row.ActualDays >= 7)
                    row.ActualTcph = Math.Round(act / row.LaborHours.Value, 2);
            }
            if (row.TcphTarget is { } t)
            {
                row.TcphMin = Math.Round(t * (1 - _options.TcphBandPct), 2);
                row.TcphMax = Math.Round(t * (1 + _options.TcphBandPct), 2);
            }
            if (cw is not null)
            {
                row.ActualLaborCost = D(cw.LaborCost);
                row.ActualLaborRevenue = D(cw.Revenue);
                row.AttendanceDays = I(cw.Days);
                row.ActualLaborCostPct = row.ActualLaborRevenue is > 0 && row.ActualLaborCost is { } c
                    ? Math.Round(100 * c / row.ActualLaborRevenue.Value, 1) : null;
            }
            return row;
        }

        var byWeek = weeks.ToDictionary(wk => wk, wk => scope.Select(st => Build(st, wk)).ToList());
        report.Stores = byWeek[report.WeekStart]
            .OrderBy(r => r.OperationManager == NoOm).ThenBy(r => r.OperationManager)
            .ThenBy(r => r.AreaManager == NoAm).ThenBy(r => r.AreaManager).ThenBy(r => r.StoreCode)
            .ToList();

        // area trend: totals of the stores; TCPH / target hours only over the scheduled stores
        foreach (var wk in weeks)
        {
            var rows = byWeek[wk];
            var done = rows.Where(r => r.LaborHours is not null).ToList();
            var withFc = rows.Where(r => r.ForecastTc is not null).ToList();
            var withAct = rows.Where(r => r.ActualTc is not null).ToList();
            var t = new WeekTrendDto
            {
                WeekStart = wk,
                StoreCount = rows.Count,
                ScheduledStores = done.Count,
                HasSchedule = done.Count > 0,
                ForecastTc = withFc.Count == 0 ? null : Math.Round(withFc.Sum(r => r.ForecastTc!.Value), 1),
                ActualTc = withAct.Count == 0 ? null : withAct.Sum(r => r.ActualTc!.Value),
                // full week only when every store has 7 days of actual bills
                ActualDays = withAct.Count == rows.Count ? rows.Min(r => r.ActualDays) : 0
            };
            if (done.Count > 0)
            {
                var fc = done.Sum(r => r.ForecastTc ?? 0);
                var labor = done.Sum(r => r.LaborHours ?? 0);
                t.ScheduledForecastTc = Math.Round(fc, 1);
                t.LaborHours = labor;
                t.RegularHours = done.Sum(r => r.RegularHours ?? 0);
                t.TrainingHours = done.Sum(r => r.TrainingHours ?? 0);
                t.NsoHours = done.Sum(r => r.NsoHours ?? 0);
                t.AlHours = done.Sum(r => r.AlHours ?? 0);
                t.TargetHoursMin = done.Sum(r => r.TargetHoursMin ?? 0);
                t.TargetHoursMax = done.Sum(r => r.TargetHoursMax ?? 0);
                t.Tcph = labor > 0 ? Math.Round(fc / labor, 2) : null;
                // forecast-weighted harmonic mean = TC / hours needed at each store's target
                var need = done.Where(r => r.TcphTarget is > 0).Sum(r => (r.ForecastTc ?? 0) / r.TcphTarget!.Value);
                t.TcphTarget = need > 0 ? Math.Round(done.Where(r => r.TcphTarget is > 0).Sum(r => r.ForecastTc ?? 0) / need, 2) : null;
                var cost = done.Where(r => r.EstLaborCost is not null).ToList();
                t.EstLaborCost = cost.Count == 0 ? null : cost.Sum(r => r.EstLaborCost!.Value);
                var rev = cost.Sum(r => r.EstRevenue ?? 0);
                t.EstLaborCostPct = cost.Count == 0 || rev <= 0 ? null : Math.Round(100 * t.EstLaborCost!.Value / rev, 1);
                var needed = done.Sum(r => r.NeededStaffHours);
                t.StaffCoveragePct = needed > 0 ? Math.Round(100.0 * (needed - done.Sum(r => r.MissingStaffHours)) / needed, 1) : null;
                if (done.All(r => r.ActualTc is not null && r.ActualDays >= 7) && labor > 0)
                    t.ActualTcph = Math.Round(done.Sum(r => r.ActualTc!.Value) / labor, 2);
                if (t.TcphTarget is { } tt)
                {
                    t.TcphMin = Math.Round(tt * (1 - _options.TcphBandPct), 2);
                    t.TcphMax = Math.Round(tt * (1 + _options.TcphBandPct), 2);
                }
            }
            var withCol = rows.Where(r => r.ActualLaborCost is not null).ToList();
            if (withCol.Count > 0)
            {
                t.ActualLaborCost = withCol.Sum(r => r.ActualLaborCost!.Value);
                var rv = withCol.Sum(r => r.ActualLaborRevenue ?? 0);
                t.ActualLaborRevenue = rv > 0 ? rv : null;
                t.ActualLaborCostPct = rv > 0 ? Math.Round(100 * t.ActualLaborCost.Value / rv, 1) : null;
                // full week only when every store of the scope has 7 days of attendance
                t.AttendanceDays = withCol.Count == rows.Count ? withCol.Min(r => r.AttendanceDays) : 0;
            }
            report.Trend.Add(t);
        }
        return report;
    }

    public async Task<WorkingTimeReportDto> GetWorkingTimeAsync(
        IReadOnlyList<string> storeCodes,
        int year,
        int month,
        string? employeesOf,
        CancellationToken cancellationToken = default)
    {
        // payroll month M = 26/(M-1) .. 25/M
        var end = new DateOnly(year, month, 25);
        var start = end.AddMonths(-1).AddDays(1);
        var weeks = new List<(DateOnly S, DateOnly E)>();
        for (var d = start; d <= end;)
        {
            var sunday = d.AddDays((7 - ((int)d.DayOfWeek + 6) % 7) - 1);
            var e = sunday < end ? sunday : end;
            weeks.Add((d, e));
            d = e.AddDays(1);
        }
        var report = new WorkingTimeReportDto
        {
            Month = $"{year:0000}-{month:00}",
            PeriodStart = start.ToString("yyyy-MM-dd"),
            PeriodEnd = end.ToString("yyyy-MM-dd"),
            Weeks = weeks.Select(w => new WorkingTimeWeekDto { Start = w.S.ToString("yyyy-MM-dd"), End = w.E.ToString("yyyy-MM-dd") }).ToList()
        };
        if (storeCodes.Count == 0)
            return report;

        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var rows = (await conn.QueryAsync(new CommandDefinition(
            """
            SELECT Source, StoreCode, WorkDate, EmployeeId, EmployeeName, Position, EmploymentType,
                   PaidHours, PaidLeaveHours, WorkHours, OtHours
            FROM sched.vw_working_time_daily
            WHERE StoreCode IN @stores AND WorkDate BETWEEN @a AND @b
            """,
            new { stores = storeCodes, a = start.ToDateTime(TimeOnly.MinValue), b = end.ToDateTime(TimeOnly.MinValue) },
            cancellationToken: cancellationToken)))
            .Select(r => new
            {
                Source = (string)r.Source,
                Store = (string)r.StoreCode,
                Date = DateOnly.FromDateTime((DateTime)r.WorkDate),
                Emp = (string)r.EmployeeId,
                Name = (string?)r.EmployeeName,
                Position = (string?)r.Position,
                Type = (string?)r.EmploymentType,
                Paid = SchedulingValueFormatter.ToDouble(r.PaidHours) ?? 0,
                Leave = SchedulingValueFormatter.ToDouble(r.PaidLeaveHours) ?? 0,
                Work = SchedulingValueFormatter.ToDouble(r.WorkHours) ?? 0,
                Ot = SchedulingValueFormatter.ToDouble(r.OtHours) ?? 0
            })
            .ToList();

        // dates with data per (source, store): a week without any row stays empty (null), not 0
        var covered = rows.GroupBy(r => (r.Source, r.Store)).ToDictionary(g => g.Key, g => g.Select(r => r.Date).ToHashSet());
        WorkingTimeCellsDto? Cells(string source, string store, IEnumerable<dynamic> items)
        {
            if (!covered.TryGetValue((source, store), out var days))
                return null;
            var list = items.Where(i => i.Source == source).ToList();
            return new WorkingTimeCellsDto
            {
                PaidHours = Math.Round(list.Sum(i => (double)i.Paid), 2),
                PaidLeaveHours = Math.Round(list.Sum(i => (double)i.Leave), 2),
                WorkHours = Math.Round(list.Sum(i => (double)i.Work), 2),
                OtHours = Math.Round(list.Sum(i => (double)i.Ot), 2),
                CoveredDays = days.Count,
                WeekPaidHours = weeks.Select(w => days.Any(d => d >= w.S && d <= w.E)
                    ? (double?)Math.Round(list.Where(i => (DateOnly)i.Date >= w.S && (DateOnly)i.Date <= w.E).Sum(i => (double)i.Paid), 2)
                    : null).ToList()
            };
        }

        if (employeesOf is null)
        {
            foreach (var code in storeCodes)
            {
                var items = rows.Where(r => r.Store == code).Cast<dynamic>().ToList();
                report.Rows.Add(new WorkingTimeRowDto { StoreCode = code, Plan = Cells("Lịch", code, items), Actual = Cells("Chấm công", code, items) });
            }
            return report;
        }

        // labor group + home store of each employee (groups of the report: borrowed staff = Hỗ trợ)
        var empIds = rows.Where(r => r.Store == employeesOf).Select(r => r.Emp).Distinct().ToList();
        var empInfo = empIds.Count == 0 ? new Dictionary<string, (string? Group, string? Home)>() :
            (await conn.QueryAsync(new CommandDefinition(
                "SELECT EmployeeId, StoreCode, LaborGroup FROM sched.vw_input_employees WHERE EmployeeId IN @ids",
                new { ids = empIds }, cancellationToken: cancellationToken)))
            .GroupBy(r => (string)r.EmployeeId)
            .ToDictionary(g => g.Key, g => (Group: (string?)g.First().LaborGroup, Home: (string?)g.First().StoreCode));

        foreach (var g in rows.Where(r => r.Store == employeesOf).GroupBy(r => r.Emp))
        {
            var items = g.Cast<dynamic>().ToList();
            // name / position: the schedule's (vị trí của platform) first, else the attendance file's
            var info = g.OrderBy(r => r.Source == "Lịch" ? 0 : 1).First();
            report.Rows.Add(new WorkingTimeRowDto
            {
                StoreCode = employeesOf,
                EmployeeId = g.Key,
                EmployeeName = info.Name,
                Position = info.Position,
                EmploymentType = info.Type,
                LaborGroup = empInfo.TryGetValue(g.Key, out var ei) ? ei.Group : null,
                HomeStore = empInfo.TryGetValue(g.Key, out var eh) ? eh.Home : null,
                Plan = Cells("Lịch", employeesOf, items),
                Actual = Cells("Chấm công", employeesOf, items)
            });
        }
        report.Rows = report.Rows
            .OrderByDescending(r => (r.Actual?.PaidHours ?? 0) + (r.Plan?.PaidHours ?? 0) > 0)
            .ThenBy(r => r.EmploymentType == "FT" ? 0 : 1)
            .ThenBy(r => r.EmployeeName)
            .ToList();
        return report;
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
        LaborHourlyCost = SchedulingValueFormatter.ToDouble(r.LaborHourlyCost),
        LaborRateFrom = SchedulingValueFormatter.DateToString(r.LaborRateFrom),
        ManualEdits = SchedulingValueFormatter.ToInt(r.ManualEdits),
        DemandMethod = MethodOr((object?)r.DemandMethod, "tcph"),
        CpchTarget = SchedulingValueFormatter.ToDouble(r.CpchTarget),
        StoreIsb = SchedulingValueFormatter.ToDouble(r.StoreIsb),
        BaselineCpch = SchedulingValueFormatter.ToDouble(r.BaselineCpch),
        PlanPriority = (string?)r.PlanPriority,
        BaselineWeeklyHours = SchedulingValueFormatter.ToDouble(r.BaselineWeeklyHours),
        BaselinePeriods = r.BaselinePeriods is null ? null : (string)r.BaselinePeriods,
        WeeklyCpch = SchedulingValueFormatter.ToDouble(r.WeeklyCpch),
        CpchInTarget = r.CpchInTarget is null ? null : SchedulingValueFormatter.ToBool(r.CpchInTarget),
        ForecastCups = SchedulingValueFormatter.ToDouble(r.ForecastCups),
        CupPerTcWindowEnd = SchedulingValueFormatter.DateToString(r.CupPerTcWindowEnd)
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
        EstLaborCostPct = SchedulingValueFormatter.ToDouble(r.EstLaborCostPct),
        ForecastCups = SchedulingValueFormatter.ToDouble(r.ForecastCups),
        Cpch = SchedulingValueFormatter.ToDouble(r.Cpch),
        CpchInTarget = r.CpchInTarget is null ? null : SchedulingValueFormatter.ToBool(r.CpchInTarget),
        CpchHoursMin = SchedulingValueFormatter.ToDouble(r.CpchHoursMin),
        CpchHoursMax = SchedulingValueFormatter.ToDouble(r.CpchHoursMax)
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
        StationPlan = r.StationPlan,
        ActivityType = r.ActivityType,
        ActivityHours = SchedulingValueFormatter.ToDouble(r.ActivityHours),
        ActivityStart = SchedulingValueFormatter.TimeToString(r.ActivityStart),
        ActivityEnd = SchedulingValueFormatter.TimeToString(r.ActivityEnd),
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

    private static string MethodOr(object? value, string fallback)
    {
        var text = value is null or DBNull ? null : Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture);
        return string.IsNullOrWhiteSpace(text) ? fallback : text.Trim().ToLowerInvariant();
    }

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
        FinishedAt = SchedulingValueFormatter.DateTimeToString(r.FinishedAt),
        DemandMethod = MethodOr((object?)r.DemandMethod, "tcph")
    };

    public async Task<StoreReportDto> GetStoreReportAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default)
    {
        // payroll year: period "tháng 1" = 26/12 -> 25/01; the week belongs to the period holding its Thursday
        var thu = weekStart.AddDays(3);
        var periodStart = thu.Day >= 26 ? new DateOnly(thu.Year, thu.Month, 26) : new DateOnly(thu.Year, thu.Month, 26).AddMonths(-1);
        var periodYear = periodStart.AddMonths(1).Year;
        return await BuildStoreReportAsync(storeCode, weekStart, new DateOnly(periodYear - 1, 12, 26), weekStart.AddDays(20), cancellationToken);
    }

    /// <summary>Daily facts of one store for [start, end]; weekStart picks the CPCH target, labor rate and cup per TC window.</summary>
    private async Task<StoreReportDto> BuildStoreReportAsync(
        string storeCode,
        DateOnly weekStart,
        DateOnly start,
        DateOnly end,
        CancellationToken cancellationToken)
    {
        // read from the 1st of the start month: SAP cost of that month is spread over all its days
        var p = new
        {
            s = storeCode,
            w = weekStart.ToDateTime(TimeOnly.MinValue),
            a = new DateOnly(start.Year, start.Month, 1).ToDateTime(TimeOnly.MinValue),
            b = end.ToDateTime(TimeOnly.MinValue)
        };
        static string Key(object? d) => SchedulingValueFormatter.DateToString(d) ?? "";
        static double? D(object? v) => SchedulingValueFormatter.ToDouble(v);

        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);

        var store = await conn.QuerySingleOrDefaultAsync(new CommandDefinition(
            "SELECT StoreName, OpeningTime, ClosingTime FROM sched.vw_store_list WHERE StoreCode = @s", p, cancellationToken: cancellationToken));
        var target = await conn.ExecuteScalarAsync<decimal?>(new CommandDefinition(
            "SELECT TOP 1 CpchTarget FROM sched.ScheduleWeeks WHERE StoreCode = @s AND CpchTarget IS NOT NULL "
            + "ORDER BY ABS(DATEDIFF(day, WeekStart, @w)), WeekStart DESC", p, cancellationToken: cancellationToken));
        var rate = await conn.QuerySingleOrDefaultAsync(new CommandDefinition(
            "SELECT TOP 1 HourlyCost, AvgTicket FROM sched.labor_cost_rate WHERE StoreCode = @s "
            + "ORDER BY CASE WHEN EffectiveFrom <= @w THEN 0 ELSE 1 END, CASE WHEN EffectiveFrom <= @w THEN EffectiveFrom END DESC, EffectiveFrom",
            p, cancellationToken: cancellationToken));
        double? avgTicket = rate is null ? null : D(rate.AvgTicket);

        var days = new SortedDictionary<string, StoreReportDayDto>(StringComparer.Ordinal);
        StoreReportDayDto Day(string k)
        {
            if (!days.TryGetValue(k, out var d))
                days[k] = d = new StoreReportDayDto { Date = k };
            return d;
        }

        // stored schedules (only the schedule in use: "Nháp")
        foreach (var r in await conn.QueryAsync(new CommandDefinition(
            """
            SELECT d.WorkDate, d.ForecastTc, d.ForecastCups, d.EstRevenue, d.RegularHours, d.TrainingHours, d.NsoHours, d.EstLaborCost
            FROM sched.vw_schedule_daily d
            WHERE d.StoreCode = @s AND d.WorkDate BETWEEN @a AND @b
            """, p, cancellationToken: cancellationToken)))
        {
            var d = Day(Key(r.WorkDate));
            d.ForecastTc = D(r.ForecastTc);
            d.ForecastCups = D(r.ForecastCups);
            d.ForecastSales = D(r.EstRevenue);
            d.ScheduleRegularHours = D(r.RegularHours) ?? 0;
            d.ScheduleHours = (D(r.RegularHours) ?? 0) + (D(r.TrainingHours) ?? 0) + (D(r.NsoHours) ?? 0);
            d.ScheduleCost = D(r.EstLaborCost);
        }

        // forecast of days without a stored schedule: latest run per week, opening hours only, x cup per TC of the
        // snapshot before the week (store x channel x weekday x hour), as the engine does (hourly here, not 30 min)
        static int? Hour(object? t, bool ceil)
        {
            var v = SchedulingValueFormatter.TimeToString(t);
            if (v is null || !TimeOnly.TryParse(v, out var x)) return null;
            return ceil && x.Minute > 0 ? x.Hour + 1 : x.Hour;
        }
        int? oh = store is null ? null : Hour(store.OpeningTime, false);
        int? ch = store is null ? null : Hour(store.ClosingTime, true);
        if (ch is 0) ch = 24;
        var fc = (await conn.QueryAsync(new CommandDefinition(
            """
            WITH f AS (
                SELECT week_start, forecast_date, hour, tc_dine_in, tc_delivery, tc_p50, created_at,
                       MAX(created_at) OVER (PARTITION BY week_start) AS latest
                FROM sched.vw_engine_forecast_30min
                WHERE store_id = @s AND forecast_date BETWEEN @a AND @b
                  AND NOT EXISTS (SELECT 1 FROM sched.vw_engine_store cs WHERE cs.store_id = vw_engine_forecast_30min.store_id
                      AND N',' + ISNULL(cs.closed_weekdays, N'') + N',' LIKE
                          N'%,' + CAST(DATEDIFF(day, '19000101', vw_engine_forecast_30min.forecast_date) % 7 + 1 AS NVARCHAR(1)) + N',%')
            )
            SELECT week_start AS WeekStart, forecast_date AS ForecastDate, hour AS Hour,
                   tc_dine_in AS TcIn, tc_delivery AS TcDel, tc_p50 AS Tc
            FROM f
            WHERE created_at = latest AND (@oh IS NULL OR hour >= @oh) AND (@ch IS NULL OR hour < @ch)
            """, new { p.s, p.a, p.b, oh, ch }, cancellationToken: cancellationToken)))
            .Where(r => !days.TryGetValue(Key(r.ForecastDate), out StoreReportDayDto? x) || x.ForecastTc is null)
            .ToList();
        var cupMaps = new Dictionary<string, Dictionary<(string, int, int), double>>();
        foreach (var wk in fc.Select(r => Key(r.WeekStart)).Distinct())
        {
            var window = await conn.ExecuteScalarAsync<DateTime?>(new CommandDefinition(
                "SELECT MAX(WindowEnd) FROM sched.vw_engine_cup_per_tc WHERE StoreCode = @s AND WindowEnd < @w",
                new { s = storeCode, w = DateTime.Parse(wk, System.Globalization.CultureInfo.InvariantCulture) },
                cancellationToken: cancellationToken))
                ?? await conn.ExecuteScalarAsync<DateTime?>(new CommandDefinition(
                    "SELECT MIN(WindowEnd) FROM sched.vw_engine_cup_per_tc WHERE StoreCode = @s",
                    new { s = storeCode }, cancellationToken: cancellationToken));
            var map = new Dictionary<(string, int, int), double>();
            if (window is not null)
                foreach (var r in await conn.QueryAsync(new CommandDefinition(
                    "SELECT Channel, Weekday, Hour, CupPerTc FROM sched.vw_engine_cup_per_tc WHERE StoreCode = @s AND WindowEnd = @e",
                    new { s = storeCode, e = window.Value }, cancellationToken: cancellationToken)))
                    map[((string)r.Channel, Convert.ToInt32(r.Weekday), Convert.ToInt32(r.Hour))] = Convert.ToDouble(r.CupPerTc);
            cupMaps[wk] = map;
        }
        foreach (var g in fc.GroupBy(r => Key(r.ForecastDate)))
        {
            var d = Day(g.Key);
            double tc = 0, cups = 0;
            var hasCups = true;
            foreach (var r in g)
            {
                var day = DateOnly.Parse(g.Key, System.Globalization.CultureInfo.InvariantCulture);
                var weekday = day.DayOfWeek == DayOfWeek.Sunday ? 7 : (int)day.DayOfWeek;
                int h = Convert.ToInt32(r.Hour);
                double tin = D(r.TcIn) ?? 0, tdel = D(r.TcDel) ?? 0;
                tc += D(r.Tc) ?? tin + tdel;
                var map = cupMaps[Key(r.WeekStart)];
                if (map.TryGetValue(("INSTORE", weekday, h), out var cin) && map.TryGetValue(("DELIVERY", weekday, h), out var cdel))
                    cups += tin * cin + tdel * cdel;
                else if (tin + tdel > 0)
                    hasCups = false;
            }
            d.ForecastTc = Math.Round(tc, 1);
            d.ForecastCups = hasCups ? Math.Round(cups, 1) : null;
            d.ForecastSales = avgTicket is { } t ? Math.Round(tc * t) : null;
        }

        foreach (var r in await conn.QueryAsync(new CommandDefinition(
            "SELECT BusinessDate, Bills, Cups, NetSalesExclVat FROM sched.actual_sales_daily WHERE StoreCode = @s AND BusinessDate BETWEEN @a AND @b",
            p, cancellationToken: cancellationToken)))
        {
            var d = Day(Key(r.BusinessDate));
            d.ActualTc = D(r.Bills);
            d.ActualCups = D(r.Cups);
            // excl. VAT, as SAP revenue (TK 511) and the forecast (TC x AvgTicket = SAP revenue / bills): COL % comparable with FIN
            d.ActualSales = D(r.NetSalesExclVat);
        }
        foreach (var r in await conn.QueryAsync(new CommandDefinition(
            "SELECT WorkDate, ActualHours, LaborCost FROM sched.vw_actual_labor_cost_daily WHERE StoreCode = @s AND WorkDate BETWEEN @a AND @b",
            p, cancellationToken: cancellationToken)))
        {
            var d = Day(Key(r.WorkDate));
            d.AttendanceHours = D(r.ActualHours);
            d.AttendanceCost = D(r.LaborCost);
        }

        // SAP labor cost (641170*, as FIN) of months before the current one (Vietnam time), spread over every day of the
        // month by labor hours (chấm công, else schedule Regular; a day without hours counts the month's average day, so a
        // month with a few attendance days does not pile its cost on them), else by actual sales, else evenly [18-Dec-2026]
        var vnToday = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
        var currentMonth = new DateOnly(vnToday.Year, vnToday.Month, 1);
        foreach (var r in await conn.QueryAsync(new CommandDefinition(
            "SELECT MonthStart, LaborCost FROM sched.vw_sap_labor_cost_monthly WHERE StoreCode = @s AND MonthStart BETWEEN @a AND @b",
            p, cancellationToken: cancellationToken)))
        {
            var m0 = DateOnly.FromDateTime((DateTime)r.MonthStart);
            if (m0 >= currentMonth || D(r.LaborCost) is not double cost) continue;
            var month = Enumerable.Range(0, m0.AddMonths(1).DayNumber - m0.DayNumber)
                .Select(i => Day(m0.AddDays(i).ToString("yyyy-MM-dd"))).ToList();
            static double? Hours(StoreReportDayDto d) => d.AttendanceHours ?? d.ScheduleRegularHours;
            var withHours = month.Where(d => Hours(d) is > 0).ToList();
            var avgHours = withHours.Count == 0 ? 0 : withHours.Average(d => Hours(d)!.Value);
            var withSales = month.Where(d => d.ActualSales is > 0).ToList();
            var avgSales = withSales.Count == 0 ? 0 : withSales.Average(d => d.ActualSales!.Value);
            double W(StoreReportDayDto d, int mode) => mode switch
            {
                0 => Hours(d) ?? avgHours,
                1 => d.ActualSales ?? avgSales,
                _ => 1
            };
            var mode = avgHours > 0 ? 0 : avgSales > 0 ? 1 : 2;
            var total = month.Sum(d => W(d, mode));
            foreach (var d in month)
                d.SapCost = Math.Round(cost * W(d, mode) / total);
        }
        var rangeStart = start.ToString("yyyy-MM-dd");
        var rangeEnd = end.ToString("yyyy-MM-dd");
        foreach (var k in days.Keys.Where(k => string.CompareOrdinal(k, rangeStart) < 0 || string.CompareOrdinal(k, rangeEnd) > 0).ToList())
            days.Remove(k);

        return new StoreReportDto
        {
            StoreCode = storeCode,
            StoreName = store is null ? null : (string?)store.StoreName,
            WeekStart = weekStart.ToString("yyyy-MM-dd"),
            RangeStart = start.ToString("yyyy-MM-dd"),
            RangeEnd = end.ToString("yyyy-MM-dd"),
            CpchTarget = target is null ? null : (double)target.Value,
            HourlyCost = rate is null ? null : D(rate.HourlyCost),
            AvgTicket = avgTicket,
            Days = days.Values.ToList()
        };
    }

    public async Task<PilotReportDto> GetPilotReportAsync(
        IReadOnlyList<string> storeCodes,
        DateOnly from,
        DateOnly to,
        CancellationToken cancellationToken = default)
    {
        var result = new PilotReportDto
        {
            From = from.ToString("yyyy-MM-dd"),
            To = to.ToString("yyyy-MM-dd"),
            Reasons = (await ListEditReasonsAsync(cancellationToken)).ToList()
        };
        var p = new
        {
            stores = storeCodes,
            a = from.ToDateTime(TimeOnly.MinValue),
            b = to.ToDateTime(TimeOnly.MinValue),
            // baseline COL: the 12 calendar months before the month of the first pilot week
            ba = new DateOnly(from.Year, from.Month, 1).AddMonths(-12).ToDateTime(TimeOnly.MinValue),
            bb = new DateOnly(from.Year, from.Month, 1).ToDateTime(TimeOnly.MinValue)
        };
        await using var conn = Connect();
        await conn.OpenAsync(cancellationToken);
        var weeks = (await conn.QueryAsync(new CommandDefinition(
            "SELECT StoreCode, WeekStart, CreatedAt, CreatedBy FROM sched.ScheduleWeeks WHERE StoreCode IN @stores AND WeekStart BETWEEN @a AND @b",
            p, cancellationToken: cancellationToken))).ToList();
        var work = (await conn.QueryAsync(new CommandDefinition(
            "SELECT StoreCode, WeekStart, COUNT(*) AS N FROM sched.ScheduleRoster WHERE StoreCode IN @stores AND WeekStart BETWEEN @a AND @b "
            + "AND DayType = N'Làm' GROUP BY StoreCode, WeekStart", p, cancellationToken: cancellationToken))).ToList();
        var log = (await conn.QueryAsync(new CommandDefinition(
            "SELECT Id, StoreCode, WeekStart, WorkDate, EmployeeId, Action, OldValue, NewValue, ReasonCode, EditedAt FROM sched.schedule_edit_log "
            + "WHERE StoreCode IN @stores AND WeekStart BETWEEN @a AND @b ORDER BY Id", p, cancellationToken: cancellationToken))).ToList();
        var requests = (await conn.QueryAsync(new CommandDefinition(
            "SELECT StoreCode, WeekStart, COUNT(*) AS N, SUM(CASE WHEN Status = N'Pending' THEN 1 ELSE 0 END) AS Pending "
            + "FROM sched.schedule_edit_request WHERE StoreCode IN @stores AND WeekStart BETWEEN @a AND @b GROUP BY StoreCode, WeekStart",
            p, cancellationToken: cancellationToken))).ToList();
        var sap = (await conn.QueryAsync(new CommandDefinition(
            "SELECT StoreCode, SUM(LaborCost) AS Cost, SUM(Revenue) AS Revenue FROM sched.sap_labor_cost_monthly "
            + "WHERE StoreCode IN @stores AND MonthStart >= @ba AND MonthStart < @bb AND Revenue > 0 GROUP BY StoreCode",
            p, cancellationToken: cancellationToken))).ToList();

        static string K(object? s, object? w) => $"{s}|{SchedulingValueFormatter.DateToString(w)}";
        foreach (var store in storeCodes)
        {
            var report = await BuildStoreReportAsync(store, to, from, to.AddDays(6), cancellationToken);
            var s = new PilotStoreDto
            {
                StoreCode = store,
                StoreName = report.StoreName,
                CpchTarget = report.CpchTarget,
                Days = report.Days,
                BaselineFrom = DateOnly.FromDateTime(p.ba).ToString("yyyy-MM-dd"),
                BaselineTo = DateOnly.FromDateTime(p.bb).AddDays(-1).ToString("yyyy-MM-dd")
            };
            var b = sap.FirstOrDefault(x => string.Equals((string)x.StoreCode, store, StringComparison.OrdinalIgnoreCase));
            if (b is not null && b.Revenue is decimal rev && rev > 0)
                s.BaselineColPct = Math.Round((double)((decimal)b.Cost / rev * 100m), 2);
            for (var w = from; w <= to; w = w.AddDays(7))
            {
                var key = $"{store}|{w:yyyy-MM-dd}";
                var sw = weeks.FirstOrDefault(x => string.Equals(K(x.StoreCode, x.WeekStart), key, StringComparison.OrdinalIgnoreCase));
                var wk = new PilotWeekDto
                {
                    WeekStart = w.ToString("yyyy-MM-dd"),
                    HasSchedule = sw is not null,
                    CreatedAt = sw?.CreatedAt is DateTime c ? c.ToString("yyyy-MM-dd HH:mm") : null,
                    CreatedBy = sw?.CreatedBy,
                    WorkShifts = (int?)work.FirstOrDefault(x => string.Equals(K(x.StoreCode, x.WeekStart), key, StringComparison.OrdinalIgnoreCase))?.N ?? 0
                };
                var rq = requests.FirstOrDefault(x => string.Equals(K(x.StoreCode, x.WeekStart), key, StringComparison.OrdinalIgnoreCase));
                if (rq is not null) { wk.Requests = (int)rq.N; wk.PendingRequests = (int)rq.Pending; }
                var rows = log.Where(x => string.Equals(K(x.StoreCode, x.WeekStart), key, StringComparison.OrdinalIgnoreCase)).ToList();
                wk.UpdatedShifts = rows.Where(x => (string)x.Action == "update").Select(x => $"{x.EmployeeId}|{x.WorkDate:yyyy-MM-dd}").Distinct().Count();
                // hand edits per employee-day: first OldValue = the shift before the SM touched it, last NewValue / reason = now
                var reasons = new Dictionary<string, PilotReasonCountDto>();
                foreach (var g in rows.Where(x => (string)x.Action is "set" or "off").GroupBy(x => $"{x.EmployeeId}|{x.WorkDate:yyyy-MM-dd}"))
                {
                    var first = g.First();
                    var last = g.Last();
                    var delta = ShiftSpan((string?)last.NewValue) - ShiftSpan((string?)first.OldValue);
                    wk.EditedShifts++;
                    wk.EditHoursDelta += delta;
                    if (delta > 0) wk.EditHoursAdded += delta; else wk.EditHoursRemoved -= delta;
                    if (((DateTime)last.EditedAt).Date >= ((DateTime)last.WorkDate).Date) wk.SameDayEdits++;
                    var code = (string?)last.ReasonCode ?? "";
                    if (!reasons.TryGetValue(code, out var rc)) reasons[code] = rc = new PilotReasonCountDto { Code = code };
                    rc.Shifts++;
                    rc.HoursDelta += delta;
                }
                wk.Reasons = reasons.Values.OrderByDescending(x => x.Shifts).ToList();
                s.Weeks.Add(wk);
            }
            result.Stores.Add(s);
        }
        return result;
    }

    /// <summary>Hours of a logged shift value "HH:mm-HH:mm" (overnight wraps); OFF / "—" / anything else = 0.</summary>
    private static double ShiftSpan(string? v)
    {
        if (string.IsNullOrWhiteSpace(v)) return 0;
        var parts = v.Trim().Split('-');
        if (parts.Length != 2 || !TimeOnly.TryParseExact(parts[0].Trim(), "HH:mm", out var a)
            || !TimeOnly.TryParseExact(parts[1].Trim(), "HH:mm", out var b)) return 0;
        var h = (b.ToTimeSpan() - a.ToTimeSpan()).TotalHours;
        return h <= 0 ? h + 24 : h;
    }

    private static SlotCoverageDto MapSlot(dynamic r) => new()
    {
        WorkDate = SchedulingValueFormatter.DateToString(r.WorkDate) ?? "",
        Weekday = r.Weekday ?? "",
        SlotStartMin = SchedulingValueFormatter.ToInt(r.SlotStartMin),
        TimeSlot = r.TimeSlot ?? "",
        ForecastTc = SchedulingValueFormatter.ToDouble(r.ForecastTc) ?? 0,
        ForecastTcInstore = SchedulingValueFormatter.ToDouble(r.ForecastTcInstore),
        ForecastTcDelivery = SchedulingValueFormatter.ToDouble(r.ForecastTcDelivery),
        CupPerTcInstore = SchedulingValueFormatter.ToDouble(r.CupPerTcInstore),
        CupPerTcDelivery = SchedulingValueFormatter.ToDouble(r.CupPerTcDelivery),
        ForecastCups = SchedulingValueFormatter.ToDouble(r.ForecastCups),
        LaborHours = SchedulingValueFormatter.ToDouble(r.LaborHours),
        NeededStaff = SchedulingValueFormatter.ToInt(r.NeededStaff),
        ScheduledStaff = SchedulingValueFormatter.ToInt(r.ScheduledStaff),
        ManagersOnDuty = SchedulingValueFormatter.ToInt(r.ManagersOnDuty),
        MissingStaff = SchedulingValueFormatter.ToInt(r.MissingStaff),
        Status = r.Status ?? "",
        IsPeak = SchedulingValueFormatter.ToBool(r.IsPeak)
    };
}