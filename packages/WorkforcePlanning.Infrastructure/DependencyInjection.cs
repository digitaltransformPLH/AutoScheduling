using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using WorkforcePlanning.Application.Interfaces;
using WorkforcePlanning.Application.Options;
using WorkforcePlanning.Domain.Constants;
using WorkforcePlanning.Domain.Entities;
using WorkforcePlanning.Infrastructure.Persistence;
using WorkforcePlanning.Infrastructure.Services;

namespace WorkforcePlanning.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration configuration)
    {
        var connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? "Server=localhost;Database=WorkforcePlanning;Trusted_Connection=True;TrustServerCertificate=True;";

        services.AddDbContext<WorkforcePlanningDbContext>(options =>
            options
                .UseSqlServer(connectionString)
                // When we add new HasData entries for RBAC, older DBs may have pending model changes.
                // For this app scenario, we want the background seeding to still run.
                .ConfigureWarnings(w => w.Ignore(RelationalEventId.PendingModelChangesWarning)));

        services.AddHttpContextAccessor();
        services.AddScoped<ICurrentUserService, CurrentUserService>();
        services.AddScoped<IAuthService, AuthService>();
        services.AddScoped<IPublishService, PublishService>();
        services.AddScoped<IUserAdminService, UserAdminService>();
        services.AddScoped<IRoleAdminService, RoleAdminService>();
        services.AddScoped<StoreOrgServiceHelper>();
        services.AddScoped<IStoreQueryService, StoreQueryService>();
        services.AddScoped<IPersonQueryService, PersonQueryService>();
        services.AddScoped<IAmOmAssignmentService, AmOmAssignmentService>();
        services.AddScoped<IEmployeeAdminService, EmployeeAdminService>();
        services.AddScoped<IEmployeeSecondmentService, EmployeeSecondmentService>();
        services.AddScoped<IEmployeeActivityService, EmployeeActivityService>();
        services.AddScoped<IEmployeeAvailabilityService, EmployeeAvailabilityService>();
        services.AddScoped<IStoreConfigService, StoreConfigService>();
        services.AddScoped<IZonePlanningService, ZonePlanningService>();
        services.AddScoped<ISchedulingReadService, SchedulingReadService>();
        services.AddScoped<ISchedulingRunService, SchedulingRunService>();
        services.AddScoped<ISchedulingFile2ExportService, SchedulingFile2ExportService>();
        services.AddScoped<IProficiencyService, ProficiencyService>();
        services.AddScoped<IScheduleApprovalService, ScheduleApprovalService>();
        services.AddScoped<IDemandMethodService, DemandMethodService>();
        services.AddScoped<IBacktestService, BacktestService>();

        return services;
    }

    /// <summary>
    /// Migrate DB and ensure admin user from Auth options exists.
    /// </summary>
    public static async Task EnsureRbacSeedAsync(IServiceProvider services)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<WorkforcePlanningDbContext>();
        await db.Database.MigrateAsync();

        var logger = scope.ServiceProvider.GetService<ILoggerFactory>()?.CreateLogger("StoreOrgSeed");
        await StoreOrgSeedService.EnsureSeedAsync(db, logger);

        // Permission names + roles Admin / OM / AM / SM before the org users are seeded into OM / AM.
        await EnsurePermissionCatalogAsync(db, cancellationToken: default);

        var auth = scope.ServiceProvider.GetRequiredService<IOptions<AuthOptions>>().Value;
        var authOptions = scope.ServiceProvider.GetRequiredService<IOptions<AuthOptions>>();
        await OrgUserSeedService.EnsureSeedAsync(db, authOptions, logger, cancellationToken: default);
        await OrgUserSeedService.MoveLegacyManagersAsync(db, logger, cancellationToken: default);

        var email = (auth.AdminEmail ?? "admin@phuclong.com").Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(email)) return;

        var adminRole = await db.Roles.FirstOrDefaultAsync(r => r.Name == RoleNames.Admin);
        if (adminRole is null) return;

        var storeManagePerm = await db.Permissions.FirstOrDefaultAsync(p => p.Code == PermissionCodes.StoreManage);
        if (storeManagePerm is not null
            && !await db.RolePermissions.AnyAsync(rp => rp.RoleId == adminRole.Id && rp.PermissionId == storeManagePerm.Id))
        {
            db.RolePermissions.Add(new RolePermission { RoleId = adminRole.Id, PermissionId = storeManagePerm.Id });
            await db.SaveChangesAsync();
        }

        var hasher = new PasswordHasher<User>();
        var user = await db.Users.FirstOrDefaultAsync(u => u.Email == email);
        if (user is null)
        {
            user = new User
            {
                Email = email,
                DisplayName = string.IsNullOrWhiteSpace(auth.AdminDisplayName) ? "Administrator" : auth.AdminDisplayName.Trim(),
                RoleId = adminRole.Id,
                AllStores = true,
                IsActive = true
            };
            user.PasswordHash = hasher.HashPassword(user, string.IsNullOrWhiteSpace(auth.AdminPassword) ? "Admin@123" : auth.AdminPassword);
            db.Users.Add(user);
        }
        else
        {
            user.RoleId = adminRole.Id;
            user.AllStores = true;
            user.IsActive = true;
            if (!string.IsNullOrWhiteSpace(auth.AdminDisplayName))
                user.DisplayName = auth.AdminDisplayName.Trim();
        }

        await db.SaveChangesAsync();
    }

    /// <summary>
    /// Runtime data only (no EF migration): every catalog permission exists with its current Vietnamese name, roles
    /// OM / AM / SM exist, Administrator has every permission. A role OM / AM / SM gets its default set only while it
    /// has no permission at all, so later changes on the Roles page are kept.
    /// </summary>
    private static async Task EnsurePermissionCatalogAsync(WorkforcePlanningDbContext db, CancellationToken cancellationToken)
    {
        var perms = await db.Permissions.ToListAsync(cancellationToken);
        foreach (var (code, name) in PermissionCodes.Catalog)
        {
            var p = perms.FirstOrDefault(x => string.Equals(x.Code, code, StringComparison.OrdinalIgnoreCase));
            if (p is null)
                db.Permissions.Add(new Permission { Code = code, Name = name });
            else if (p.Name != name)
                p.Name = name;
        }
        await db.SaveChangesAsync(cancellationToken);

        var adminRole = await db.Roles.FirstOrDefaultAsync(r => r.Name == RoleNames.Admin, cancellationToken);
        if (adminRole is not null)
            await EnsureRolePermissionsAsync(db, adminRole.Id, PermissionCodes.All, cancellationToken);

        var defaults = new (string Role, string Description, string[] Perms)[]
        {
            (RoleNames.Om, "Operation Manager: lịch và báo cáo các store trong vùng, cấu hình cửa hàng", PermissionCodes.AreaDefaults),
            (RoleNames.Am, "Area Manager: lịch và báo cáo các store phụ trách, cấu hình cửa hàng", PermissionCodes.AreaDefaults),
            (RoleNames.Sm, "Store Manager: nhập dữ liệu, tạo lịch và sửa ca của store", PermissionCodes.SmDefaults),
        };
        foreach (var (name, description, codes) in defaults)
        {
            var role = await db.Roles.FirstOrDefaultAsync(r => r.Name == name, cancellationToken);
            if (role is null)
            {
                role = new Role { Name = name, Description = description, IsSystem = false };
                db.Roles.Add(role);
                await db.SaveChangesAsync(cancellationToken);
            }
            else if (string.IsNullOrWhiteSpace(role.Description))
            {
                role.Description = description;
                await db.SaveChangesAsync(cancellationToken);
            }

            if (!await db.RolePermissions.AnyAsync(rp => rp.RoleId == role.Id, cancellationToken))
                await EnsureRolePermissionsAsync(db, role.Id, codes, cancellationToken);
        }
    }

    private static async Task EnsureRolePermissionsAsync(
        WorkforcePlanningDbContext db,
        int roleId,
        IEnumerable<string> permCodes,
        CancellationToken cancellationToken)
    {
        var permIds = await db.Permissions
            .Where(p => permCodes.Contains(p.Code))
            .Select(p => p.Id)
            .ToListAsync(cancellationToken);

        foreach (var permId in permIds)
        {
            if (await db.RolePermissions.AnyAsync(rp => rp.RoleId == roleId && rp.PermissionId == permId, cancellationToken))
                continue;

            db.RolePermissions.Add(new RolePermission { RoleId = roleId, PermissionId = permId });
        }

        await db.SaveChangesAsync(cancellationToken);
    }
}
