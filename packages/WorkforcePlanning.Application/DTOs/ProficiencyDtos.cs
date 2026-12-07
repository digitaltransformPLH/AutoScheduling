namespace WorkforcePlanning.Application.DTOs;

/// <summary>Stations of the store Proficiency Chart used by the scheduling skill check (code, label in the chart).</summary>
public static class ProficiencyStations
{
    public static readonly (string Code, string Label)[] All =
    [
        ("TEA_COFFEE", "Tea/Coffee Prep"),
        ("TOPPING", "Topping"),
        ("BREAD", "Bread prep"),
        ("CASHIER", "Cashier"),
        ("LOBBY", "Lobby"),
        ("PRESENTER", "Presenter")
    ];
}

public class ProficiencyRowDto
{
    public string StoreCode { get; set; } = string.Empty;
    public int EmployeeDbId { get; set; }
    public string EmployeeId { get; set; } = string.Empty;
    public string EmployeeName { get; set; } = string.Empty;
    public string? Position { get; set; }
    public string? EmploymentType { get; set; }
    public string? Status { get; set; }
    public int? TeaCoffee { get; set; }
    public int? Topping { get; set; }
    public int? Bread { get; set; }
    public int? Cashier { get; set; }
    public int? Lobby { get; set; }
    public int? Presenter { get; set; }
    public string? AssessedOn { get; set; }
    public string? UpdatedAt { get; set; }
    public string? UpdatedBy { get; set; }
}

/// <summary>Levels 1..3 per station; null = not assessed (row removed).</summary>
public class UpdateProficiencyRequest
{
    public int? TeaCoffee { get; set; }
    public int? Topping { get; set; }
    public int? Bread { get; set; }
    public int? Cashier { get; set; }
    public int? Lobby { get; set; }
    public int? Presenter { get; set; }
    public string? AssessedOn { get; set; }
}
