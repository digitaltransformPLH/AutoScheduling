namespace WorkforcePlanning.Domain.Constants;

public static class PermissionCodes
{
    // Published data
    public const string PublishedView = "Action.Published.View";
    public const string PublishSchedule = "Action.Publish.Schedule";

    // Planning workflow (tabs)
    public const string PlanningInputView = "Action.Planning.Input.View";
    public const string PlanningOverviewView = "Action.Planning.Overview.View";
    public const string PlanningAnalysisView = "Action.Planning.Analysis.View";

    // Reporting/workspaces
    public const string DashboardView = "Action.Dashboard.View";
    public const string ZonePlanningView = "Action.ZonePlanning.View";

    // Admin (menu-level permissions)
    public const string AmOmManage = "Action.AmOm.Manage";

    public const string UserManage = "Action.User.Manage";
    public const string RoleManage = "Action.Role.Manage";
    public const string StoreView = "Action.Store.View";
    public const string StoreManage = "Action.Store.Manage";
    public const string EmployeeView = "Action.Employee.View";
    public const string EmployeeManage = "Action.Employee.Manage";
    public const string EmployeeAvailabilityView = "Action.EmployeeAvailability.View";
    public const string EmployeeAvailabilityManage = "Action.EmployeeAvailability.Manage";
    public const string StoreConfigView = "Action.StoreConfig.View";
    public const string StoreConfigManage = "Action.StoreConfig.Manage";
    /// <summary>Switch the chain-wide demand method (CPCH / TCPH) used by the next "Tạo lịch".</summary>
    public const string DemandMethodManage = "Action.DemandMethod.Manage";
    /// <summary>Back-test tab (so sánh 3 cách xếp: Palexy / target / đủ người). Only Administrator gets it (no default list has it).</summary>
    public const string BacktestView = "Action.Backtest.View";

    /// <summary>Permissions shown on the Roles page, in display order, with their Vietnamese name (written to
    /// dbo.Permissions.Name at startup).</summary>
    public static readonly (string Code, string Name)[] Catalog =
    [
        (PlanningOverviewView, "Xem Lịch làm việc và báo cáo store"),
        (PublishSchedule, "Tạo lịch và sửa ca"),
        (PlanningAnalysisView, "Xem Báo cáo khu vực"),
        (EmployeeView, "Xem nhân viên, đi hỗ trợ, kỹ năng"),
        (EmployeeManage, "Quản lý nhân viên, đi hỗ trợ, kỹ năng"),
        (EmployeeAvailabilityView, "Xem lịch bận nhân viên"),
        (EmployeeAvailabilityManage, "Quản lý lịch bận nhân viên"),
        (StoreConfigView, "Xem cấu hình cửa hàng"),
        (StoreConfigManage, "Quản lý cấu hình cửa hàng"),
        (StoreView, "Xem danh sách cửa hàng"),
        (StoreManage, "Quản lý cửa hàng"),
        (AmOmManage, "Quản lý phân cấp AM → OM"),
        (UserManage, "Quản lý người dùng"),
        (RoleManage, "Quản lý phân quyền"),
        (DemandMethodManage, "Đổi cách tính nhu cầu"),
        (BacktestView, "Xem Backtest (so sánh 3 cách xếp)"),
    ];

    /// <summary>No screen uses them any more: hidden on the Roles page.</summary>
    public static readonly string[] Obsolete = [PublishedView, PlanningInputView, DashboardView, ZonePlanningView];

    /// <summary>SM: makes the weekly schedule of the own store (inputs, run, manual edits); no area report, no store settings.</summary>
    public static readonly string[] SmDefaults =
    [
        PlanningOverviewView, PublishSchedule,
        EmployeeView, EmployeeManage,
        EmployeeAvailabilityView, EmployeeAvailabilityManage,
        StoreConfigView,
    ];

    /// <summary>AM and OM: everything of SM + area report + store settings.</summary>
    public static readonly string[] AreaDefaults = [.. SmDefaults, PlanningAnalysisView, StoreConfigManage];

    public static readonly string[] All =
    [
        PublishedView,
        PublishSchedule,
        PlanningInputView,
        PlanningOverviewView,
        PlanningAnalysisView,
        DashboardView,
        ZonePlanningView,
        AmOmManage,
        UserManage,
        RoleManage,
        StoreView,
        StoreManage,
        EmployeeView,
        EmployeeManage,
        EmployeeAvailabilityView,
        EmployeeAvailabilityManage,
        StoreConfigView,
        StoreConfigManage,
        DemandMethodManage,
        BacktestView
    ];
}
