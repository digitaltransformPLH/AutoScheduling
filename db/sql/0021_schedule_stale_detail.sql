-- "Lịch cũ, cần cập nhật" with its reasons [DECISION 07-Dec-2026, Thanh]:
-- * sched.vw_schedule_stale_detail: one row per input change made after the schedule (ScheduleWeeks.CreatedAt), with the
--   employee and a Vietnamese description, shown under the warning on "Lịch làm việc".
-- * A cancelled / rejected secondment only counts when it was in force when the schedule was made (else the schedule
--   never had it: 2184 week 07/12 warned for a secondment rejected by the receiving store). In force = its last decision
--   before the schedule was 'auto' / 'approve', or it has no decision at all (made before approvals, 0020) and existed then.
-- * sched.vw_schedule_stale keeps its columns, now counted from the detail view.

CREATE OR ALTER VIEW sched.vw_schedule_stale_detail AS
SELECT w.StoreCode, w.WeekStart, w.CreatedAt AS ScheduledAt, c.Kind, c.EmployeeId, c.EmployeeName, c.Detail, c.ChangedAt
FROM sched.ScheduleWeeks w
CROSS APPLY (
    SELECT 'secondment' AS Kind, CAST(e.EmployeeNumber AS NVARCHAR(20)) AS EmployeeId, e.FullName AS EmployeeName,
           CONCAT(N'Đi hỗ trợ ', s.HomePlantCode, N' → ', s.ReceivingStoreCode, N' ',
                  FORMAT(s.StartDate, 'dd/MM'), CASE WHEN s.EndDate <> s.StartDate THEN CONCAT(N'–', FORMAT(s.EndDate, 'dd/MM')) END,
                  N': ', CASE s.Status WHEN N'Active' THEN N'đã duyệt / đổi ngày' WHEN N'Cancelled' THEN N'đã hủy'
                                       WHEN N'Rejected' THEN N'store nhận từ chối' ELSE s.Status END) AS Detail,
           CAST(SWITCHOFFSET(s.UpdatedAt, '+07:00') AS DATETIME2(0)) AS ChangedAt
    FROM dbo.employee_secondment s
    LEFT JOIN dbo.dim_employee e ON e.Id = s.EmployeeId
    OUTER APPLY (
        SELECT TOP 1 d.Action FROM sched.secondment_decision d
        WHERE d.SecondmentId = s.Id AND d.DecidedAt <= w.CreatedAt
        ORDER BY d.DecidedAt DESC, d.Id DESC
    ) last_before
    WHERE (s.HomePlantCode = w.StoreCode OR s.ReceivingStoreCode = w.StoreCode)
      AND s.StartDate <= w.WeekEnd AND s.EndDate >= w.WeekStart
      AND (s.Status = N'Active'
           OR (s.Status IN (N'Cancelled', N'Rejected')
               AND CAST(SWITCHOFFSET(s.CreatedAt, '+07:00') AS DATETIME2(0)) <= w.CreatedAt
               AND (last_before.Action IN ('auto', 'approve')
                    OR NOT EXISTS (SELECT 1 FROM sched.secondment_decision d2 WHERE d2.SecondmentId = s.Id))))
    UNION ALL
    SELECT 'availability', CAST(a.EmployeeNumber AS NVARCHAR(20)), e.FullName,
           CONCAT(N'Lịch bận ', FORMAT(a.WorkDate, 'dd/MM'), N': ',
                  CASE WHEN a.IsPaidLeave = 1 THEN N'nghỉ phép (AL)'
                       WHEN a.BusyFrom IS NULL AND a.BusyTo IS NULL THEN N'rảnh'
                       ELSE CONCAT(N'bận ', FORMAT(CAST(a.BusyFrom AS DATETIME), 'HH:mm'), N'–', FORMAT(CAST(a.BusyTo AS DATETIME), 'HH:mm')) END),
           CAST(SWITCHOFFSET(a.UpdatedAt, '+07:00') AS DATETIME2(0))
    FROM dbo.employee_availability_slot a
    LEFT JOIN dbo.dim_employee e ON e.Id = a.EmployeeId
    WHERE a.PlantCode = w.StoreCode AND a.WeekStartMonday = COALESCE(w.AvailabilityWeek, w.WeekStart)
) c
WHERE c.ChangedAt > w.CreatedAt;
GO

ALTER VIEW sched.vw_schedule_stale AS
SELECT StoreCode, WeekStart, ScheduledAt,
       MAX(ChangedAt) AS ChangedAt, COUNT(*) AS ChangeCount,
       SUM(CASE WHEN Kind = 'secondment' THEN 1 ELSE 0 END) AS SecondmentChanges,
       SUM(CASE WHEN Kind = 'availability' THEN 1 ELSE 0 END) AS AvailabilityChanges
FROM sched.vw_schedule_stale_detail
GROUP BY StoreCode, WeekStart, ScheduledAt;
GO
