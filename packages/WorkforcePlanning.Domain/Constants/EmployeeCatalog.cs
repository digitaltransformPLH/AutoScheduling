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

    // NSO / Training = UI group "NSO Training": scheduled 4h shifts, outside TCPH [DECISION 04-Dec-2026]
    public static readonly string[] LaborGroups = ["Regular", "Training", "NSO"];

    public static readonly string[] Statuses = ["Active", "Inactive"];
}