using WorkforcePlanning.Application.DTOs;

namespace WorkforcePlanning.Application.Interfaces;

public interface ICurrentUserService
{
    int? UserId { get; }
    string Email { get; }
    string DisplayName { get; }
    Task<MeResponse?> GetMeAsync(CancellationToken cancellationToken = default);
    Task<bool> HasPermissionAsync(string permissionCode, CancellationToken cancellationToken = default);
    Task<bool> CanAccessStoreAsync(string storeCode, CancellationToken cancellationToken = default);
    Task EnsurePermissionAsync(string permissionCode, CancellationToken cancellationToken = default);
}

public interface IPublishService
{
    Task<PublishScheduleResponse> PublishAsync(PublishScheduleRequest request, CancellationToken cancellationToken = default);
    Task<DailyMetricsWeekResponse> GetLatestWeekAsync(string storeCode, DateOnly weekStart, CancellationToken cancellationToken = default);
}

public interface IAuthService
{
    Task<MeResponse?> LoginAsync(LoginRequest request, CancellationToken cancellationToken = default);
    Task LogoutAsync();

    /// <summary>-> null when changed, else the reason (Vietnamese) shown to the user.</summary>
    Task<string?> ChangePasswordAsync(int userId, ChangePasswordRequest request, CancellationToken cancellationToken = default);
}

public interface IUserAdminService
{
    Task<List<UserListItemDto>> ListAsync(CancellationToken cancellationToken = default);
    Task<UserDetailDto?> GetAsync(int id, CancellationToken cancellationToken = default);
    Task<UserDetailDto> CreateAsync(UpsertUserRequest request, CancellationToken cancellationToken = default);
    Task<UserDetailDto?> UpdateAsync(int id, UpsertUserRequest request, CancellationToken cancellationToken = default);
    Task<bool> DeactivateAsync(int id, CancellationToken cancellationToken = default);
}

public interface IRoleAdminService
{
    Task<List<RoleDto>> ListAsync(CancellationToken cancellationToken = default);
    Task<RoleDto?> GetAsync(int id, CancellationToken cancellationToken = default);
    Task<RoleDto> CreateAsync(UpsertRoleRequest request, CancellationToken cancellationToken = default);
    Task<RoleDto?> UpdateAsync(int id, UpsertRoleRequest request, CancellationToken cancellationToken = default);
    Task<RoleDto?> SetPermissionsAsync(int id, SetRolePermissionsRequest request, CancellationToken cancellationToken = default);
    Task<RoleDto?> CloneAsync(int id, CancellationToken cancellationToken = default);
    Task<bool> DeleteAsync(int id, CancellationToken cancellationToken = default);
    Task<List<PermissionDto>> ListPermissionsAsync(CancellationToken cancellationToken = default);
}

public interface IStoreQueryService
{
    Task<List<StoreDto>> ListActiveAsync(CancellationToken cancellationToken = default);
    Task<List<StoreDetailDto>> ListAllAsync(CancellationToken cancellationToken = default);
    Task<PagedResult<StoreDetailDto>> ListPagedAsync(int page, int pageSize, string? search, CancellationToken cancellationToken = default);
    Task<StoreDetailDto?> GetAsync(int id, CancellationToken cancellationToken = default);
    Task<StoreDetailDto?> GetByCodeAsync(string code, CancellationToken cancellationToken = default);
    Task<StoreOrgResponse?> GetOrgByCodeAsync(string code, CancellationToken cancellationToken = default);
    Task<StoreDetailDto> CreateAsync(UpsertStoreRequest request, CancellationToken cancellationToken = default);
    Task<StoreDetailDto?> UpdateAsync(int id, UpsertStoreRequest request, CancellationToken cancellationToken = default);
    Task<bool> DeleteAsync(int id, CancellationToken cancellationToken = default);
}

public interface IPersonQueryService
{
    Task<List<PersonDto>> ListAsync(string? role, CancellationToken cancellationToken = default);
}

public interface IAmOmAssignmentService
{
    Task<List<AmOmAssignmentDto>> ListCurrentAsync(CancellationToken cancellationToken = default);
    Task<OperationManagerLookupResponse?> GetOmByAmIdAsync(int areaManagerId, CancellationToken cancellationToken = default);
    Task<AmOmAssignmentDto?> UpdateCurrentAsync(int areaManagerId, UpsertAmOmAssignmentRequest request, CancellationToken cancellationToken = default);
    Task<AmOmAssignmentDto?> CreateAsync(CreateAmOmAssignmentRequest request, CancellationToken cancellationToken = default);
}

public interface IEmployeeActivityService
{
    Task<IReadOnlyList<EmployeeActivityDto>> ListAsync(string storeCode, DateOnly from, DateOnly to, CancellationToken cancellationToken = default);
    Task<EmployeeActivityDto?> GetAsync(int id, CancellationToken cancellationToken = default);
    /// <summary>Insert (id null, one row per date) or update one row. Throws ArgumentException with a Vietnamese message.</summary>
    Task<IReadOnlyList<EmployeeActivityDto>> SaveAsync(SaveEmployeeActivityRequest request, int? id, string by, CancellationToken cancellationToken = default);
    Task<bool> DeleteAsync(int id, CancellationToken cancellationToken = default);
}

public interface IEmployeeSecondmentService
{
    Task<PagedResult<EmployeeSecondmentListItemDto>> ListPagedAsync(
        int page,
        int pageSize,
        string? search,
        string? plantCode,
        string? status,
        IReadOnlyCollection<string>? accessiblePlantCodes,
        CancellationToken cancellationToken = default);
    Task<EmployeeSecondmentListItemDto?> GetAsync(int id, CancellationToken cancellationToken = default);
    /// <summary>autoApprove = Active at once (the API always passes false since 07-Dec: Pending until the
    /// receiving store approves).</summary>
    Task<EmployeeSecondmentListItemDto> CreateAsync(
        int employeeId,
        CreateEmployeeSecondmentRequest request,
        string updatedBy,
        bool autoApprove,
        CancellationToken cancellationToken = default);
    Task<EmployeeSecondmentListItemDto?> UpdateAsync(
        int id,
        UpdateEmployeeSecondmentRequest request,
        string updatedBy,
        bool autoApprove,
        CancellationToken cancellationToken = default);
    /// <summary>Pending secondments whose receiving store is one of these (null = all).</summary>
    Task<IReadOnlyList<EmployeeSecondmentListItemDto>> ListPendingForReceivingAsync(
        IReadOnlyCollection<string>? receivingStores,
        CancellationToken cancellationToken = default);
    Task<EmployeeSecondmentListItemDto?> ApproveAsync(int id, string decidedBy, string? note, CancellationToken cancellationToken = default);
    Task<EmployeeSecondmentListItemDto?> RejectAsync(int id, string decidedBy, string? note, CancellationToken cancellationToken = default);
    Task<EmployeeSecondmentListItemDto?> CancelAsync(
        int id,
        string updatedBy,
        CancellationToken cancellationToken = default);
}

public interface IEmployeeAdminService
{
    Task<PagedResult<EmployeeListItemDto>> ListPagedAsync(
        int page,
        int pageSize,
        string? search,
        string? plantCode,
        IReadOnlyCollection<string>? accessiblePlantCodes,
        CancellationToken cancellationToken = default);
    Task<EmployeeDetailDto?> GetAsync(int id, CancellationToken cancellationToken = default);
    Task<EmployeeDetailDto> CreateAsync(UpsertEmployeeRequest request, CancellationToken cancellationToken = default);
    Task<EmployeeDetailDto?> UpdateAsync(int id, UpsertEmployeeRequest request, CancellationToken cancellationToken = default);
    Task<bool> DeleteAsync(int id, CancellationToken cancellationToken = default);
    EmployeeLookupsDto GetLookups();
    Task<byte[]> ExportExcelAsync(string? plantCode, IReadOnlyCollection<string>? accessiblePlantCodes, CancellationToken cancellationToken = default);
    /// <summary>One "Nhân viên" file: employees + skill levels (6 stations, Ngày được đánh giá); updatedBy = email.</summary>
    Task<EmployeeImportResultDto> ImportExcelAsync(
        Stream content,
        IReadOnlyCollection<string>? accessiblePlantCodes,
        string updatedBy,
        CancellationToken cancellationToken = default);
}

public interface IZonePlanningService
{
    Task<ZonePlanningResponseDto> GetZonePlanningAsync(
        int year,
        int month,
        DateOnly weekStartMonday,
        CancellationToken cancellationToken = default);
}

public interface IEmployeeAvailabilityService
{
    Task<EmployeeAvailabilityWeekResponse> GetWeekAsync(
        string plantCode,
        DateOnly anchorDate,
        int page,
        int pageSize,
        string? search,
        IReadOnlyCollection<string>? accessiblePlantCodes,
        CancellationToken cancellationToken = default);

    Task<EmployeeAvailabilitySlotListItemDto> CreateAsync(
        DateOnly anchorDate,
        UpsertEmployeeAvailabilitySlotRequest request,
        CancellationToken cancellationToken = default);

    Task<EmployeeAvailabilitySlotListItemDto?> UpdateAsync(
        int id,
        DateOnly anchorDate,
        UpsertEmployeeAvailabilitySlotRequest request,
        CancellationToken cancellationToken = default);

    Task<bool> DeleteAsync(int id, CancellationToken cancellationToken = default);

    Task<byte[]> ExportExcelAsync(
        string plantCode,
        DateOnly anchorDate,
        IReadOnlyCollection<string>? accessiblePlantCodes,
        CancellationToken cancellationToken = default);

    Task<EmployeeAvailabilityImportResultDto> ImportExcelAsync(
        Stream content,
        DateOnly anchorDate,
        IReadOnlyCollection<string>? accessiblePlantCodes,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<EmployeeAvailabilityEmployeePickDto>> ListEmployeePicksAsync(
        string plantCode,
        DateOnly anchorDate,
        string? search,
        CancellationToken cancellationToken = default);
}

public interface IStoreConfigService
{
    Task<PagedResult<StoreConfigListItemDto>> ListPagedAsync(
        int page,
        int pageSize,
        string? search,
        IReadOnlyCollection<string>? accessibleStoreCodes,
        CancellationToken cancellationToken = default);

    Task<StoreConfigDetailDto?> GetByStoreIdAsync(
        int storeId,
        IReadOnlyCollection<string>? accessibleStoreCodes,
        CancellationToken cancellationToken = default);

    Task<StoreConfigDetailDto?> GetByStoreCodeAsync(
        string storeCode,
        IReadOnlyCollection<string>? accessibleStoreCodes,
        CancellationToken cancellationToken = default);

    Task<StoreConfigDetailDto?> UpsertAsync(
        int storeId,
        UpsertStoreConfigRequest request,
        string updatedBy,
        IReadOnlyCollection<string>? accessibleStoreCodes,
        CancellationToken cancellationToken = default);

    Task<byte[]> ExportExcelAsync(
        IReadOnlyCollection<string>? accessibleStoreCodes,
        CancellationToken cancellationToken = default);

    Task<StoreConfigImportResultDto> ImportExcelAsync(
        Stream content,
        string updatedBy,
        IReadOnlyCollection<string>? accessibleStoreCodes,
        CancellationToken cancellationToken = default);
}

public interface ISchedulingReadService
{
    Task<SchedulingMetaDto> GetMetaAsync(CancellationToken cancellationToken = default);

    Task<IReadOnlyList<SchedulingStoreItemDto>> ListStoresAsync(
        bool readyOnly,
        IReadOnlySet<string> allowedStoreCodes,
        bool allStores,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<ForecastWeekDto>> ListForecastWeeksAsync(CancellationToken cancellationToken = default);

    /// <summary>"Báo cáo pilot": daily facts + manual edits of the stores for the weeks [from, to] (Mondays).</summary>
    Task<PilotReportDto> GetPilotReportAsync(IReadOnlyList<string> storeCodes, DateOnly from, DateOnly to, CancellationToken cancellationToken = default);

    /// <summary>Active reasons for a manual shift edit (sched.edit_reason), in display order.</summary>
    Task<IReadOnlyList<EditReasonDto>> ListEditReasonsAsync(CancellationToken cancellationToken = default);

    Task<IReadOnlyList<ScheduleWeekDto>> ListSchedulesAsync(
        string? storeCode,
        IReadOnlySet<string> allowedStoreCodes,
        bool allStores,
        CancellationToken cancellationToken = default);

    Task<ScheduleWeekDto?> GetScheduleWeekAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default);

    /// <summary>Active + parked version KPIs of a store-week for the gap comparison. Null = no schedule.</summary>
    Task<ScheduleVersionsDto?> GetVersionsAsync(string storeCode, DateOnly weekStart, CancellationToken cancellationToken = default);

    Task<OverviewDto> GetOverviewAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default);

    /// <summary>Báo cáo khu vực: stores of the user (optionally one OM / AM) for a week + 7 weeks before.</summary>
    /// <summary>Giờ công theo tháng (kỳ lương 26 -> 25) of the given stores; employeesOf = one store -> one row per employee.</summary>
    Task<WorkingTimeReportDto> GetWorkingTimeAsync(
        IReadOnlyList<string> storeCodes,
        int year,
        int month,
        string? employeesOf,
        CancellationToken cancellationToken = default);

    /// <summary>Báo cáo khu vực: stores of the user x segments, same numbers as the store report.</summary>
    Task<AreaReportDto> GetAreaReportAsync(
        DateOnly weekStart,
        IReadOnlyList<(DateOnly From, DateOnly To)> segments,
        bool plan,
        IReadOnlySet<string> allowedStoreCodes,
        bool allStores,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<RosterDayDto>> GetRosterAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<SchedulingRunDto>> ListRunsAsync(
        string? storeCode,
        int limit,
        IReadOnlySet<string> allowedStoreCodes,
        bool allStores,
        CancellationToken cancellationToken = default);

    Task<SchedulingRunDto?> GetRunAsync(int runId, CancellationToken cancellationToken = default);

    /// <summary>Trang "Báo cáo" of a store: daily forecast / actual / hours from the payroll year start to the end of W+2.</summary>
    Task<StoreReportDto> GetStoreReportAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default);

    /// <summary>Roster tuần board extras: weather, day events, actual TC, proficiency, month hours, previous week.</summary>
    Task<RosterBoardDto> GetRosterBoardAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default);

    /// <summary>Weekly trend of a store: weeks [week - 11, week + 4] that have a schedule, a forecast or actual bills.</summary>
    Task<IReadOnlyList<WeekTrendDto>> GetWeeklyTrendAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default);

    /// <summary>Hours lent / borrowed by a store in a week (sched.vw_secondment_hours).</summary>
    Task<SecondmentHoursDto> GetSecondmentHoursAsync(
        string storeCode,
        DateOnly weekStart,
        CancellationToken cancellationToken = default);
}

public interface ISchedulingRunService
{
    Task<SchedulingRunDto> StartRunAsync(
        StartSchedulingRunRequest request,
        string requestedByEmail,
        CancellationToken cancellationToken = default);

    /// <summary>Draft shift edits of a store-week: rule check (dry run) or one write; Python recomputes coverage / KPI, no optimiser run.</summary>
    Task<ShiftEditBatchResultDto> EditShiftsAsync(
        string storeCode,
        DateOnly weekStart,
        ShiftEditBatchRequest request,
        string editedByEmail,
        CancellationToken cancellationToken = default);

    /// <summary>"Cập nhật lịch": keep the stored roster (manual edits, unaffected days), re-plan only the days that changed
    /// busy / leave / secondment / employee data break; dry run = list the changes and the rule check.</summary>
    Task<ShiftEditBatchResultDto> UpdateScheduleAsync(
        string storeCode,
        DateOnly weekStart,
        bool dryRun,
        string editedByEmail,
        CancellationToken cancellationToken = default);

    /// <summary>Plans the store-week twice on CPCH in memory (by target / by coverage) and returns the KPIs; nothing is saved.</summary>
    Task<PriorityCompareDto> ComparePrioritiesAsync(string storeCode, DateOnly weekStart, CancellationToken cancellationToken = default);

    /// <summary>Back-test tab: scores the uploaded Palexy roster + the two engine plans on the actual cups and saves the result
    /// (sched.backtest_compare). Administrator only (the controller checks). Synchronous, ~20–40 s.</summary>
    Task<BacktestRunResultDto> RunBacktestCompareAsync(string storeCode, DateOnly weekStart, string palexyFilePath, string sourceName, string byEmail, CancellationToken cancellationToken = default);

    /// <summary>Swaps the active schedule with the parked version of the store-week (the active one, manual edits included, becomes the parked one).</summary>
    Task<ShiftEditBatchResultDto> SwitchVersionAsync(string storeCode, DateOnly weekStart, string byEmail, CancellationToken cancellationToken = default);
}

public interface ISchedulingFile2ExportService
{
    Task<File2ExportResult> ExportAsync(string storeCode, DateOnly weekStart, CancellationToken cancellationToken = default);
}

public interface IProficiencyService
{
    Task<IReadOnlyList<ProficiencyRowDto>> ListAsync(string storeCode, CancellationToken cancellationToken = default);

    Task<ProficiencyRowDto?> GetAsync(int employeeDbId, CancellationToken cancellationToken = default);

    Task<ProficiencyRowDto?> UpdateAsync(
        int employeeDbId,
        UpdateProficiencyRequest request,
        string updatedBy,
        CancellationToken cancellationToken = default);
}

/// <summary>Shift edit requests waiting for an AM / OM (TCPH outside the band after a SM's manual edits).</summary>
public interface IScheduleApprovalService
{
    bool NeedsApproval(ShiftCheckSummaryDto? before, ShiftCheckSummaryDto? after);
    Task<int> CreateAsync(
        string storeCode,
        DateOnly weekStart,
        IReadOnlyList<ShiftEditRequest> edits,
        ShiftCheckSummaryDto? before,
        ShiftCheckSummaryDto? after,
        string? note,
        string requestedBy,
        CancellationToken cancellationToken = default);
    Task<IReadOnlyList<ScheduleEditRequestDto>> ListAsync(
        IReadOnlyCollection<string>? stores,
        string? status,
        string? storeCode,
        DateOnly? weekStart,
        CancellationToken cancellationToken = default);
    Task<ScheduleEditRequestDto?> GetAsync(int id, CancellationToken cancellationToken = default);
    Task<IReadOnlyList<ShiftEditRequest>> GetEditsAsync(int id, CancellationToken cancellationToken = default);
    Task<bool> DecideAsync(int id, string status, string decidedBy, string? note, CancellationToken cancellationToken = default);
    Task<int> CountPendingAsync(IReadOnlyCollection<string>? stores, string? requestedBy, CancellationToken cancellationToken = default);
}

/// <summary>Chain-wide demand method (sched.demand_method_setting). Applies to the next "Tạo lịch" only.</summary>
public record BacktestRunResultDto(bool Ok, string? Message);

public record BacktestCompareItemDto(string StoreCode, DateOnly WeekStart, string? SourceFile, DateTime CreatedAt, string? CreatedBy);

/// <summary>Back-test results written by `python -m auto_scheduling compare3` (sched.backtest_compare). Read only.</summary>
public interface IBacktestService
{
    Task<IReadOnlyList<BacktestCompareItemDto>> ListAsync(CancellationToken cancellationToken = default);
    /// <summary>Raw JSON payload of one store-week, null when none.</summary>
    Task<string?> GetPayloadAsync(string storeCode, DateOnly weekStart, CancellationToken cancellationToken = default);
}

public interface IDemandMethodService
{
    Task<DemandMethodSettingDto> GetAsync(CancellationToken cancellationToken = default);
    Task<DemandMethodSettingDto> SetAsync(string method, string? note, string changedBy, CancellationToken cancellationToken = default);
}
