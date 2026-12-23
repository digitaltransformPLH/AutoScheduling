namespace WorkforcePlanning.Application.DTOs;

public class SchedulingMetaDto
{
    public int DataVersion { get; set; }
    public string? BuiltAt { get; set; }
    public string Source { get; set; } = "sched";
    public bool BackTest { get; set; }
    public string? AvailabilityWeek { get; set; }
}

public class SchedulingEnvelope<T>
{
    public T Data { get; set; } = default!;
    public SchedulingMetaDto Meta { get; set; } = new();
}

public class SchedulingStoreItemDto
{
    public string StoreCode { get; set; } = string.Empty;
    public string StoreName { get; set; } = string.Empty;
    public string? OpeningTime { get; set; }
    public string? ClosingTime { get; set; }
    public double? TcphTarget { get; set; }
    public int EmployeeCount { get; set; }
    public bool HasForecast { get; set; }
    public bool ReadyToSchedule { get; set; }
    public int ScheduledWeeks { get; set; }
}

public class ForecastWeekDto
{
    public string WeekStart { get; set; } = string.Empty;
    public int StoreCount { get; set; }
    public string? CreatedAt { get; set; }
    public string? MethodVersion { get; set; }
}

public class ScheduleWeekDto
{
    public string StoreCode { get; set; } = string.Empty;
    public string WeekStart { get; set; } = string.Empty;
    public string WeekEnd { get; set; } = string.Empty;
    public string? StoreName { get; set; }
    public string? OpeningTime { get; set; }
    public string? ClosingTime { get; set; }
    public string Status { get; set; } = string.Empty;
    public string? Assessment { get; set; }
    public double? TcphTarget { get; set; }
    public double? WeeklyTcph { get; set; }
    public bool? TcphInTarget { get; set; }
    public double? ForecastTc { get; set; }
    public double? LaborHours { get; set; }
    public double? NsoHours { get; set; }
    public double? StaffCoveragePct { get; set; }
    public double? ManagerCoveragePct { get; set; }
    public int EmployeeCount { get; set; }
    public int ErrorCount { get; set; }
    public int WarningCount { get; set; }
    public string? AvailabilityWeek { get; set; }
    public int? RunId { get; set; }
    public string? Note { get; set; }
    public string CreatedAt { get; set; } = string.Empty;
    public string CreatedBy { get; set; } = string.Empty;
    public string? RunStatus { get; set; }
    public string? RunFinishedAt { get; set; }
    /// <summary>% mandatory station-hours with a level-3 employee (Proficiency Chart); null = not checked.</summary>
    public double? SkillCoveragePct { get; set; }
    /// <summary>TCPH band = target x [1 - pct, 1 + pct] (Scheduling:TcphBandPct, chain-wide).</summary>
    public double? TcphMin { get; set; }
    public double? TcphMax { get; set; }
    /// <summary>A secondment of this store-week changed after the roster was made: re-run needed.</summary>
    public bool IsStale { get; set; }
    public string? StaleChangedAt { get; set; }
    /// <summary>Why the schedule is stale (sched.vw_schedule_stale_detail): "Nguyễn A · Lịch bận 09/12: bận 07:00–12:00", newest first.</summary>
    public List<string> StaleReasons { get; set; } = new();
    /// <summary>Estimated labor cost (VND) from SAP monthly averages: FT/manager per day worked + PT hours x rate; null = no rate.</summary>
    public double? EstLaborCost { get; set; }
    public double? EstFtCost { get; set; }
    public double? EstPtCost { get; set; }
    /// <summary>Forecast TC x average ticket (VND).</summary>
    public double? EstRevenue { get; set; }
    public double? EstLaborCostPct { get; set; }
    /// <summary>COL hourly rate (VND / paid hour, sched.labor_cost_rate.HourlyCost) in force for the week; null = no rate / old split.</summary>
    public double? LaborHourlyCost { get; set; }
    /// <summary>yyyy-MM-dd. EffectiveFrom of that rate.</summary>
    public string? LaborRateFrom { get; set; }
    /// <summary>Days edited by hand (lost when the engine re-runs the week).</summary>
    public int ManualEdits { get; set; }
    /// <summary>Demand method stored on this schedule: cpch or tcph (null in the DB is TCPH).</summary>
    public string DemandMethod { get; set; } = "tcph";
    public double? CpchTarget { get; set; }
    public double? StoreIsb { get; set; }
    /// <summary>Total cups / attendance hours of the latest 3 payroll periods before the week (null = no attendance).</summary>
    public double? BaselineCpch { get; set; }
    /// <summary>target (band first) / coverage (enough people every slot); null = made before the choice existed (coverage).</summary>
    public string? PlanPriority { get; set; }
    /// <summary>Attendance hours of those periods as a weekly average.</summary>
    public double? BaselineWeeklyHours { get; set; }
    public string? BaselinePeriods { get; set; }
    public double? WeeklyCpch { get; set; }
    public bool? CpchInTarget { get; set; }
    public double? ForecastCups { get; set; }
    /// <summary>yyyy-MM-dd. Last day of the cup-per-TC snapshot used when the schedule was created.</summary>
    public string? CupPerTcWindowEnd { get; set; }
    /// <summary>CPCH band = target x [1 - pct, 1 + pct] (Scheduling:CpchBandPct).</summary>
    public double? CpchMin { get; set; }
    public double? CpchMax { get; set; }
    /// <summary>No schedule yet: forecast, target, needed staff and employees only (roster days have an empty DayType).</summary>
    public bool IsPreview { get; set; }
}

public class DaySummaryDto
{
    public string WorkDate { get; set; } = string.Empty;
    public string Weekday { get; set; } = string.Empty;
    public string DayStatus { get; set; } = string.Empty;
    public double? ForecastTc { get; set; }
    public double? RegularHours { get; set; }
    public double? TrainingHours { get; set; }
    public double? NsoHours { get; set; }
    public double? Tcph { get; set; }
    public double? TcphInclNso { get; set; }
    public bool? TcphInTarget { get; set; }
    public double? TargetHoursMin { get; set; }
    public double? TargetHoursMax { get; set; }
    public int? NeededStaffHours { get; set; }
    public int? ScheduledStaffHours { get; set; }
    public int? MissingStaffHours { get; set; }
    public int? HoursWithoutManager { get; set; }
    public int? Openers { get; set; }
    public int? Closers { get; set; }
    /// <summary>Estimated labor cost (VND) from SAP monthly averages: FT/manager per day worked + PT hours x rate; null = no rate.</summary>
    public double? EstLaborCost { get; set; }
    public double? EstFtCost { get; set; }
    public double? EstPtCost { get; set; }
    /// <summary>Forecast TC x average ticket (VND).</summary>
    public double? EstRevenue { get; set; }
    public double? EstLaborCostPct { get; set; }
    public double? ForecastCups { get; set; }
    public double? Cpch { get; set; }
    public bool? CpchInTarget { get; set; }
    public double? CpchHoursMin { get; set; }
    public double? CpchHoursMax { get; set; }
}

public class HourCoverageDto
{
    public string WorkDate { get; set; } = string.Empty;
    public string Weekday { get; set; } = string.Empty;
    public int Slot { get; set; }
    public string TimeSlot { get; set; } = string.Empty;
    public double ForecastTc { get; set; }
    public bool IsPeakHour { get; set; }
    public int NeededStaff { get; set; }
    public int ScheduledStaff { get; set; }
    public int ManagersOnDuty { get; set; }
    public int MissingStaff { get; set; }
    public string Status { get; set; } = string.Empty;
    /// <summary>Mandatory stations without a level-3 employee this hour, e.g. "Cashier lv1, Topping lv2".</summary>
    public string? SkillNote { get; set; }
}

/// <summary>One 30-minute coverage row (sched.vw_schedule_slot).</summary>
public class SlotCoverageDto
{
    public string WorkDate { get; set; } = string.Empty;
    public string Weekday { get; set; } = string.Empty;
    public int SlotStartMin { get; set; }
    public string TimeSlot { get; set; } = string.Empty;
    public double ForecastTc { get; set; }
    public double? ForecastTcInstore { get; set; }
    public double? ForecastTcDelivery { get; set; }
    public double? CupPerTcInstore { get; set; }
    public double? CupPerTcDelivery { get; set; }
    public double? ForecastCups { get; set; }
    public double? LaborHours { get; set; }
    public int NeededStaff { get; set; }
    public int ScheduledStaff { get; set; }
    public int ManagersOnDuty { get; set; }
    public int MissingStaff { get; set; }
    public string Status { get; set; } = string.Empty;
    public bool IsPeak { get; set; }
}

public class RosterDayDto
{
    public string WorkDate { get; set; } = string.Empty;
    public string Weekday { get; set; } = string.Empty;
    public string EmployeeId { get; set; } = string.Empty;
    public string EmployeeName { get; set; } = string.Empty;
    public string Position { get; set; } = string.Empty;
    public string EmploymentType { get; set; } = string.Empty;
    public string LaborGroup { get; set; } = string.Empty;
    public string? HomeStore { get; set; }
    public string DayType { get; set; } = string.Empty;
    public string? StartTime { get; set; }
    public string? EndTime { get; set; }
    public double Hours { get; set; }
    public string? ShiftCode { get; set; }
    public string? ShiftRole { get; set; }
    public string? Note { get; set; }
    public int SortOrder { get; set; }
    /// <summary>OFF bận / OFF tuần / OFF do đã đủ người / Store đóng cửa (null when the employee works).</summary>
    public string? OffReason { get; set; }
    /// <summary>Receiving store on a "Đi hỗ trợ" day.</summary>
    public string? SupportStore { get; set; }
    /// <summary>Mandatory station this employee stands at below level 3, e.g. "Lobby lv1 lúc 08h–11h".</summary>
    public string? SkillNote { get; set; }
    /// <summary>Slot start hours of those gaps, e.g. "8,9,10" (red dots on the timeline).</summary>
    public string? SkillGapSlots { get; set; }
    /// <summary>Station assignment for the shift bar: "CASHIER", or "CASHIER@07:00-11:00;TOPPING@11:00-15:00". Null when the store has no chart or the schedule predates the column.</summary>
    public string? StationPlan { get; set; }
    /// <summary>Off-floor activity (TRAINING / BUSINESS_TRIP / MEETING, spec 002): on a "Hoạt động" day, or a time window on a working day.</summary>
    public string? ActivityType { get; set; }
    public double? ActivityHours { get; set; }
    public string? ActivityStart { get; set; }
    public string? ActivityEnd { get; set; }
    /// <summary>Day edited by hand on the Roster tuần page (an engine re-run replaces it).</summary>
    public bool IsManual { get; set; }
    public string? EditedBy { get; set; }
    public string? EditedAt { get; set; }
}

/// <summary>Manual shift edit: "set" = add / move the shift of an employee on a day, "off" = remove it (-> OFF).</summary>
public class ShiftEditRequest
{
    public string EmployeeId { get; set; } = string.Empty;
    public string WorkDate { get; set; } = string.Empty;
    public string Action { get; set; } = "set";
    public string? StartTime { get; set; }
    public string? EndTime { get; set; }
    public string? Note { get; set; }
    /// <summary>Why the shift is edited: sched.edit_reason.Code. Required on a user save (pilot tracking).</summary>
    public string? ReasonCode { get; set; }
}

/// <summary>Reason a manual shift edit can carry (sched.edit_reason); NeedsNote = the SM must also write a note.</summary>
public class EditReasonDto
{
    public string Code { get; set; } = string.Empty;
    public string Label { get; set; } = string.Empty;
    public bool NeedsNote { get; set; }
}

/// <summary>Draft shift edits of a store-week sent together; DryRun = only check the rules, nothing is written.</summary>
public class ShiftEditBatchRequest
{
    public List<ShiftEditRequest> Edits { get; set; } = new();
    public bool DryRun { get; set; }
    /// <summary>Why the SM edits the week (shown to the AM when the edits need approval).</summary>
    public string? Note { get; set; }
}

public class ShiftEditBatchResultDto
{
    public bool Ok { get; set; }
    /// <summary>True when the edits were written to the schedule (not a dry run).</summary>
    public bool Saved { get; set; }
    /// <summary>Not written: TCPH after the edits is outside the band, the edits wait for an AM / OM.</summary>
    public bool PendingApproval { get; set; }
    public int? ApprovalRequestId { get; set; }
    public string Message { get; set; } = string.Empty;
    public int Edits { get; set; }
    /// <summary>Rule breaches after the edits (Vietnamese), new ones first.</summary>
    public List<ShiftViolationDto> Violations { get; set; } = new();
    /// <summary>Breaches of the stored roster that the edits remove.</summary>
    public int Resolved { get; set; }
    public ShiftCheckSummaryDto? Before { get; set; }
    public ShiftCheckSummaryDto? After { get; set; }
    /// <summary>"Cập nhật lịch" only: shifts that change (from today on).</summary>
    public List<ScheduleChangeDto> Changes { get; set; } = new();
    /// <summary>"Cập nhật lịch" only: days re-planned (yyyy-MM-dd).</summary>
    public List<string> AffectedDays { get; set; } = new();
}

/// <summary>One shift changed by "Cập nhật lịch" (Vietnamese values).</summary>
public class ScheduleChangeDto
{
    public string EmployeeId { get; set; } = string.Empty;
    public string EmployeeName { get; set; } = string.Empty;
    public string WorkDate { get; set; } = string.Empty;
    public string OldValue { get; set; } = string.Empty;
    public string NewValue { get; set; } = string.Empty;
    public string Reason { get; set; } = string.Empty;
}

public class ScheduleUpdateRequest
{
    public bool DryRun { get; set; }
}

public class ShiftViolationDto
{
    /// <summary>Lỗi / Cảnh báo.</summary>
    public string Severity { get; set; } = string.Empty;
    public string Rule { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
    public string? EmployeeId { get; set; }
    public string? WorkDate { get; set; }
    /// <summary>Not in the stored roster before the edits (or worse).</summary>
    public bool IsNew { get; set; }
}

public class ShiftCheckSummaryDto
{
    public double? Tcph { get; set; }
    public double LaborHours { get; set; }
    public double StaffGapHours { get; set; }
    public double? TcphMin { get; set; }
    public double? TcphMax { get; set; }
    public double? TcphTarget { get; set; }
    /// <summary>cpch or tcph — the method stored on the schedule being edited.</summary>
    public string? Method { get; set; }
    public double? Cpch { get; set; }
    public double? CpchMin { get; set; }
    public double? CpchMax { get; set; }
    public double? CpchTarget { get; set; }
}

public class ScheduleIssueDto
{
    public string Severity { get; set; } = string.Empty;
    public string? WorkDate { get; set; }
    public string? EmployeeId { get; set; }
    public string? EmployeeName { get; set; }
    public string Message { get; set; } = string.Empty;
    public string? IssueCode { get; set; }
}

public class OverviewDto
{
    public ScheduleWeekDto Week { get; set; } = new();
    public List<DaySummaryDto> Days { get; set; } = new();
    public List<HourCoverageDto> Hourly { get; set; } = new();
    public List<RosterDayDto> Roster { get; set; } = new();
    public List<ScheduleIssueDto> Issues { get; set; } = new();
    public List<SlotCoverageDto> Slots { get; set; } = new();
}

public class SchedulingRunDto
{
    public int RunId { get; set; }
    public string StoreCode { get; set; } = string.Empty;
    public string WeekStart { get; set; } = string.Empty;
    public string? AvailabilityWeek { get; set; }
    public string Status { get; set; } = string.Empty;
    public string? Assessment { get; set; }
    public string? Message { get; set; }
    public string RequestedBy { get; set; } = string.Empty;
    public string RequestedAt { get; set; } = string.Empty;
    public string? StartedAt { get; set; }
    public string? FinishedAt { get; set; }
    /// <summary>cpch or tcph (null in the DB is TCPH).</summary>
    public string DemandMethod { get; set; } = "tcph";
}

public class StartSchedulingRunRequest
{
    public string StoreCode { get; set; } = string.Empty;
    public string WeekStart { get; set; } = string.Empty;
    public string? AvailabilityWeek { get; set; }
    /// <summary>cpch or tcph for this run only. Empty = the chain setting (sched.vw_demand_method_current).</summary>
    public string? DemandMethod { get; set; }
    /// <summary>How a CPCH schedule is planned: "target" (band first, fewer hours) or "coverage" (enough people every slot). Empty = coverage.</summary>
    public string? Priority { get; set; }
    /// <summary>Also plan the other way and keep it parked, so the user can switch and compare (CPCH only).</summary>
    public bool KeepBoth { get; set; }
}

/// <summary>Both ways of planning one store-week on CPCH, computed in memory (nothing saved) for the comparison dialog.</summary>
public class PriorityCompareDto
{
    public bool Ok { get; set; }
    public string? Message { get; set; }
    public List<PriorityVariantDto> Variants { get; set; } = new();
}

public class PriorityVariantDto
{
    /// <summary>target or coverage.</summary>
    public string Key { get; set; } = string.Empty;
    public string Label { get; set; } = string.Empty;
    public double ScheduledHours { get; set; }
    public double DemandHours { get; set; }
    public double? WeeklyCpch { get; set; }
    public double? CpchTarget { get; set; }
    public double? CpchBandMin { get; set; }
    public double? CpchBandMax { get; set; }
    public bool? CpchInBand { get; set; }
    public double CoveragePct { get; set; }
    public double ManagerCoveragePct { get; set; }
    public double UnderHours { get; set; }
    public double OverHours { get; set; }
    public double? UnderPct { get; set; }
    public double? OverPct { get; set; }
    public int Errors { get; set; }
    public int Warnings { get; set; }
    public string StatusLabel { get; set; } = string.Empty;
    public List<PriorityDayDto> Days { get; set; } = new();
    /// <summary>30-minute cells (need / staffed / cups) for the hour x day comparison table.</summary>
    public List<PrioritySlotDto> Slots { get; set; } = new();
    /// <summary>Worked shifts (Làm) of the version, to count worked hours per hour.</summary>
    public List<PriorityShiftDto> Shifts { get; set; } = new();
}

public class PrioritySlotDto
{
    public string Date { get; set; } = string.Empty;
    public int Start { get; set; }
    public int Need { get; set; }
    public int Staff { get; set; }
    public double? Cups { get; set; }
    public double Tc { get; set; }
}

public class PriorityShiftDto
{
    public string Date { get; set; } = string.Empty;
    public string Start { get; set; } = string.Empty;
    public string End { get; set; } = string.Empty;
    public string? Group { get; set; }
}

/// <summary>The two kept versions of a store-week: the active one (live numbers) and the parked one (snapshot). Parked null = only one version kept.</summary>
public class ScheduleVersionsDto
{
    public string ActiveKey { get; set; } = string.Empty;
    public PriorityVariantDto? Active { get; set; }
    public PriorityVariantDto? Parked { get; set; }
    public string? ParkedAt { get; set; }
    public string? ParkedBy { get; set; }
}

public class PriorityDayDto
{
    public string Date { get; set; } = string.Empty;
    public double ScheduledHours { get; set; }
    public double UnderHours { get; set; }
    public double OverHours { get; set; }
    public double? Cpch { get; set; }
}

public class File2ExportResult
{
    public byte[] Content { get; set; } = Array.Empty<byte>();
    public string FileName { get; set; } = "upload_phan_cong.xlsx";
    /// <summary>Rows left blank / OFF that need a check (e.g. secondment day without the receiving store's roster).</summary>
    public List<string> Warnings { get; set; } = new();
}

public class SecondmentHoursRowDto
{
    public string WeekStart { get; set; } = string.Empty;
    public string WorkDate { get; set; } = string.Empty;
    public string Weekday { get; set; } = string.Empty;
    /// <summary>"Cho mượn" (the requested store is the home store) or "Mượn về" (it is the receiving store).</summary>
    public string Direction { get; set; } = string.Empty;
    public string HomeStore { get; set; } = string.Empty;
    public string ReceivingStore { get; set; } = string.Empty;
    public string EmployeeId { get; set; } = string.Empty;
    public string EmployeeName { get; set; } = string.Empty;
    public string? Position { get; set; }
    public string? EmploymentType { get; set; }
    public string? ReceivingDayType { get; set; }
    public string? StartTime { get; set; }
    public string? EndTime { get; set; }
    public string? ShiftCode { get; set; }
    public double Hours { get; set; }
    public bool ReceivingScheduled { get; set; }
    public bool HomeScheduled { get; set; }
}

public class SecondmentHoursDto
{
    public string StoreCode { get; set; } = string.Empty;
    public string WeekStart { get; set; } = string.Empty;
    public double LentHours { get; set; }
    public double BorrowedHours { get; set; }
    public int LentDays { get; set; }
    public int BorrowedDays { get; set; }
    public List<SecondmentHoursRowDto> Rows { get; set; } = new();
}
/// <summary>Extra data for the Roster tuần page (Palexy-style board): weather, day events, actual TC, skills, month hours.</summary>
public class RosterBoardDto
{
    public List<BoardDayDto> Days { get; set; } = new();
    /// <summary>Actual TC per hour (sched.actual_tc_hourly); empty when not loaded yet.</summary>
    public List<BoardActualHourDto> ActualHourly { get; set; } = new();
    public List<BoardEmployeeDto> Employees { get; set; } = new();
    /// <summary>Payroll period (26 -> 25) holding the week's Thursday, yyyy-MM-dd.</summary>
    public string PeriodStart { get; set; } = string.Empty;
    public string PeriodEnd { get; set; } = string.Empty;
    public BoardPrevWeekDto? PrevWeek { get; set; }
    /// <summary>Promotions running in the week for this store (sched.vw_promotion_day, from SAGE): chain-wide (ALL) or this store only.</summary>
    public List<BoardPromotionDto> Promotions { get; set; } = new();
}

public class BoardPromotionDto
{
    public string WorkDate { get; set; } = string.Empty;
    /// <summary>POS order type: 10 Dine in, 20 Grab, 21 BeFood, 22 Zalo, 23 Xanh Ngon, 30 ShopeeFood, 60/70/80/81 own channels.</summary>
    public string OrderType { get; set; } = string.Empty;
    public string Channel { get; set; } = string.Empty;
    /// <summary>1P (dine in + own channels) or 3P (delivery partners).</summary>
    public string ChannelGroup { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    /// <summary>campaign or standing (always-on loyalty).</summary>
    public string Kind { get; set; } = string.Empty;
    /// <summary>What the offer gives (buy / get, combo contents, price, time window), built from SAGE article rows.</summary>
    public string Detail { get; set; } = string.Empty;
}

public class BoardDayDto
{
    public string WorkDate { get; set; } = string.Empty;
    /// <summary>Forecast day type (NORMAL / MEGA = double day / SOCIAL / HOLIDAY ...) and event key, from forecast_tc_hourly.</summary>
    public string? DayType { get; set; }
    public string? EventKey { get; set; }
    public double? ActualTc { get; set; }
    /// <summary>Số ly thực tế của ngày (sched.actual_sales_daily.Cups); null = chưa nạp.</summary>
    public double? ActualCups { get; set; }
    /// <summary>Sales thực tế của ngày (VND, net sau giảm giá, gồm VAT; sched.vw_actual_sales_daily); null = chưa nạp.</summary>
    public double? ActualSales { get; set; }
    /// <summary>COL thực tế của ngày (chấm công x đơn giá) và giờ công hưởng lương; null = chưa nạp chấm công.</summary>
    public double? ActualLaborCost { get; set; }
    public double? ActualPaidHours { get; set; }
    public int? Workers { get; set; }
    public int? WeatherCode { get; set; }
    public double? TempMax { get; set; }
    public double? TempMin { get; set; }
    public double? PrecipMm { get; set; }
    public int? PrecipProbMax { get; set; }
}

public class BoardActualHourDto
{
    public string WorkDate { get; set; } = string.Empty;
    public int Hour { get; set; }
    public double Tc { get; set; }
}

public class BoardEmployeeDto
{
    public string EmployeeId { get; set; } = string.Empty;
    /// <summary>Proficiency levels (1-3, null = chưa đánh giá) of the 6 stations.</summary>
    public int? TeaCoffee { get; set; }
    public int? Topping { get; set; }
    public int? Bread { get; set; }
    public int? Cashier { get; set; }
    public int? Lobby { get; set; }
    public int? Presenter { get; set; }
    /// <summary>dbo.dim_employee.Id (Employees / Proficiency APIs); null when not found.</summary>
    public int? EmployeeDbId { get; set; }
    /// <summary>Paid hours (work + AL) / working days / AL days in this store's schedules of the payroll period
    /// (weeks not scheduled yet count 0; PeriodWeeks = scheduled weeks found).</summary>
    public double PeriodHours { get; set; }
    public int PeriodDays { get; set; }
    public int PeriodAlDays { get; set; }
    public int PeriodWeeks { get; set; }
}

public class BoardPrevWeekDto
{
    public string WeekStart { get; set; } = string.Empty;
    public double? WeeklyTcph { get; set; }
    public double? LaborHours { get; set; }
    public double? ForecastTc { get; set; }
}

/// <summary>One week of the store trend (Palexy-style weekly charts: TPLH, scheduled paid labor hours, transactions).</summary>
public class WeekTrendDto
{
    public string WeekStart { get; set; } = string.Empty;
    public bool HasSchedule { get; set; }
    /// <summary>Forecast TC in opening hours (schedule value when the week is scheduled, else latest forecast run tc_p50).</summary>
    public double? ForecastTc { get; set; }
    /// <summary>Actual bills (sched.actual_tc_hourly); ActualDays &lt; 7 = partial week.</summary>
    public double? ActualTc { get; set; }
    public int ActualDays { get; set; }
    /// <summary>Scheduled Regular hours (TCPH base), NSO + Training hours (outside TCPH), paid leave (AL) hours.</summary>
    public double? LaborHours { get; set; }
    public double? NsoHours { get; set; }
    public double? AlHours { get; set; }
    public double? TargetHoursMin { get; set; }
    public double? TargetHoursMax { get; set; }
    public double? Tcph { get; set; }
    /// <summary>Actual TC / scheduled labor hours (only full actual weeks).</summary>
    public double? ActualTcph { get; set; }
    public double? TcphTarget { get; set; }
    public double? TcphMin { get; set; }
    public double? TcphMax { get; set; }
    /// <summary>Scheduled TCPH of Mon-Fri / Sat-Sun (forecast TC / Regular hours of those days; store trend only).</summary>
    public double? WeekdayTcph { get; set; }
    public double? WeekendTcph { get; set; }
    /// <summary>Regular / Training split of LaborHours (daily summary of the schedule).</summary>
    public double? RegularHours { get; set; }
    public double? TrainingHours { get; set; }
    public double? EstLaborCost { get; set; }
    public double? EstLaborCostPct { get; set; }
    public double? StaffCoveragePct { get; set; }
    /// <summary>Forecast TC of the scheduled stores only (base of target hours; = ForecastTc for one store).</summary>
    public double? ScheduledForecastTc { get; set; }
    /// <summary>Estimated sales of the schedule = forecast TC x bill value (VND; store trend only).</summary>
    public double? EstRevenue { get; set; }
    /// <summary>Actual net sales (VND, after discount, VAT included) from sched.actual_sales_daily; SalesDays &lt; 7 = partial week.</summary>
    public double? ActualSales { get; set; }
    public int SalesDays { get; set; }
    /// <summary>Area trend: stores with a schedule / stores in scope (1 / 1 for a store).</summary>
    public int ScheduledStores { get; set; }
    public int StoreCount { get; set; }
    /// <summary>COL thực tế (đầy đủ 641170*) từ bảng chấm công x đơn giá (sched.vw_actual_labor_cost_daily); null = chưa nạp chấm công.</summary>
    public double? ActualLaborCost { get; set; }
    /// <summary>Doanh thu thực tế = bill thực tế x giá trị bill (cùng các ngày có chấm công).</summary>
    public double? ActualLaborRevenue { get; set; }
    public double? ActualLaborCostPct { get; set; }
    /// <summary>Số ngày có chấm công (7 = đủ tuần).</summary>
    public int AttendanceDays { get; set; }
}

/// <summary>Báo cáo khu vực (OM / AM): stores of the user x segments (day / week / payroll period) [23-Dec-2026].</summary>
public class AreaReportDto
{
    public string WeekStart { get; set; } = string.Empty;
    public string From { get; set; } = string.Empty;
    public string To { get; set; } = string.Empty;
    public List<AreaStoreRowDto> Stores { get; set; } = new();
}

public class AreaStoreWeekDto
{
    public string WeekStart { get; set; } = string.Empty;
    /// <summary>Có lịch / Lịch cũ / Không xếp được (no row = Chưa có lịch).</summary>
    public string Status { get; set; } = string.Empty;
}

public class AreaStoreRowDto
{
    public string StoreCode { get; set; } = string.Empty;
    public string StoreName { get; set; } = string.Empty;
    public string OperationManager { get; set; } = string.Empty;
    public string AreaManager { get; set; } = string.Empty;
    /// <summary>Missing inputs (Vietnamese, "; "-joined) when the store cannot be scheduled yet.</summary>
    public string? NotReadyReason { get; set; }
    /// <summary>Weeks with a stored schedule touching [From, To].</summary>
    public List<AreaStoreWeekDto> Weeks { get; set; } = new();
    /// <summary>One sum per segment: actual when the day has it, else forecast (MTW / YTW); its Forecast* only cover the days without actual.</summary>
    public List<AreaAggDto>? Mix { get; set; }
    /// <summary>Weekly: the plan only (forecast + schedule) / only the days with actual sales.</summary>
    public List<AreaAggDto>? Forecast { get; set; }
    public List<AreaAggDto>? Actual { get; set; }
}

/// <summary>Sums of a store over a segment. Same rules and field names as aggregate() in apps/web lib/report.ts: change both.</summary>
public class AreaAggDto
{
    public int Days { get; set; }
    public int CostDays { get; set; }
    public int SalesDays { get; set; }
    /// <summary>Days with sales above 0: ADS = Sales ÷ SellDays.</summary>
    public int SellDays { get; set; }
    public int SapDays { get; set; }
    public int EstAttDays { get; set; }
    public int EstSchDays { get; set; }
    public int ActualDays { get; set; }
    public int ForecastDays { get; set; }
    public int AttDays { get; set; }
    public int SchDays { get; set; }
    public double? Tc { get; set; }
    public double? Cups { get; set; }
    public double? Sales { get; set; }
    public double? ForecastTc { get; set; }
    public double? ForecastCups { get; set; }
    public double? ForecastSales { get; set; }
    public double? Hours { get; set; }
    public double? CpchHours { get; set; }
    public double? HourCups { get; set; }
    public double? Cost { get; set; }
    public double? CostSales { get; set; }
    /// <summary>Last day with actual sales.</summary>
    public string? LastActual { get; set; }

    /// <summary>mode: mix = actual when the day has it, else forecast; forecast = plan only; actual = days with actual sales only.</summary>
    public static AreaAggDto Of(IEnumerable<StoreReportDayDto> days, string from, string to, string mode)
    {
        static double? Add(double? a, double? b) => b is null ? a : (a ?? 0) + b;
        static double? R(double? x) => x is { } v ? Math.Round(v, 2) : null;
        var r = new AreaAggDto();
        foreach (var d in days)
        {
            if (string.CompareOrdinal(d.Date, from) < 0 || string.CompareOrdinal(d.Date, to) > 0) continue;
            var plan = mode == "forecast";
            var actual = !plan && d.ActualTc is not null;
            if (mode == "actual" && !actual) continue;
            r.Days++;
            if (actual)
            {
                r.ActualDays++;
                if (string.CompareOrdinal(d.Date, r.LastActual) > 0) r.LastActual = d.Date;
            }
            if (d.ForecastTc is not null) r.ForecastDays++;
            var cups = actual ? d.ActualCups : d.ForecastCups;
            var sales = actual ? d.ActualSales : d.ForecastSales;
            r.Tc = Add(r.Tc, actual ? d.ActualTc : d.ForecastTc);
            r.Cups = Add(r.Cups, cups);
            r.Sales = Add(r.Sales, sales);
            if (sales is not null) r.SalesDays++;
            if (sales > 0) r.SellDays++;
            r.ForecastTc = Add(r.ForecastTc, d.ForecastTc);
            r.ForecastCups = Add(r.ForecastCups, d.ForecastCups);
            r.ForecastSales = Add(r.ForecastSales, d.ForecastSales);
            var sap = plan ? null : d.SapCost;
            var att = plan ? null : d.AttendanceCost;
            var cost = sap ?? att ?? d.ScheduleCost;
            if (cost is not null && sales is not null)
            {
                r.Cost = Add(r.Cost, cost);
                r.CostSales = Add(r.CostSales, sales);
                r.CostDays++;
                if (sap is not null) r.SapDays++;
                else if (att is not null) r.EstAttDays++;
                else r.EstSchDays++;
            }
            var attHours = plan ? null : d.AttendanceHours;
            var hours = attHours ?? d.ScheduleRegularHours;
            if (hours is null) continue;
            if (attHours is not null) r.AttDays++;
            else r.SchDays++;
            r.Hours = Add(r.Hours, hours);
            if (cups is null) continue;
            r.CpchHours = Add(r.CpchHours, hours);
            r.HourCups = Add(r.HourCups, cups);
        }
        r.Tc = R(r.Tc); r.Cups = R(r.Cups); r.Sales = R(r.Sales);
        r.ForecastTc = R(r.ForecastTc); r.ForecastCups = R(r.ForecastCups); r.ForecastSales = R(r.ForecastSales);
        r.Hours = R(r.Hours); r.CpchHours = R(r.CpchHours); r.HourCups = R(r.HourCups); r.Cost = R(r.Cost); r.CostSales = R(r.CostSales);
        return r;
    }
}

/// <summary>Tạo lịch cho tuần đã qua / tuần hiện tại (SPEC 8.4: chỉ xếp lịch các tuần sau tuần hiện tại, giờ Việt Nam).
/// Không chặn khi <c>Scheduling:BackTest</c> = true (demo / back-test).</summary>
public class PlanningWindowException : InvalidOperationException
{
    public const string ErrorCode = "WEEK_NOT_IN_PLANNING_WINDOW";

    public PlanningWindowException(DateOnly week, DateOnly firstAllowedWeek)
        : base($"Không tạo lịch cho tuần đã qua hoặc tuần hiện tại (tuần {week:dd/MM/yyyy}). "
               + $"Chỉ tạo lịch từ tuần {firstAllowedWeek:dd/MM/yyyy} trở đi.")
    {
        Week = week;
        FirstAllowedWeek = firstAllowedWeek;
    }

    public DateOnly Week { get; }
    public DateOnly FirstAllowedWeek { get; }
}

/// <summary>Giờ công theo tháng (kỳ lương 26 -> 25): per store (or per employee of one store), schedule ("Lịch") and HR attendance ("Chấm công").</summary>
public class WorkingTimeReportDto
{
    /// <summary>yyyy-MM of the payroll month; the period is the 26th of the previous month to the 25th of this month.</summary>
    public string Month { get; set; } = string.Empty;
    public string PeriodStart { get; set; } = string.Empty;
    public string PeriodEnd { get; set; } = string.Empty;
    /// <summary>Monday-based weeks clipped to the period (first / last may be short).</summary>
    public List<WorkingTimeWeekDto> Weeks { get; set; } = new();
    public List<WorkingTimeRowDto> Rows { get; set; } = new();
}

public class WorkingTimeWeekDto
{
    public string Start { get; set; } = string.Empty;
    public string End { get; set; } = string.Empty;
}

public class WorkingTimeRowDto
{
    public string StoreCode { get; set; } = string.Empty;
    /// <summary>Set on employee rows (drill-down of one store).</summary>
    public string? EmployeeId { get; set; }
    public string? EmployeeName { get; set; }
    public string? Position { get; set; }
    public string? EmploymentType { get; set; }
    /// <summary>Employee rows: labor group (Regular / NSO / Training) and home store, for the Manager / FT / PT / NSO Training / Hỗ trợ groups.</summary>
    public string? LaborGroup { get; set; }
    public string? HomeStore { get; set; }
    /// <summary>null = no schedule / no attendance for the store in the whole period.</summary>
    public WorkingTimeCellsDto? Plan { get; set; }
    public WorkingTimeCellsDto? Actual { get; set; }
}

public class WorkingTimeCellsDto
{
    public double PaidHours { get; set; }
    public double PaidLeaveHours { get; set; }
    public double WorkHours { get; set; }
    public double OtHours { get; set; }
    /// <summary>Dates of the period with data for the store (schedule or attendance).</summary>
    public int CoveredDays { get; set; }
    /// <summary>Paid hours per week of the period; null = no data that week.</summary>
    public List<double?> WeekPaidHours { get; set; } = new();
    /// <summary>Same weeks: worked hours (schedule = hours of the shifts), paid leave, OT.</summary>
    public List<double?> WeekWorkHours { get; set; } = new();
    public List<double?> WeekPaidLeaveHours { get; set; } = new();
    public List<double?> WeekOtHours { get; set; } = new();
}

/// <summary>Trang "Báo cáo" of one store: daily facts from the first payroll period of the year (26/12 -> 25/01)
/// to the end of W+2; the web groups them into current week / W+1 / W+2, MTW (payroll period) and YTW.</summary>
public class StoreReportDto
{
    public string StoreCode { get; set; } = string.Empty;
    public string? StoreName { get; set; }
    public string WeekStart { get; set; } = string.Empty;
    public string RangeStart { get; set; } = string.Empty;
    public string RangeEnd { get; set; } = string.Empty;
    /// <summary>CPCH target of the store: the stored schedule nearest to the week (null = no schedule yet).</summary>
    public double? CpchTarget { get; set; }
    /// <summary>Labor cost per paid hour (sched.labor_cost_rate) and bill value used for forecast sales.</summary>
    public double? HourlyCost { get; set; }
    public double? AvgTicket { get; set; }
    public List<StoreReportDayDto> Days { get; set; } = new();
}

/// <summary>"Báo cáo pilot" (Quản trị hệ thống, Administrator only): for each chosen store, the daily facts of [from, to + 6]
/// (same numbers as the store report) plus the manual edits of each week and the store's SAP COL of the 12 months before.</summary>
public class PilotReportDto
{
    public string From { get; set; } = string.Empty;
    public string To { get; set; } = string.Empty;
    public List<EditReasonDto> Reasons { get; set; } = new();
    public List<PilotStoreDto> Stores { get; set; } = new();
}

public class PilotStoreDto
{
    public string StoreCode { get; set; } = string.Empty;
    public string? StoreName { get; set; }
    public double? CpchTarget { get; set; }
    public List<StoreReportDayDto> Days { get; set; } = new();
    public List<PilotWeekDto> Weeks { get; set; } = new();
    /// <summary>SAP 641170* cost ÷ SAP revenue of the 12 calendar months before the first pilot week (baseline COL %).</summary>
    public double? BaselineColPct { get; set; }
    public string? BaselineFrom { get; set; }
    public string? BaselineTo { get; set; }
}

/// <summary>One store-week: schedule creation and the manual edits (SM "set" / "off" vs "Cập nhật lịch" = "update").
/// A shift = one employee-day; edited shift = at least one edit of that kind. Hours = span of the shift (HH:mm-HH:mm).</summary>
public class PilotWeekDto
{
    public string WeekStart { get; set; } = string.Empty;
    public bool HasSchedule { get; set; }
    public string? CreatedAt { get; set; }
    public string? CreatedBy { get; set; }
    /// <summary>Working shifts ("Làm") of the stored schedule now.</summary>
    public int WorkShifts { get; set; }
    /// <summary>Employee-days the SM edited by hand (set / off) and by "Cập nhật lịch" (update).</summary>
    public int EditedShifts { get; set; }
    public int UpdatedShifts { get; set; }
    /// <summary>Shift hours after the last hand edit − before the first one (+ = SM added hours).</summary>
    public double EditHoursDelta { get; set; }
    public double EditHoursAdded { get; set; }
    public double EditHoursRemoved { get; set; }
    /// <summary>Hand edits saved on the work day itself or later (last-minute changes).</summary>
    public int SameDayEdits { get; set; }
    public List<PilotReasonCountDto> Reasons { get; set; } = new();
    /// <summary>SM edit requests waiting for an AM / OM (schedule_edit_request Pending) and all requests of the week.</summary>
    public int PendingRequests { get; set; }
    public int Requests { get; set; }
}

public class PilotReasonCountDto
{
    /// <summary>sched.edit_reason.Code; "" = edits saved before the reason was required.</summary>
    public string Code { get; set; } = string.Empty;
    public int Shifts { get; set; }
    public double HoursDelta { get; set; }
}

public class StoreReportDayDto
{
    public string Date { get; set; } = string.Empty;
    /// <summary>Forecast (stored schedule when there is one, else the latest forecast run x cup per TC).</summary>
    public double? ForecastTc { get; set; }
    public double? ForecastCups { get; set; }
    public double? ForecastSales { get; set; }
    /// <summary>Actual bills / drink cups / net sales excl. VAT (sched.actual_sales_daily.NetSalesExclVat, like SAP TK 511).</summary>
    public double? ActualTc { get; set; }
    public double? ActualCups { get; set; }
    public double? ActualSales { get; set; }
    /// <summary>Stored schedule hours: Regular (CPCH) and all (Regular + Training + NSO), estimated labor cost.</summary>
    public double? ScheduleRegularHours { get; set; }
    public double? ScheduleHours { get; set; }
    public double? ScheduleCost { get; set; }
    /// <summary>Attendance (chấm công, sched.vw_actual_labor_cost_daily): worked hours and labor cost.</summary>
    public double? AttendanceHours { get; set; }
    public double? AttendanceCost { get; set; }
    /// <summary>SAP labor cost (641170*) of the month, spread by labor hours; only closed months.</summary>
    public double? SapCost { get; set; }
}
