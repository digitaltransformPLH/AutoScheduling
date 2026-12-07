-- "Lịch cũ, cần cập nhật" also when the busy data (lịch bận) changes after the schedule was made [DECISION 07-Dec-2026, Thanh].
-- Before: only secondment changes (0006). A busy row counts when it belongs to the store and to the week whose busy data
-- the schedule uses (ScheduleWeeks.AvailabilityWeek, the schedule week itself outside back-test) and was created /
-- updated after ScheduleWeeks.CreatedAt. "Cập nhật lịch" (engine update.py) rewrites CreatedAt, which clears the warning.
-- A busy row deleted one by one leaves no trace here (an Excel import deletes + inserts, so it is seen).
-- Same columns as before (StoreCode, WeekStart, ScheduledAt, ChangedAt, ChangeCount) + SecondmentChanges / AvailabilityChanges.

ALTER VIEW sched.vw_schedule_stale AS
SELECT w.StoreCode, w.WeekStart, w.CreatedAt AS ScheduledAt,
       MAX(c.ChangedAt) AS ChangedAt, COUNT(*) AS ChangeCount,
       SUM(CASE WHEN c.Kind = 'secondment' THEN 1 ELSE 0 END) AS SecondmentChanges,
       SUM(CASE WHEN c.Kind = 'availability' THEN 1 ELSE 0 END) AS AvailabilityChanges
FROM sched.ScheduleWeeks w
CROSS APPLY (
    SELECT 'secondment' AS Kind, CAST(SWITCHOFFSET(s.UpdatedAt, '+07:00') AS DATETIME2(0)) AS ChangedAt
    FROM dbo.employee_secondment s
    WHERE (s.HomePlantCode = w.StoreCode OR s.ReceivingStoreCode = w.StoreCode)
      AND s.StartDate <= w.WeekEnd AND s.EndDate >= w.WeekStart
    UNION ALL
    SELECT 'availability', CAST(SWITCHOFFSET(a.UpdatedAt, '+07:00') AS DATETIME2(0))
    FROM dbo.employee_availability_slot a
    WHERE a.PlantCode = w.StoreCode AND a.WeekStartMonday = COALESCE(w.AvailabilityWeek, w.WeekStart)
) c
WHERE c.ChangedAt > w.CreatedAt
GROUP BY w.StoreCode, w.WeekStart, w.CreatedAt;
GO
