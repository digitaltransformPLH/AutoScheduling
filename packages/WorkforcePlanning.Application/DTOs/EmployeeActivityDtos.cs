namespace WorkforcePlanning.Application.DTOs;

/// <summary>Off-floor activity (training / business trip / meeting) of one employee on one day [spec 002]:
/// paid at the store, never counted as people on the floor. No start / end time = the whole day.</summary>
public class EmployeeActivityDto
{
    public int Id { get; set; }
    public string StoreCode { get; set; } = string.Empty;
    public string EmployeeNumber { get; set; } = string.Empty;
    public string EmployeeName { get; set; } = string.Empty;
    public string? EmploymentType { get; set; }
    public string WorkDate { get; set; } = string.Empty;
    public string? StartTime { get; set; }
    public string? EndTime { get; set; }
    /// <summary>TRAINING / BUSINESS_TRIP / MEETING.</summary>
    public string ActivityType { get; set; } = string.Empty;
    public double PaidHours { get; set; }
    public string? Note { get; set; }
    public string? CreatedBy { get; set; }
    public string? UpdatedBy { get; set; }
}

public class SaveEmployeeActivityRequest
{
    public string StoreCode { get; set; } = string.Empty;
    public string EmployeeNumber { get; set; } = string.Empty;
    /// <summary>One or more dates (yyyy-MM-dd); the same activity is saved for each day.</summary>
    public List<string> WorkDates { get; set; } = new();
    public string? StartTime { get; set; }
    public string? EndTime { get; set; }
    public string ActivityType { get; set; } = string.Empty;
    /// <summary>Empty = 8h for a whole day, the window length for a time window.</summary>
    public double? PaidHours { get; set; }
    public string? Note { get; set; }
}
