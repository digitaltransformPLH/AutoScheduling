namespace WorkforcePlanning.Application.DTOs;

/// <summary>Pending approvals of the current user (sidebar badge "Phê duyệt").</summary>
public class ApprovalSummaryDto
{
    /// <summary>Secondments to the user's stores waiting for the receiving store (Employee.Manage).</summary>
    public int Secondments { get; set; }
    /// <summary>Shift edit requests (TCPH outside the band) waiting for an AM / OM (Báo cáo khu vực).</summary>
    public int ScheduleEdits { get; set; }
    /// <summary>The user's own requests still waiting (SM).</summary>
    public int MyRequests { get; set; }
    public bool CanApproveSecondments { get; set; }
    public bool CanApproveScheduleEdits { get; set; }
}

public class ApprovalDecisionRequest
{
    public string? Note { get; set; }
}

/// <summary>Manual shift edits that wait for an AM / OM because the week TCPH after them is outside the band.</summary>
public class ScheduleEditRequestDto
{
    public int Id { get; set; }
    public string StoreCode { get; set; } = string.Empty;
    public string? StoreName { get; set; }
    public string WeekStart { get; set; } = string.Empty;
    /// <summary>Pending / Approved / Rejected / Superseded</summary>
    public string Status { get; set; } = string.Empty;
    public int EditCount { get; set; }
    public double? TcphTarget { get; set; }
    public double? TcphMin { get; set; }
    public double? TcphMax { get; set; }
    public double? TcphBefore { get; set; }
    public double? TcphAfter { get; set; }
    public double? LaborHoursBefore { get; set; }
    public double? LaborHoursAfter { get; set; }
    public string? RequestNote { get; set; }
    public string RequestedBy { get; set; } = string.Empty;
    public string RequestedAt { get; set; } = string.Empty;
    public string? DecidedBy { get; set; }
    public string? DecidedAt { get; set; }
    public string? DecisionNote { get; set; }
    public List<ScheduleEditRequestItemDto> Edits { get; set; } = new();
}

public class ScheduleEditRequestItemDto
{
    public string EmployeeId { get; set; } = string.Empty;
    public string EmployeeName { get; set; } = string.Empty;
    public string WorkDate { get; set; } = string.Empty;
    /// <summary>Stored shift of the day when the request was listed ("06:30-14:30", "OFF", ...).</summary>
    public string OldValue { get; set; } = string.Empty;
    public string NewValue { get; set; } = string.Empty;
    public string? Note { get; set; }
}
