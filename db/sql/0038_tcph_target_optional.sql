-- 0038 TCPH target is no longer entered in "Cấu hình cửa hàng" [DECISION 22-Dec-2026]. dbo.ops_store_config.tcph_target is
-- EF-owned and NOT NULL, so a config saved without it holds 0: read 0 as "no target"; a store no longer needs one to be ready.

CREATE OR ALTER VIEW sched.vw_engine_store AS
SELECT
    s.Code                    AS store_id,
    s.Id                      AS store_db_id,
    s.Name                    AS short_name,
    s.IsActive                AS is_active,
    d.OpenTime                AS opening_time,
    d.CloseTime               AS closing_time,
    CAST(CASE WHEN d.OpenTime = N'00:00' AND d.CloseTime IN (N'24:00', N'23:59', N'00:00') THEN 1 ELSE 0 END AS BIT) AS is_24h,
    CAST(CASE WHEN N',' + ISNULL(b.ClosedWeekdays, N'') + N',' LIKE N'%,6,%' THEN 1 ELSE 0 END AS BIT) AS closed_sat,
    CAST(CASE WHEN N',' + ISNULL(b.ClosedWeekdays, N'') + N',' LIKE N'%,7,%' THEN 1 ELSE 0 END AS BIT) AS closed_sun,
    NULLIF(o.tcph_target, 0)  AS tcph_target,
    o.tcph_ceiling_mult,
    o.open_staff,
    o.close_staff,
    o.min_staff_per_slot,
    ISNULL(b.BeforeOpenMin, 30) AS before_open_min,
    ISNULL(b.AfterCloseMin, 30) AS after_close_min,
    NULLIF(b.ClosedWeekdays, N'') AS closed_weekdays
FROM dbo.dim_store s
LEFT JOIN dbo.dim_store_detail d ON d.StoreCode = s.Code
LEFT JOIN dbo.ops_store_config o ON o.store_id = s.Id
LEFT JOIN sched.store_open_buffer b ON b.StoreCode = s.Code
WHERE s.Code <> N'0001';
GO

CREATE OR ALTER VIEW sched.vw_store_list AS
SELECT
    s.store_id                AS StoreCode,
    s.short_name              AS StoreName,
    s.opening_time            AS OpeningTime,
    s.closing_time            AS ClosingTime,
    s.tcph_target             AS TcphTarget,
    (SELECT COUNT(*) FROM dbo.dim_employee e WHERE e.PlantCode = s.store_id AND e.Status = N'Active') AS EmployeeCount,
    CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.forecast_tc_hourly f WHERE f.store_id = s.store_id) THEN 1 ELSE 0 END AS BIT) AS HasForecast,
    CAST(CASE WHEN s.opening_time IS NOT NULL
              AND EXISTS (SELECT 1 FROM dbo.dim_employee e WHERE e.PlantCode = s.store_id AND e.Status = N'Active') THEN 1 ELSE 0 END AS BIT) AS ReadyToSchedule,
    (SELECT COUNT(*) FROM sched.ScheduleWeeks w WHERE w.StoreCode = s.store_id) AS ScheduledWeeks
FROM sched.vw_engine_store s
WHERE s.is_active = 1;
GO

EXEC sp_refreshview N'sched.vw_store_org';
