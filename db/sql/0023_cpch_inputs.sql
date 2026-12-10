-- CPCH inputs [DECISION 09-Dec-2026, Thanh].
-- sched.vw_engine_forecast (hourly, migration 0002) is kept for .NET / reports.
-- The engine stops reading it: both TCPH and CPCH use sched.vw_engine_forecast_30min.

CREATE TABLE sched.cup_sale_type_channel (
    SaleType NVARCHAR(80) NOT NULL CONSTRAINT PK_cup_sale_type_channel PRIMARY KEY, -- LOWER(TRIM(sale_type))
    Channel NVARCHAR(20) NOT NULL,                    -- INSTORE / DELIVERY / EXCLUDED / AHM_SPLIT
    Note NVARCHAR(200) NULL,
    CONSTRAINT CK_cup_sale_type_channel CHECK (Channel IN (N'INSTORE', N'DELIVERY', N'EXCLUDED', N'AHM_SPLIT'))
);
GO

-- NULL sale_type is EXCLUDED in code (R-11); it cannot be a primary key.
INSERT INTO sched.cup_sale_type_channel (SaleType, Channel, Note) VALUES
    (N'to have in',          N'INSTORE',   N'quầy'),
    (N'zalo mini app',       N'AHM_SPLIT', N'is_ahm = 0 -> In-store, is_ahm = 1 -> Delivery'),
    (N'pl rewards',          N'AHM_SPLIT', N'is_ahm = 0 -> In-store, is_ahm = 1 -> Delivery'),
    (N'delivery - grab',     N'DELIVERY',  N'3P'),
    (N'delivery - now',      N'DELIVERY',  N'3P'),
    (N'befood',              N'DELIVERY',  N'3P'),
    (N'xanh ngon',           N'DELIVERY',  N'3P'),
    (N'delivery - gojek',    N'DELIVERY',  N'3P'),
    (N'delivery - baemin',   N'DELIVERY',  N'3P'),
    (N'call center',         N'DELIVERY',  N'Own'),
    (N'website',             N'DELIVERY',  N'Own'),
    (N'delivery - phuc long', N'DELIVERY', N'Own'),
    (N'đào tạo',             N'EXCLUDED',  NULL),
    (N'qa',                  N'EXCLUDED',  NULL),
    (N'r&d',                 N'EXCLUDED',  NULL);
GO

-- raw cups / bills at 30-minute grain, after channel mapping (sync-cup-per-tc)
CREATE TABLE sched.actual_cups_30min (
    StoreCode NVARCHAR(10) NOT NULL,
    BusinessDate DATE NOT NULL,
    SlotStartMin INT NOT NULL,                        -- phút từ 00:00, bội số 30 (360 = 06:00)
    Channel NVARCHAR(20) NOT NULL,                    -- INSTORE / DELIVERY
    Bills INT NOT NULL,
    Cups DECIMAL(14,3) NOT NULL,
    LoadedAt DATETIME2(0) NOT NULL,                   -- giờ Việt Nam
    LoadedBy NVARCHAR(256) NOT NULL,
    CONSTRAINT PK_actual_cups_30min PRIMARY KEY (StoreCode, BusinessDate, SlotStartMin, Channel),
    CONSTRAINT CK_actual_cups_30min CHECK (
        Channel IN (N'INSTORE', N'DELIVERY')
        AND SlotStartMin BETWEEN 0 AND 1410 AND SlotStartMin % 30 = 0
        AND Bills >= 0 AND Cups >= 0)
);
GO

-- normal-day cup per TC, one cell per store x snapshot x channel x weekday x hour (R-08, R-09).
-- Special days are not cells here: the engine multiplies the normal-day value by sched.cup_uplift (R-10).
CREATE TABLE sched.cup_per_tc (
    StoreCode NVARCHAR(10) NOT NULL,
    WindowStart DATE NOT NULL,                        -- ngày sớm nhất trong cửa sổ của level đã dùng
    WindowEnd DATE NOT NULL,                          -- D-1 lúc tính (khóa snapshot); engine lấy snapshot mới nhất có WindowEnd < week_start
    Channel NVARCHAR(20) NOT NULL,                    -- INSTORE / DELIVERY
    Weekday TINYINT NOT NULL,                         -- 1 = T2 .. 7 = CN
    Hour TINYINT NOT NULL,                            -- 0..23 (2 slot 30 phút của giờ dùng chung cup per TC)
    Bills INT NOT NULL,                               -- bill của level đã dùng (CupPerTc = Cups / Bills)
    Cups DECIMAL(14,3) NOT NULL,
    CupPerTc DECIMAL(6,3) NOT NULL,
    FallbackLevel TINYINT NOT NULL,                   -- 0 thứ x giờ, 1 T2-T6 / T7-CN x giờ, 2 cả tuần x giờ, 3 cả ngày store x kênh
    CellBills INT NOT NULL,                           -- bill của ô thứ x giờ (L0), lý do lùi level
    ComputedAt DATETIME2(0) NOT NULL,
    ComputedBy NVARCHAR(256) NOT NULL,
    CONSTRAINT PK_cup_per_tc PRIMARY KEY (StoreCode, WindowEnd, Channel, Weekday, Hour),
    CONSTRAINT CK_cup_per_tc CHECK (
        Channel IN (N'INSTORE', N'DELIVERY')
        AND Weekday BETWEEN 1 AND 7 AND Hour BETWEEN 0 AND 23
        AND FallbackLevel BETWEEN 0 AND 3
        AND Bills > 0 AND Cups >= 0 AND CellBills >= 0 AND CupPerTc >= 0)
);
GO

-- special days (R-26): skipped by the normal-day window, event days of the uplift.
-- FORECAST rows are added by sync-cup-per-tc from forecast day_type <> 'NORMAL'; SEED = days before forecast had day_type.
CREATE TABLE sched.special_day (
    [Date] DATE NOT NULL,
    EventKey NVARCHAR(60) NOT NULL,                   -- MEGA, VIETNAMESE_TEACHERS_DAY, ...
    DayType NVARCHAR(10) NOT NULL,                    -- MEGA / SOCIAL
    Source NVARCHAR(10) NOT NULL,                     -- SEED / FORECAST
    Note NVARCHAR(200) NULL,
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_special_day_CreatedAt DEFAULT (CAST(SYSDATETIMEOFFSET() AT TIME ZONE 'SE Asia Standard Time' AS DATETIME2(0))),
    CONSTRAINT PK_special_day PRIMARY KEY ([Date], EventKey),
    CONSTRAINT CK_special_day CHECK (DayType IN (N'MEGA', N'SOCIAL') AND Source IN (N'SEED', N'FORECAST'))
);
GO

-- SEED (interim until Giang sends the forecast event calendar, Q-04): 01/2024 -> 25/10/2026.
-- MEGA = day = month (01/01 .. 12/12); SOCIAL = 20/11 VIETNAMESE_TEACHERS_DAY.
WITH y AS (SELECT v FROM (VALUES (2024), (2025), (2026)) t(v)),
     m AS (SELECT v FROM (VALUES (1),(2),(3),(4),(5),(6),(7),(8),(9),(10),(11),(12)) t(v))
INSERT INTO sched.special_day ([Date], EventKey, DayType, Source, Note)
SELECT DATEFROMPARTS(y.v, m.v, m.v), N'MEGA', N'MEGA', N'SEED', N'double day (seed tạm, Q-04)'
FROM y CROSS JOIN m
WHERE DATEFROMPARTS(y.v, m.v, m.v) < '2026-10-26'
UNION ALL
SELECT DATEFROMPARTS(y.v, 11, 20), N'VIETNAMESE_TEACHERS_DAY', N'SOCIAL', N'SEED', N'20/11 (seed tạm, Q-04)'
FROM y
WHERE DATEFROMPARTS(y.v, 11, 20) < '2026-10-26';
GO

-- special-day uplift per store x channel x event (R-10); StoreCode '*' = chain (all stores pooled).
-- Uplift = (EventCups / EventBills) / (BaseCups / BaseBills), whole days. Engine: store row if EventBills >= 100, else '*'.
CREATE TABLE sched.cup_uplift (
    StoreCode NVARCHAR(10) NOT NULL,
    EventType NVARCHAR(10) NOT NULL,                  -- MEGA / SOCIAL
    EventKey NVARCHAR(60) NOT NULL,
    Channel NVARCHAR(20) NOT NULL,                    -- INSTORE / DELIVERY
    EventDates NVARCHAR(400) NOT NULL,                -- 'YYYY-MM-DD,...' ngày sự kiện đã dùng
    EventBills INT NOT NULL,
    EventCups DECIMAL(16,3) NOT NULL,
    BaseBills INT NOT NULL,
    BaseCups DECIMAL(16,3) NOT NULL,
    Uplift DECIMAL(6,3) NOT NULL,
    ComputedAt DATETIME2(0) NOT NULL,
    CONSTRAINT PK_cup_uplift PRIMARY KEY (StoreCode, EventType, EventKey, Channel, ComputedAt),
    CONSTRAINT CK_cup_uplift CHECK (
        EventType IN (N'MEGA', N'SOCIAL') AND Channel IN (N'INSTORE', N'DELIVERY')
        AND EventBills > 0 AND BaseBills > 0 AND Uplift >= 0)
);
GO

CREATE TABLE sched.cup_per_tc_run (
    RunId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_cup_per_tc_run PRIMARY KEY,
    StartedAt DATETIME2(0) NOT NULL,
    FinishedAt DATETIME2(0) NULL,
    WindowStart DATE NULL,
    WindowEnd DATE NULL,
    StoreCount INT NULL,
    [RowCount] INT NULL,
    UnmappedSaleTypes NVARCHAR(MAX) NULL,             -- vd "shopee food: 120"
    Status NVARCHAR(20) NOT NULL,                     -- running / done / failed
    Message NVARCHAR(2000) NULL,
    RunBy NVARCHAR(256) NOT NULL
);
GO

CREATE VIEW sched.vw_engine_forecast_30min AS
SELECT
    f.plan_run_id, f.iso_week, f.week_start, f.store_id, f.forecast_date, f.slot, f.slot_start, f.hour,
    f.day_of_week, f.day_type, f.event_key, f.store_age_layer, f.tc_dine_in, f.tc_delivery, f.tc_p50, f.tc_p90,
    f.is_peak, f.forecast_origin, f.forecast_run_id, f.bill_cutoff_date, f.method_version, f.created_at
FROM dbo.v_forecast_tc_30min_current f;
GO

CREATE VIEW sched.vw_engine_cup_per_tc AS
SELECT StoreCode, WindowStart, WindowEnd, Channel, Weekday, Hour,
       Bills, Cups, CupPerTc, FallbackLevel, CellBills, ComputedAt
FROM sched.cup_per_tc;
GO

CREATE VIEW sched.vw_actual_cups_30min AS
SELECT StoreCode, BusinessDate, SlotStartMin, Channel, Bills, Cups
FROM sched.actual_cups_30min;
GO

CREATE VIEW sched.vw_engine_cup_uplift AS
SELECT StoreCode, EventType, EventKey, Channel, EventDates, EventBills, EventCups, BaseBills, BaseCups, Uplift, ComputedAt
FROM sched.cup_uplift;
GO
