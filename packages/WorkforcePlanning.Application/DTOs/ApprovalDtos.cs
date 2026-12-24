namespace WorkforcePlanning.Application.DTOs;

/// <summary>Pending approvals of the current user (sidebar badge "Phê duyệt").</summary>
public class ApprovalSummaryDto
{
    /// <summary>Secondments to the user's stores waiting for the receiving store (Employee.Manage).</summary>
    public int Secondments { get; set; }
    /// <summary>AM / OM: schedules of this week or later waiting for approval. SM: schedules the AM / OM sent back.</summary>
    public int Schedules { get; set; }
    public bool CanApproveSecondments { get; set; }
    public bool CanApproveSchedules { get; set; }
}

public class ApprovalDecisionRequest
{
    public string? Note { get; set; }
}

/// <summary>A stored schedule and its approval (sched.vw_schedule_approval): every schedule waits for the AM / OM, edited or
/// not, inside or outside the CPCH target. Any change after the decision puts it back to Pending.</summary>
public class ScheduleApprovalDto
{
    public string StoreCode { get; set; } = string.Empty;
    public string? StoreName { get; set; }
    public string WeekStart { get; set; } = string.Empty;
    /// <summary>Pending / Approved / Returned</summary>
    public string Status { get; set; } = string.Empty;
    /// <summary>Last time the schedule was created / updated / edited; sent back with the decision.</summary>
    public string VersionAt { get; set; } = string.Empty;
    public string CreatedAt { get; set; } = string.Empty;
    public string? CreatedBy { get; set; }
    public double? LaborHours { get; set; }
    public double? Cpch { get; set; }
    public int ErrorCount { get; set; }
    public int WarningCount { get; set; }
    public int ManualShifts { get; set; }
    /// <summary>"Lịch cũ": inputs changed after the schedule was made.</summary>
    public bool IsStale { get; set; }
    /// <summary>Latest decision, also when the schedule changed after it.</summary>
    public string? LastDecision { get; set; }
    public string? DecidedBy { get; set; }
    public string? DecidedAt { get; set; }
    public string? DecisionNote { get; set; }

    // week numbers, same as the cards of the Lịch làm việc page
    public string? DemandMethod { get; set; }
    /// <summary>The store's own CPCH target = 8 + (ISB - 1), 8..10.</summary>
    public double? CpchTarget { get; set; }
    public double? StoreIsb { get; set; }
    /// <summary>Hours of the CPCH (Regular + Training); NSO is not in it (NsoHours).</summary>
    public double? RegularHours { get; set; }
    public double? NsoHours { get; set; }
    /// <summary>Target hours = cups / 10 .. cups / 8.</summary>
    public double? ForecastCups { get; set; }
    /// <summary>Estimated labour cost ÷ forecast sales, %.</summary>
    public double? ColPct { get; set; }
    public double? FtHours { get; set; }
    public double? PtHours { get; set; }
    public double? OverHours { get; set; }
    /// <summary>Staff hours above the need ÷ scheduled staff hours, %.</summary>
    public double? OverPct { get; set; }
    public double? UnderHours { get; set; }
    /// <summary>Missing staff hours ÷ needed staff hours, %.</summary>
    public double? UnderPct { get; set; }
    /// <summary>Opening hours without a MOD.</summary>
    public double? HoursWithoutManager { get; set; }
}

public record ScheduleApprovalKey(string StoreCode, string WeekStart, string VersionAt);

public class ScheduleApprovalDecisionRequest
{
    public List<ScheduleApprovalKey> Items { get; set; } = new();
    public string? Note { get; set; }
}

public class ScheduleApprovalDecisionResult
{
    public int Done { get; set; }
    /// <summary>"2019 tuần 28/12: ..." for each schedule that was not decided.</summary>
    public List<string> Failed { get; set; } = new();
}

/// <summary>Current chain demand method plus the latest changes.</summary>
public class DemandMethodSettingDto
{
    public string Method { get; set; } = "tcph";
    public string? ChangedBy { get; set; }
    public string? ChangedAt { get; set; }
    public string? Note { get; set; }
    public List<DemandMethodHistoryItemDto> History { get; set; } = new();
}

public class DemandMethodHistoryItemDto
{
    public int Id { get; set; }
    public string Method { get; set; } = string.Empty;
    public string ChangedBy { get; set; } = string.Empty;
    public string ChangedAt { get; set; } = string.Empty;
    public string? Note { get; set; }
}

public class SetDemandMethodRequest
{
    public string Method { get; set; } = string.Empty;
    public string? Note { get; set; }
}
