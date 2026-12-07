using Dapper;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using WorkforcePlanning.Application.DTOs;
using WorkforcePlanning.Application.Interfaces;
using WorkforcePlanning.Domain.Entities;
using WorkforcePlanning.Infrastructure.Persistence;

namespace WorkforcePlanning.Infrastructure.Services;

public class EmployeeSecondmentService : IEmployeeSecondmentService
{
    private readonly WorkforcePlanningDbContext _db;
    private readonly IValidator<CreateEmployeeSecondmentRequest> _createValidator;
    private readonly IValidator<UpdateEmployeeSecondmentRequest> _updateValidator;

    public EmployeeSecondmentService(
        WorkforcePlanningDbContext db,
        IValidator<CreateEmployeeSecondmentRequest> createValidator,
        IValidator<UpdateEmployeeSecondmentRequest> updateValidator)
    {
        _db = db;
        _createValidator = createValidator;
        _updateValidator = updateValidator;
    }

    public async Task<PagedResult<EmployeeSecondmentListItemDto>> ListPagedAsync(
        int page,
        int pageSize,
        string? search,
        string? plantCode,
        string? status,
        IReadOnlyCollection<string>? accessiblePlantCodes,
        CancellationToken cancellationToken = default)
    {
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 5, 100);

        var q = _db.EmployeeSecondments.AsNoTracking()
            .Include(s => s.Employee)
            .ThenInclude(e => e!.Plant)
            .Include(s => s.ReceivingStore)
            .AsQueryable();

        if (accessiblePlantCodes is not null)
        {
            if (accessiblePlantCodes.Count == 0)
            {
                return new PagedResult<EmployeeSecondmentListItemDto>
                {
                    Items = [],
                    Total = 0,
                    Page = page,
                    PageSize = pageSize
                };
            }

            // home store (lends) or receiving store (approves / receives)
            q = q.Where(s => accessiblePlantCodes.Contains(s.HomePlantCode) || accessiblePlantCodes.Contains(s.ReceivingStoreCode));
        }

        if (!string.IsNullOrWhiteSpace(plantCode))
        {
            var code = plantCode.Trim();
            q = q.Where(s => s.HomePlantCode == code || s.ReceivingStoreCode == code);
        }

        if (!string.IsNullOrWhiteSpace(status))
        {
            var st = status.Trim();
            q = q.Where(s => s.Status == st);
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            q = q.Where(s =>
                s.Employee != null && (
                    s.Employee.FullName.Contains(term)
                    || s.Employee.EmployeeNumber.ToString().Contains(term)
                    || s.HomePlantCode.Contains(term)
                    || s.ReceivingStoreCode.Contains(term)
                    || (s.ReceivingStore != null && s.ReceivingStore.Name.Contains(term))));
        }

        var total = await q.CountAsync(cancellationToken);
        var rows = await q
            .OrderByDescending(s => s.StartDate)
            .ThenByDescending(s => s.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(cancellationToken);

        var items = rows.Select(MapToListItem).ToList();
        await AddDecisionsAsync(items, cancellationToken);
        return new PagedResult<EmployeeSecondmentListItemDto>
        {
            Items = items,
            Total = total,
            Page = page,
            PageSize = pageSize
        };
    }

    public Task<EmployeeSecondmentListItemDto?> GetAsync(int id, CancellationToken cancellationToken = default) =>
        LoadListItemAsync(id, cancellationToken);

    public async Task<EmployeeSecondmentListItemDto> CreateAsync(
        int employeeId,
        CreateEmployeeSecondmentRequest request,
        string updatedBy,
        bool autoApprove,
        CancellationToken cancellationToken = default)
    {
        await _createValidator.ValidateAndThrowAsync(request, cancellationToken);

        var employee = await _db.Employees.AsNoTracking()
            .FirstOrDefaultAsync(e => e.Id == employeeId, cancellationToken)
            ?? throw new InvalidOperationException("Không tìm thấy nhân viên.");

        var start = DateOnly.Parse(request.StartDate);
        var end = DateOnly.Parse(request.EndDate);
        var storeCode = request.ReceivingStoreCode.Trim();

        await EnsureReceivingStoreAsync(storeCode, cancellationToken);

        if (string.Equals(storeCode, employee.PlantCode, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Store nhận phải khác plant gốc của nhân viên.");

        await EnsureNoOverlappingActiveAsync(employeeId, start, end, excludeId: null, cancellationToken);

        var now = DateTimeOffset.UtcNow;
        var entity = new EmployeeSecondment
        {
            EmployeeId = employeeId,
            HomePlantCode = employee.PlantCode,
            ReceivingStoreCode = storeCode,
            StartDate = start,
            EndDate = end,
            Status = autoApprove ? SecondmentStatuses.Active : SecondmentStatuses.Pending,
            CreatedAt = now,
            UpdatedAt = now,
            UpdatedBy = updatedBy
        };

        _db.EmployeeSecondments.Add(entity);
        await SaveWithDecisionAsync(entity, autoApprove ? "auto" : "request", null, updatedBy, cancellationToken);

        return await LoadListItemAsync(entity.Id, cancellationToken)
            ?? throw new InvalidOperationException("Không tải được bản ghi sau khi tạo.");
    }

    public async Task<EmployeeSecondmentListItemDto?> UpdateAsync(
        int id,
        UpdateEmployeeSecondmentRequest request,
        string updatedBy,
        bool autoApprove,
        CancellationToken cancellationToken = default)
    {
        await _updateValidator.ValidateAndThrowAsync(request, cancellationToken);

        var entity = await _db.EmployeeSecondments
            .Include(s => s.Employee)
            .FirstOrDefaultAsync(s => s.Id == id, cancellationToken);
        if (entity is null) return null;

        if (entity.Status is not (SecondmentStatuses.Active or SecondmentStatuses.Pending))
            throw new InvalidOperationException("Chỉ sửa được điều động đang Active hoặc chờ duyệt.");

        var start = DateOnly.Parse(request.StartDate);
        var end = DateOnly.Parse(request.EndDate);
        var storeCode = request.ReceivingStoreCode.Trim();

        await EnsureReceivingStoreAsync(storeCode, cancellationToken);

        if (entity.Employee is not null
            && string.Equals(storeCode, entity.Employee.PlantCode, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Store nhận phải khác plant gốc của nhân viên.");

        await EnsureNoOverlappingActiveAsync(entity.EmployeeId, start, end, excludeId: id, cancellationToken);

        var changed = entity.ReceivingStoreCode != storeCode || entity.StartDate != start || entity.EndDate != end;
        entity.ReceivingStoreCode = storeCode;
        entity.StartDate = start;
        entity.EndDate = end;
        entity.UpdatedAt = DateTimeOffset.UtcNow;
        entity.UpdatedBy = updatedBy;
        // a change the receiving store has not seen goes back to it; the creator who manages it approves at once
        string? action = null;
        if (autoApprove && entity.Status == SecondmentStatuses.Pending)
            (entity.Status, action) = (SecondmentStatuses.Active, "auto");
        else if (!autoApprove && changed)
            (entity.Status, action) = (SecondmentStatuses.Pending, "request");

        if (action is null) await _db.SaveChangesAsync(cancellationToken);
        else await SaveWithDecisionAsync(entity, action, null, updatedBy, cancellationToken);
        return await LoadListItemAsync(id, cancellationToken);
    }

    public async Task<EmployeeSecondmentListItemDto?> CancelAsync(
        int id,
        string updatedBy,
        CancellationToken cancellationToken = default)
    {
        var entity = await _db.EmployeeSecondments.FirstOrDefaultAsync(s => s.Id == id, cancellationToken);
        if (entity is null) return null;

        if (entity.Status == SecondmentStatuses.Cancelled)
            return await LoadListItemAsync(id, cancellationToken);

        entity.Status = SecondmentStatuses.Cancelled;
        entity.UpdatedAt = DateTimeOffset.UtcNow;
        entity.UpdatedBy = updatedBy;
        await _db.SaveChangesAsync(cancellationToken);

        return await LoadListItemAsync(id, cancellationToken);
    }

    public async Task<IReadOnlyList<EmployeeSecondmentListItemDto>> ListPendingForReceivingAsync(
        IReadOnlyCollection<string>? receivingStores,
        CancellationToken cancellationToken = default)
    {
        if (receivingStores is { Count: 0 }) return [];
        var q = _db.EmployeeSecondments.AsNoTracking()
            .Include(s => s.Employee).ThenInclude(e => e!.Plant)
            .Include(s => s.ReceivingStore)
            .Where(s => s.Status == SecondmentStatuses.Pending);
        if (receivingStores is not null)
            q = q.Where(s => receivingStores.Contains(s.ReceivingStoreCode));
        var rows = await q.OrderBy(s => s.StartDate).ThenBy(s => s.Id).ToListAsync(cancellationToken);
        var items = rows.Select(MapToListItem).ToList();
        await AddDecisionsAsync(items, cancellationToken);
        return items;
    }

    public async Task<EmployeeSecondmentListItemDto?> ApproveAsync(int id, string decidedBy, string? note, CancellationToken cancellationToken = default)
    {
        var entity = await _db.EmployeeSecondments.FirstOrDefaultAsync(s => s.Id == id, cancellationToken);
        if (entity is null) return null;
        if (entity.Status != SecondmentStatuses.Pending)
            throw new InvalidOperationException("Điều động này không còn chờ duyệt.");
        await EnsureNoOverlappingActiveAsync(entity.EmployeeId, entity.StartDate, entity.EndDate, excludeId: id, cancellationToken);
        entity.Status = SecondmentStatuses.Active;
        entity.UpdatedAt = DateTimeOffset.UtcNow;          // schedules of both stores become "cũ" -> Cập nhật lịch
        entity.UpdatedBy = decidedBy;
        await SaveWithDecisionAsync(entity, "approve", note, decidedBy, cancellationToken);
        return await LoadListItemAsync(id, cancellationToken);
    }

    public async Task<EmployeeSecondmentListItemDto?> RejectAsync(int id, string decidedBy, string? note, CancellationToken cancellationToken = default)
    {
        var entity = await _db.EmployeeSecondments.FirstOrDefaultAsync(s => s.Id == id, cancellationToken);
        if (entity is null) return null;
        if (entity.Status != SecondmentStatuses.Pending)
            throw new InvalidOperationException("Điều động này không còn chờ duyệt.");
        entity.Status = SecondmentStatuses.Rejected;
        entity.UpdatedAt = DateTimeOffset.UtcNow;
        entity.UpdatedBy = decidedBy;
        await SaveWithDecisionAsync(entity, "reject", note, decidedBy, cancellationToken);
        return await LoadListItemAsync(id, cancellationToken);
    }

    /// <summary>Entity change + one row of sched.secondment_decision (migration 0020) in one transaction.</summary>
    private async Task SaveWithDecisionAsync(EmployeeSecondment entity, string action, string? note, string by, CancellationToken ct)
    {
        await using var tx = await _db.Database.BeginTransactionAsync(ct);
        await _db.SaveChangesAsync(ct);
        await _db.Database.GetDbConnection().ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO sched.secondment_decision (SecondmentId, Action, Note, DecidedBy, DecidedAt)
            VALUES (@id, @a, @n, @by, CAST(SWITCHOFFSET(SYSDATETIMEOFFSET(), '+07:00') AS DATETIME2(0)))
            """,
            new { id = entity.Id, a = action, n = string.IsNullOrWhiteSpace(note) ? null : note.Trim(), by },
            tx.GetDbTransaction(), cancellationToken: ct));
        await tx.CommitAsync(ct);
    }

    /// <summary>Last approval step of each secondment (who asked / approved / rejected, reject reason).</summary>
    private async Task AddDecisionsAsync(List<EmployeeSecondmentListItemDto> items, CancellationToken ct)
    {
        if (items.Count == 0) return;
        var rows = await _db.Database.GetDbConnection().QueryAsync<(int SecondmentId, string Action, string? Note, string DecidedBy, DateTime DecidedAt)>(
            new CommandDefinition(
                """
                SELECT d.SecondmentId, d.Action, d.Note, d.DecidedBy, d.DecidedAt FROM sched.secondment_decision d
                WHERE d.Id IN (SELECT MAX(Id) FROM sched.secondment_decision WHERE SecondmentId IN @ids GROUP BY SecondmentId)
                """,
                new { ids = items.Select(i => i.Id).ToList() }, cancellationToken: ct));
        var last = rows.ToDictionary(r => r.SecondmentId);
        foreach (var i in items)
        {
            if (!last.TryGetValue(i.Id, out var d)) continue;
            i.DecisionAction = d.Action;
            i.DecisionBy = d.DecidedBy;
            i.DecisionAt = d.DecidedAt.ToString("yyyy-MM-dd HH:mm");
            i.DecisionNote = d.Note;
        }
    }

    private async Task EnsureReceivingStoreAsync(string storeCode, CancellationToken cancellationToken)
    {
        var store = await _db.Stores.AsNoTracking()
            .FirstOrDefaultAsync(s => s.Code == storeCode, cancellationToken);
        if (store is null)
            throw new InvalidOperationException("Store nhận không tồn tại.");
        if (!store.IsActive)
            throw new InvalidOperationException("Store nhận không còn hoạt động.");
    }

    private async Task EnsureNoOverlappingActiveAsync(
        int employeeId,
        DateOnly start,
        DateOnly end,
        int? excludeId,
        CancellationToken cancellationToken)
    {
        var q = _db.EmployeeSecondments.AsNoTracking()
            .Where(s =>
                s.EmployeeId == employeeId
                && (s.Status == SecondmentStatuses.Active || s.Status == SecondmentStatuses.Pending)
                && s.StartDate <= end
                && s.EndDate >= start);

        if (excludeId is not null)
            q = q.Where(s => s.Id != excludeId.Value);

        if (await q.AnyAsync(cancellationToken))
            throw new InvalidOperationException("Nhân viên đã có điều động Active / chờ duyệt trùng khoảng ngày.");
    }

    private async Task<EmployeeSecondmentListItemDto?> LoadListItemAsync(int id, CancellationToken cancellationToken)
    {
        var entity = await _db.EmployeeSecondments.AsNoTracking()
            .Include(s => s.Employee)
            .ThenInclude(e => e!.Plant)
            .Include(s => s.ReceivingStore)
            .FirstOrDefaultAsync(s => s.Id == id, cancellationToken);
        if (entity is null) return null;
        var item = MapToListItem(entity);
        await AddDecisionsAsync([item], cancellationToken);
        return item;
    }

    private static EmployeeSecondmentListItemDto MapToListItem(EmployeeSecondment s) =>
        new()
        {
            Id = s.Id,
            EmployeeId = s.EmployeeId,
            EmployeeNumber = s.Employee?.EmployeeNumber ?? 0,
            FullName = s.Employee?.FullName ?? string.Empty,
            HomePlantCode = s.HomePlantCode,
            HomePlantName = s.Employee?.Plant?.Name,
            ReceivingStoreCode = s.ReceivingStoreCode,
            ReceivingStoreName = s.ReceivingStore?.Name,
            StartDate = s.StartDate.ToString("O"),
            EndDate = s.EndDate.ToString("O"),
            Status = s.Status,
            CreatedAt = s.CreatedAt,
            UpdatedAt = s.UpdatedAt,
            UpdatedBy = s.UpdatedBy
        };
}