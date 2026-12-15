-- "Lịch cũ, cần cập nhật" also when an off-floor activity (training / business trip / meeting, spec 002) is added, changed
-- or deleted after the schedule was made. Same columns as 0022 (Kind = 'activity'); vw_schedule_stale counts from this view.

CREATE OR ALTER VIEW sched.vw_schedule_stale_detail AS
WITH today AS (SELECT CAST(SWITCHOFFSET(SYSDATETIMEOFFSET(), '+07:00') AS DATE) AS d),
active_day AS (           -- Active secondment, one row per day of the schedule weeks
    SELECT s.Id, CAST(e.EmployeeNumber AS NVARCHAR(20)) AS EmployeeId, e.FullName, s.HomePlantCode, s.ReceivingStoreCode,
           dd.WorkDate, CAST(SWITCHOFFSET(s.UpdatedAt, '+07:00') AS DATETIME2(0)) AS ChangedAt
    FROM dbo.employee_secondment s
    JOIN dbo.dim_employee e ON e.Id = s.EmployeeId
    CROSS APPLY (
        SELECT DISTINCT r.WorkDate FROM sched.ScheduleRoster r
        WHERE r.StoreCode IN (s.HomePlantCode, s.ReceivingStoreCode) AND r.WorkDate BETWEEN s.StartDate AND s.EndDate
    ) dd
    WHERE s.Status = N'Active'
)
SELECT w.StoreCode, w.WeekStart, w.CreatedAt AS ScheduledAt, c.Kind, c.EmployeeId, c.EmployeeName, c.Detail, c.ChangedAt
FROM sched.ScheduleWeeks w
CROSS APPLY (
    -- inputs changed after the schedule (0021)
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
      AND CAST(SWITCHOFFSET(s.UpdatedAt, '+07:00') AS DATETIME2(0)) > w.CreatedAt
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
      AND CAST(SWITCHOFFSET(a.UpdatedAt, '+07:00') AS DATETIME2(0)) > w.CreatedAt
    UNION ALL
    -- home store roster vs Active secondment (whenever the schedule was made)
    SELECT 'secondment_roster', ad.EmployeeId, ad.FullName,
           CONCAT(N'Đi hỗ trợ ', ad.HomePlantCode, N' → ', ad.ReceivingStoreCode, N' ', FORMAT(ad.WorkDate, 'dd/MM'),
                  N' nhưng lịch store gốc ghi "', COALESCE(r.DayType, N'không có dòng'), N'"',
                  CASE WHEN r.DayType = N'Làm' THEN CONCAT(N' ', FORMAT(CAST(r.StartTime AS DATETIME), 'HH:mm'), N'–',
                                                           FORMAT(CAST(r.EndTime AS DATETIME), 'HH:mm')) END),
           ad.ChangedAt
    FROM active_day ad
    JOIN sched.ScheduleRoster r ON r.StoreCode = ad.HomePlantCode AND r.EmployeeId = ad.EmployeeId AND r.WorkDate = ad.WorkDate
    WHERE ad.HomePlantCode = w.StoreCode AND ad.WorkDate BETWEEN w.WeekStart AND w.WeekEnd
      AND ad.WorkDate >= (SELECT d FROM today) AND r.DayType <> N'Đi hỗ trợ'
    UNION ALL
    SELECT 'secondment_roster', r.EmployeeId, r.EmployeeName,
           CONCAT(N'Lịch ghi "Đi hỗ trợ ', COALESCE(r.SupportStore, N'?'), N'" ', FORMAT(r.WorkDate, 'dd/MM'),
                  N' nhưng không còn điều động đã duyệt'),
           w.CreatedAt
    FROM sched.ScheduleRoster r
    WHERE r.StoreCode = w.StoreCode AND r.WeekStart = w.WeekStart AND r.DayType = N'Đi hỗ trợ'
      AND r.WorkDate >= (SELECT d FROM today)
      AND NOT EXISTS (SELECT 1 FROM active_day ad WHERE ad.EmployeeId = r.EmployeeId AND ad.WorkDate = r.WorkDate
                                                   AND ad.HomePlantCode = r.StoreCode)
    UNION ALL
    -- receiving store roster: the borrowed employee must be in it that day
    SELECT 'secondment_roster', ad.EmployeeId, ad.FullName,
           CONCAT(N'Được mượn từ ', ad.HomePlantCode, N' ngày ', FORMAT(ad.WorkDate, 'dd/MM'), N' nhưng lịch ',
                  CASE WHEN r.EmployeeId IS NULL THEN N'chưa có nhân viên này' ELSE CONCAT(N'ghi "', r.DayType, N'"') END),
           ad.ChangedAt
    FROM active_day ad
    LEFT JOIN sched.ScheduleRoster r ON r.StoreCode = ad.ReceivingStoreCode AND r.EmployeeId = ad.EmployeeId
                                    AND r.WorkDate = ad.WorkDate
    WHERE ad.ReceivingStoreCode = w.StoreCode AND ad.WorkDate BETWEEN w.WeekStart AND w.WeekEnd
      AND ad.WorkDate >= (SELECT d FROM today) AND (r.EmployeeId IS NULL OR r.DayType = N'Ở store gốc')
    UNION ALL
    -- the same employee works in two stores on the same day
    SELECT 'double_shift', r.EmployeeId, r.EmployeeName,
           CONCAT(N'Làm 2 ca ngày ', FORMAT(r.WorkDate, 'dd/MM'), N': ',
                  FORMAT(CAST(r.StartTime AS DATETIME), 'HH:mm'), N'–', FORMAT(CAST(r.EndTime AS DATETIME), 'HH:mm'),
                  N' ở ', r.StoreCode, N' và ', FORMAT(CAST(o.StartTime AS DATETIME), 'HH:mm'), N'–',
                  FORMAT(CAST(o.EndTime AS DATETIME), 'HH:mm'), N' ở ', o.StoreCode),
           w.CreatedAt
    FROM sched.ScheduleRoster r
    JOIN sched.ScheduleRoster o ON o.EmployeeId = r.EmployeeId AND o.WorkDate = r.WorkDate AND o.StoreCode <> r.StoreCode
                               AND o.DayType = N'Làm' AND o.EmployeeName = r.EmployeeName
    WHERE r.StoreCode = w.StoreCode AND r.WeekStart = w.WeekStart AND r.DayType = N'Làm'
      AND r.WorkDate >= (SELECT d FROM today)
      -- the receiving store of an Active secondment is right to have the shift: only the other store is flagged
      AND NOT EXISTS (SELECT 1 FROM active_day ad WHERE ad.EmployeeId = r.EmployeeId AND ad.WorkDate = r.WorkDate
                                                   AND ad.ReceivingStoreCode = r.StoreCode)
    UNION ALL
    -- shifts of someone no longer in the store's active employee list (and not borrowed that day)
    SELECT 'employee', r.EmployeeId, MAX(r.EmployeeName),
           CONCAT(N'Không còn trong danh sách nhân viên store, lịch vẫn có ca từ ', FORMAT(MIN(r.WorkDate), 'dd/MM')),
           w.CreatedAt
    FROM sched.ScheduleRoster r
    WHERE r.StoreCode = w.StoreCode AND r.WeekStart = w.WeekStart AND r.DayType = N'Làm'
      AND r.WorkDate >= (SELECT d FROM today)
      AND NOT EXISTS (SELECT 1 FROM dbo.dim_employee e WHERE CAST(e.EmployeeNumber AS NVARCHAR(20)) = r.EmployeeId
                                                      AND e.PlantCode = r.StoreCode AND e.Status = N'Active')
      AND NOT EXISTS (SELECT 1 FROM active_day ad WHERE ad.EmployeeId = r.EmployeeId AND ad.WorkDate = r.WorkDate
                                                   AND ad.ReceivingStoreCode = r.StoreCode)
    GROUP BY r.EmployeeId
    UNION ALL
    -- off-floor activity (training / business trip / meeting, spec 002) saved or changed after the schedule
    SELECT 'activity', a.EmployeeId, e.FullName,
           CONCAT(CASE a.ActivityType WHEN 'TRAINING' THEN N'Đi training' WHEN 'BUSINESS_TRIP' THEN N'Công tác' ELSE N'Họp' END, N' ',
                  FORMAT(a.WorkDate, 'dd/MM'),
                  CASE WHEN a.StartTime IS NOT NULL THEN CONCAT(N' ', FORMAT(CAST(a.StartTime AS DATETIME), 'HH:mm'), N'–', FORMAT(CAST(a.EndTime AS DATETIME), 'HH:mm')) END,
                  N': thêm / đổi hoạt động'),
           COALESCE(a.UpdatedAt, a.CreatedAt)
    FROM sched.employee_activity a
    LEFT JOIN dbo.dim_employee e ON CAST(e.EmployeeNumber AS NVARCHAR(20)) = a.EmployeeId AND e.PlantCode = a.StoreCode
    WHERE a.StoreCode = w.StoreCode AND a.WorkDate BETWEEN w.WeekStart AND w.WeekEnd
      AND COALESCE(a.UpdatedAt, a.CreatedAt) > w.CreatedAt
    UNION ALL
    -- the roster shows an activity that no longer exists (deleted after the schedule was made)
    SELECT 'activity', r.EmployeeId, r.EmployeeName,
           CONCAT(N'Lịch ghi hoạt động ngày ', FORMAT(r.WorkDate, 'dd/MM'), N' nhưng hoạt động đã bị xóa'),
           w.CreatedAt
    FROM sched.ScheduleRoster r
    WHERE r.StoreCode = w.StoreCode AND r.WeekStart = w.WeekStart AND r.ActivityType IS NOT NULL
      AND r.WorkDate >= (SELECT d FROM today)
      AND NOT EXISTS (SELECT 1 FROM sched.employee_activity a WHERE a.StoreCode = r.StoreCode AND a.EmployeeId = r.EmployeeId AND a.WorkDate = r.WorkDate)
) c;
GO

EXEC sp_refreshview N'sched.vw_schedule_stale';
GO
