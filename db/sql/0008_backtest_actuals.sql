-- Back-test / pilot "kế hoạch vs thực tế" [DECISION 30-Nov-2026, Thanh]: actual data loaded by
-- `python -m auto_scheduling load-actuals`; read by `python -m auto_scheduling backtest`.

-- actual bills per store x business date x hour (POS / BI export)
CREATE TABLE sched.actual_tc_hourly (
    StoreCode NVARCHAR(10) NOT NULL,
    BusinessDate DATE NOT NULL,
    Hour TINYINT NOT NULL,                            -- slot start 0..23
    Tc DECIMAL(9,1) NOT NULL,
    FileName NVARCHAR(260) NULL,
    LoadedAt DATETIME2(0) NOT NULL,                   -- giờ Việt Nam
    LoadedBy NVARCHAR(256) NOT NULL,
    CONSTRAINT PK_actual_tc_hourly PRIMARY KEY (StoreCode, BusinessDate, Hour),
    CONSTRAINT CK_actual_tc_hourly CHECK (Hour BETWEEN 0 AND 23 AND Tc >= 0)
);
GO

-- actual rosters: Source = SM_PLAN (File 2 "Upload Phân Công" the SM uploaded) or ATTENDANCE (chấm công: giờ vào/ra)
CREATE TABLE sched.actual_roster (
    Source NVARCHAR(20) NOT NULL,
    StoreCode NVARCHAR(10) NOT NULL,
    WorkDate DATE NOT NULL,
    EmployeeId NVARCHAR(20) NOT NULL,
    EmployeeName NVARCHAR(200) NULL,
    DayType NVARCHAR(20) NOT NULL,                    -- Làm / OFF / Nghỉ
    StartTime TIME(0) NULL,
    EndTime TIME(0) NULL,                             -- <= StartTime: ends the next day
    ShiftCode NVARCHAR(20) NULL,
    FileName NVARCHAR(260) NULL,
    LoadedAt DATETIME2(0) NOT NULL,
    LoadedBy NVARCHAR(256) NOT NULL,
    CONSTRAINT PK_actual_roster PRIMARY KEY (Source, StoreCode, WorkDate, EmployeeId),
    CONSTRAINT CK_actual_roster_Source CHECK (Source IN (N'SM_PLAN', N'ATTENDANCE'))
);
GO

CREATE VIEW sched.vw_actual_tc_hourly AS SELECT StoreCode, BusinessDate, Hour, Tc FROM sched.actual_tc_hourly;
GO
CREATE VIEW sched.vw_actual_roster AS
SELECT Source, StoreCode, WorkDate, EmployeeId, EmployeeName, DayType, StartTime, EndTime, ShiftCode FROM sched.actual_roster;
GO
