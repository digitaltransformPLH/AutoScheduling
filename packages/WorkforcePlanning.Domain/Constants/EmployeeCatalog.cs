namespace WorkforcePlanning.Domain.Constants;

public static class EmployeeCatalog
{
    public static readonly string[] Positions =
    [
        "Store Manager",
        "Assistant Store Manager",
        "Shift Supervisor",
        "Barista Trainer",
        "Crew member"
    ];

    public static readonly string[] EmploymentTypes = ["FT", "PT"];

    // NSO = UI group "NSO": PT 4h shifts, hours outside the store. Training = new staff, counted like Regular [DECISION 24-Dec-2026]
    public static readonly string[] LaborGroups = ["Regular", "Training", "NSO"];

    public static readonly string[] Statuses = ["Active", "Inactive"];
}