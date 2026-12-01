-- 0010 Roster tuần (bố cục kiểu "Lịch làm việc" Palexy):
-- * sched.weather_daily: thời tiết theo ngày, theo tỉnh/thành của store (Open-Meteo), nạp bằng `auto_scheduling weather`.
-- * sched.vw_store_weather_daily: thời tiết theo store (dbo.dim_store_detail.City).
-- * sched.vw_store_day_event: loại ngày / sự kiện (holiday, double day...) từ bản forecast mới nhất của store-tuần.

CREATE TABLE sched.weather_daily (
    City          NVARCHAR(100) NOT NULL,
    WeatherDate   DATE          NOT NULL,
    Latitude      DECIMAL(8,4)  NOT NULL,
    Longitude     DECIMAL(8,4)  NOT NULL,
    WeatherCode   SMALLINT      NULL,      -- WMO code
    TempMax       DECIMAL(4,1)  NULL,
    TempMin       DECIMAL(4,1)  NULL,
    PrecipMm      DECIMAL(6,1)  NULL,
    PrecipProbMax TINYINT       NULL,      -- % (chỉ có ở API dự báo)
    Source        NVARCHAR(20)  NOT NULL,  -- forecast / archive
    LoadedAt      DATETIME2(0)  NOT NULL,
    LoadedBy      NVARCHAR(256) NOT NULL,
    CONSTRAINT PK_weather_daily PRIMARY KEY (City, WeatherDate)
);
GO

CREATE VIEW sched.vw_store_weather_daily AS
SELECT d.StoreCode, w.WeatherDate, w.WeatherCode, w.TempMax, w.TempMin, w.PrecipMm, w.PrecipProbMax, w.Source, w.LoadedAt
FROM dbo.dim_store_detail d
JOIN sched.weather_daily w ON w.City = d.City;
GO

CREATE VIEW sched.vw_store_day_event AS
WITH f AS (
    SELECT store_id, forecast_date, day_type, event_key, created_at,
           MAX(created_at) OVER (PARTITION BY store_id, week_start) AS latest
    FROM dbo.forecast_tc_hourly
)
SELECT CAST(store_id AS NVARCHAR(20)) AS StoreCode, forecast_date AS WorkDate,
       MAX(day_type) AS DayType, MAX(event_key) AS EventKey
FROM f
WHERE created_at = latest
GROUP BY store_id, forecast_date;
GO
