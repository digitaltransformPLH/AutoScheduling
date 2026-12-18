-- Forecast weeks offered by the .NET app now come from the 30-minute forecast the engine reads
-- (dbo.v_forecast_tc_30min_current via sched.vw_engine_forecast_30min); the hourly table stopped at 20-Dec-2026 while the
-- 30-minute one already reached 03-Jan-2027 [18-Dec-2026]. Same columns as before.
CREATE OR ALTER VIEW sched.vw_forecast_weeks AS
SELECT week_start AS WeekStart, COUNT(DISTINCT store_id) AS StoreCount, MAX(created_at) AS CreatedAt, MAX(method_version) AS MethodVersion
FROM sched.vw_engine_forecast_30min
GROUP BY week_start;
GO
