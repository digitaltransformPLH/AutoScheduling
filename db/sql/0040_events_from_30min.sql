-- 0040 [REQUEST 24-Dec-2026, Thanh] Noel / Tết Dương lịch hiện "Ngày thường" trên trang Lịch làm việc.
-- dbo.forecast_tc_hourly (bảng giờ cũ) dừng ở 20/12/2026; loại ngày / sự kiện nay nằm trong forecast 30 phút, cùng nguồn engine đang đọc.
-- Cùng lý do: HasForecast của store chỉ có trong forecast 30 phút (2287, 2214) bị báo thiếu forecast.

CREATE OR ALTER VIEW sched.vw_store_day_event AS
SELECT CAST(store_id AS NVARCHAR(20)) AS StoreCode, forecast_date AS WorkDate,
       MAX(day_type) AS DayType, MAX(event_key) AS EventKey
FROM sched.vw_engine_forecast_30min
GROUP BY store_id, forecast_date;
GO

CREATE OR ALTER VIEW sched.vw_store_list AS
SELECT
    s.store_id                AS StoreCode,
    s.short_name              AS StoreName,
    s.opening_time            AS OpeningTime,
    s.closing_time            AS ClosingTime,
    s.tcph_target             AS TcphTarget,
    (SELECT COUNT(*) FROM dbo.dim_employee e WHERE e.PlantCode = s.store_id AND e.Status = N'Active') AS EmployeeCount,
    CAST(CASE WHEN fc.store_id IS NOT NULL THEN 1 ELSE 0 END AS BIT) AS HasForecast,
    CAST(CASE WHEN s.opening_time IS NOT NULL
              AND EXISTS (SELECT 1 FROM dbo.dim_employee e WHERE e.PlantCode = s.store_id AND e.Status = N'Active') THEN 1 ELSE 0 END AS BIT) AS ReadyToSchedule,
    (SELECT COUNT(*) FROM sched.ScheduleWeeks w WHERE w.StoreCode = s.store_id) AS ScheduledWeeks
FROM sched.vw_engine_store s
LEFT JOIN (SELECT DISTINCT store_id FROM sched.vw_engine_forecast_30min) fc ON fc.store_id = s.store_id  -- EXISTS per store: 5-6 s
WHERE s.is_active = 1;
GO
