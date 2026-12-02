-- 0015 Giờ công theo tháng (kỳ lương 26 -> 25) trong báo cáo Khu vực, kiểu "Báo cáo thời gian làm việc" Palexy:
-- * sched.vw_working_time_daily: 1 dòng / nguồn / store / nhân viên / ngày.
--   Nguồn "Lịch" = sched.ScheduleRoster của lịch đã xếp được (ngày "Làm" + "Nghỉ phép"; người mượn tính cho store nhận,
--   ngày "Đi hỗ trợ" ở store gốc = 0h). Nguồn "Chấm công" = sched.actual_attendance (bảng chấm công HR).
--   Ngày OFF / không xếp ca vẫn có dòng (0h) để biết ngày đó đã có dữ liệu.

CREATE VIEW sched.vw_working_time_daily AS
SELECT N'Lịch' AS Source, r.StoreCode, r.WorkDate, r.EmployeeId, r.EmployeeName, r.Position, r.EmploymentType,
       CAST(CASE WHEN r.DayType IN (N'Làm', N'Nghỉ phép') THEN r.Hours ELSE 0 END AS DECIMAL(6,2)) AS PaidHours,
       CAST(CASE WHEN r.DayType = N'Nghỉ phép' THEN r.Hours ELSE 0 END AS DECIMAL(6,2)) AS PaidLeaveHours,
       CAST(CASE WHEN r.DayType = N'Làm' THEN r.Hours ELSE 0 END AS DECIMAL(6,2)) AS WorkHours,
       CAST(0 AS DECIMAL(6,2)) AS OtHours
FROM sched.ScheduleRoster r
JOIN sched.ScheduleWeeks w ON w.StoreCode = r.StoreCode AND w.WeekStart = r.WeekStart
WHERE w.Status = N'Nháp'
UNION ALL
SELECT N'Chấm công', a.StoreCode, a.WorkDate, a.EmployeeId, a.EmployeeName, a.Position,
       CASE WHEN a.IsPt = 1 THEN N'PT' ELSE N'FT' END,
       CAST(a.PaidHours AS DECIMAL(6,2)), CAST(a.PaidLeaveHours AS DECIMAL(6,2)), CAST(a.ActualHours AS DECIMAL(6,2)),
       CAST(a.OtHours AS DECIMAL(6,2))
FROM sched.actual_attendance a;
GO
