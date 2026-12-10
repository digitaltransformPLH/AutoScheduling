-- Spec 001 (CPCH demand + 30-min grid), migration 0024: demand-method switch + outputs of the 30-min engine.
-- Strictly additive: new tables / views / nullable columns only; no column of a view the .NET app reads is renamed or
-- dropped. Views that SELECT * on a changed table are refreshed (sp_refreshview).
-- Old rows keep NULL in the new columns (NULL DemandMethod = TCPH, schedule made before the feature).

-- chain-wide demand method, append-only: the latest row (highest Id) is the current value (R-01)
CREATE TABLE sched.demand_method_setting (
    Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_demand_method_setting PRIMARY KEY,
    Method NVARCHAR(10) NOT NULL,
    ChangedBy NVARCHAR(256) NOT NULL,
    ChangedAt DATETIME2(0) NOT NULL,                  -- giờ Việt Nam
    Note NVARCHAR(200) NULL,
    CONSTRAINT CK_demand_method_setting_Method CHECK (Method IN (N'cpch', N'tcph'))
);
GO

-- seed per spec: CPCH is the default. Until the CPCH engine (phase P3) is deployed an Administrator / OPS writes a
-- 'tcph' row right after this migration (CLI `demand-method --set tcph`, plan "Rollout" step 2).
INSERT INTO sched.demand_method_setting (Method, ChangedBy, ChangedAt, Note)
VALUES (N'cpch', N'system', CAST(SYSDATETIMEOFFSET() AT TIME ZONE 'SE Asia Standard Time' AS DATETIME2(0)), N'seed migration 0024');
GO

CREATE VIEW sched.vw_demand_method_current AS
SELECT TOP 1 Id, Method, ChangedBy, ChangedAt, Note
FROM sched.demand_method_setting
ORDER BY Id DESC;
GO

CREATE VIEW sched.vw_demand_method_history AS
SELECT Id, Method, ChangedBy, ChangedAt, Note
FROM sched.demand_method_setting;
GO

-- which method each run / schedule used (R-02)
ALTER TABLE sched.engine_run ADD DemandMethod NVARCHAR(10) NULL;
GO

CREATE OR ALTER VIEW sched.vw_engine_runs AS
SELECT RunId, StoreCode, WeekStart, AvailabilityWeek, Status, Assessment, Message, RequestedBy, RequestedAt, StartedAt, FinishedAt,
       DemandMethod
FROM sched.engine_run;
GO

ALTER TABLE sched.ScheduleWeeks ADD
    DemandMethod NVARCHAR(10) NULL,
    CpchTarget DECIMAL(5,2) NULL,
    StoreIsb DECIMAL(4,2) NULL,
    WeeklyCpch DECIMAL(9,2) NULL,
    CpchInTarget BIT NULL,
    ForecastCups DECIMAL(12,1) NULL,
    CupPerTcWindowEnd DATE NULL;
GO

ALTER TABLE sched.ScheduleDailySummary ADD
    ForecastCups DECIMAL(10,1) NULL,
    Cpch DECIMAL(9,2) NULL,
    CpchInTarget BIT NULL,
    CpchHoursMin DECIMAL(6,1) NULL,
    CpchHoursMax DECIMAL(6,1) NULL;
GO

ALTER TABLE sched.schedule_edit_request ADD
    DemandMethod NVARCHAR(10) NULL,
    CpchTarget DECIMAL(8,2) NULL,
    CpchMin DECIMAL(8,2) NULL,
    CpchMax DECIMAL(8,2) NULL,
    CpchBefore DECIMAL(8,2) NULL,
    CpchAfter DECIMAL(8,2) NULL;
GO

-- 30-min coverage (R-18); sched.ScheduleHourlyCoverage keeps its schema and gets the hourly roll-up of these rows
CREATE TABLE sched.ScheduleSlotCoverage (
    StoreCode NVARCHAR(10) NOT NULL,
    WeekStart DATE NOT NULL,
    WorkDate DATE NOT NULL,
    Weekday NVARCHAR(10) NOT NULL,
    SlotStartMin INT NOT NULL,                        -- phút bắt đầu slot tính từ 00:00 (420 = 07:00)
    TimeSlot NVARCHAR(11) NOT NULL,                   -- 07:00-07:30
    ForecastTc DECIMAL(10,2) NOT NULL,
    ForecastTcInstore DECIMAL(10,2) NULL,             -- CPCH (P3)
    ForecastTcDelivery DECIMAL(10,2) NULL,
    CupPerTcInstore DECIMAL(6,3) NULL,
    CupPerTcDelivery DECIMAL(6,3) NULL,
    ForecastCups DECIMAL(10,2) NULL,
    LaborHours DECIMAL(8,3) NULL,                     -- giờ công cần trong slot (người-giờ)
    NeededStaff INT NOT NULL,
    ScheduledStaff INT NOT NULL,
    ManagersOnDuty INT NOT NULL,
    MissingStaff INT NOT NULL,
    Status NVARCHAR(20) NOT NULL,                     -- Đủ người / Dư người / Thiếu người / Thiếu quản lý
    IsPeak BIT NOT NULL,
    SkillNote NVARCHAR(300) NULL,
    CONSTRAINT PK_ScheduleSlotCoverage PRIMARY KEY (StoreCode, WorkDate, SlotStartMin),
    CONSTRAINT FK_ScheduleSlotCoverage_ScheduleWeeks FOREIGN KEY (StoreCode, WeekStart)
        REFERENCES sched.ScheduleWeeks (StoreCode, WeekStart) ON DELETE CASCADE
);
CREATE INDEX IX_ScheduleSlotCoverage_Week ON sched.ScheduleSlotCoverage (StoreCode, WeekStart);
GO

CREATE VIEW sched.vw_schedule_slot AS
SELECT StoreCode, WeekStart, WorkDate, Weekday, SlotStartMin, TimeSlot, ForecastTc, ForecastTcInstore, ForecastTcDelivery,
       CupPerTcInstore, CupPerTcDelivery, ForecastCups, LaborHours, NeededStaff, ScheduledStaff, ManagersOnDuty, MissingStaff,
       Status, IsPeak, SkillNote
FROM sched.ScheduleSlotCoverage;
GO

EXEC sp_refreshview N'sched.vw_schedule_week';
GO
EXEC sp_refreshview N'sched.vw_schedule_daily';
GO
EXEC sp_refreshview N'sched.vw_schedule_hourly';
GO
