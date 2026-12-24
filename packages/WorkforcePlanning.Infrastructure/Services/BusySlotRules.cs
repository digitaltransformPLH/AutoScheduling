using WorkforcePlanning.Domain.Entities;

namespace WorkforcePlanning.Infrastructure.Services;

/// <summary>Several busy rows of one employee on one day are fine (06:00-11:00 and 16:00-22:00) when they do not overlap;
/// a leave day (AL) is the whole day, so it stands alone [REQUEST 24-Dec-2026].</summary>
public static class BusySlotRules
{
    /// <summary>Why `slot` cannot stand next to `other` (same employee, store and day); null = both can be kept.</summary>
    public static string? Conflict(EmployeeAvailabilitySlot slot, EmployeeAvailabilitySlot other)
    {
        if (slot.IsPaidLeave || other.IsPaidLeave)
            return slot.IsPaidLeave && other.IsPaidLeave
                ? "Nhân viên đã có nghỉ phép (AL) trong ngày này."
                : "Ngày nghỉ phép (AL) là bận cả ngày, không nhập thêm giờ bận cùng ngày.";
        // no time = busy / free all day in old rows: treat as the whole day
        if (slot.BusyFrom is not { } a || slot.BusyTo is not { } b || other.BusyFrom is not { } c || other.BusyTo is not { } d || (a < d && c < b))
            return $"Trùng giờ với lịch bận {other.BusyFrom:HH\\:mm}–{other.BusyTo:HH\\:mm} đã có trong ngày này.";
        return null;
    }
}
