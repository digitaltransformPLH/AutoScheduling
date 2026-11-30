-- Phase 2 [DECISION 30-Nov-2026, Thanh]
-- * ScheduleRoster.OffReason: why an employee has no shift (OFF bận / OFF tuần / OFF do đã đủ người / Store đóng cửa).
-- * ScheduleRoster.SupportStore: receiving store on a secondment day ("Đi hỗ trợ") at the home store. The hours belong to
--   the receiving store; File 2 (uploaded by the home store) takes that day's shift from the receiving store's roster.
-- * Skill check from the Proficiency Chart (6 stations): ScheduleWeeks.SkillCoveragePct, ScheduleHourlyCoverage.SkillNote,
--   table dbo.employee_proficiency (imported by SM in the .NET app) + views.
-- * sched.vw_schedule_stale: rosters older than a secondment change of their store-week ("lịch cũ, cần chạy lại").
-- * sched.vw_secondment_hours: hours lent / borrowed per store-week (tracking).

ALTER TABLE sched.ScheduleRoster ADD OffReason NVARCHAR(30) NULL, SupportStore NVARCHAR(10) NULL;
GO
ALTER TABLE sched.ScheduleWeeks ADD SkillCoveragePct DECIMAL(5,1) NULL;
GO
ALTER TABLE sched.ScheduleHourlyCoverage ADD SkillNote NVARCHAR(300) NULL;
GO

-- SELECT * views keep the column list of their creation time
EXEC sp_refreshview N'sched.vw_schedule_roster';
EXEC sp_refreshview N'sched.vw_schedule_hourly';
EXEC sp_refreshview N'sched.vw_schedule_week';
GO

-- Proficiency Chart: one row per employee x station, level 1..3 (3 = đạt ISB level 3). No row = not assessed.
IF OBJECT_ID(N'dbo.employee_proficiency', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.employee_proficiency (
        EmployeeId   INT            NOT NULL CONSTRAINT FK_employee_proficiency_employee REFERENCES dbo.dim_employee (Id),
        Station      NVARCHAR(20)   NOT NULL,
        Level        TINYINT        NOT NULL,
        AssessedOn   DATE           NULL,
        UpdatedAt    DATETIMEOFFSET NOT NULL CONSTRAINT DF_employee_proficiency_UpdatedAt DEFAULT (SYSDATETIMEOFFSET()),
        UpdatedBy    NVARCHAR(256)  NOT NULL,
        CONSTRAINT PK_employee_proficiency PRIMARY KEY (EmployeeId, Station),
        CONSTRAINT CK_employee_proficiency_Level CHECK (Level BETWEEN 1 AND 3),
        CONSTRAINT CK_employee_proficiency_Station CHECK (Station IN (N'TEA_COFFEE', N'TOPPING', N'BREAD', N'CASHIER', N'LOBBY', N'PRESENTER'))
    );
END
GO

CREATE VIEW sched.vw_engine_proficiency AS
SELECT CAST(e.EmployeeNumber AS NVARCHAR(20)) AS employee_id, e.PlantCode AS store_id, p.Station AS station, p.Level AS level,
       p.AssessedOn AS assessed_on
FROM dbo.employee_proficiency p
JOIN dbo.dim_employee e ON e.Id = p.EmployeeId;
GO

-- one row per employee (assessed or not), stations pivoted: the Proficiency page
CREATE VIEW sched.vw_input_proficiency AS
SELECT e.PlantCode AS StoreCode, e.Id AS EmployeeDbId, CAST(e.EmployeeNumber AS NVARCHAR(20)) AS EmployeeId, e.FullName AS EmployeeName,
       e.Position, e.EmploymentType, e.Status,
       MAX(CASE WHEN p.Station = N'TEA_COFFEE' THEN p.Level END) AS TeaCoffee,
       MAX(CASE WHEN p.Station = N'TOPPING' THEN p.Level END) AS Topping,
       MAX(CASE WHEN p.Station = N'BREAD' THEN p.Level END) AS Bread,
       MAX(CASE WHEN p.Station = N'CASHIER' THEN p.Level END) AS Cashier,
       MAX(CASE WHEN p.Station = N'LOBBY' THEN p.Level END) AS Lobby,
       MAX(CASE WHEN p.Station = N'PRESENTER' THEN p.Level END) AS Presenter,
       MAX(p.AssessedOn) AS AssessedOn, MAX(p.UpdatedAt) AS UpdatedAt, MAX(p.UpdatedBy) AS UpdatedBy
FROM dbo.dim_employee e
LEFT JOIN dbo.employee_proficiency p ON p.EmployeeId = e.Id
GROUP BY e.PlantCode, e.Id, e.EmployeeNumber, e.FullName, e.Position, e.EmploymentType, e.Status;
GO

-- store-weeks whose roster is older than a secondment change touching them (home or receiving store)
CREATE VIEW sched.vw_schedule_stale AS
SELECT w.StoreCode, w.WeekStart, w.CreatedAt AS ScheduledAt,
       MAX(CAST(SWITCHOFFSET(s.UpdatedAt, '+07:00') AS DATETIME2(0))) AS ChangedAt, COUNT(*) AS ChangeCount
FROM sched.ScheduleWeeks w
JOIN dbo.employee_secondment s
  ON (s.HomePlantCode = w.StoreCode OR s.ReceivingStoreCode = w.StoreCode)
 AND s.StartDate <= w.WeekEnd AND s.EndDate >= w.WeekStart
WHERE CAST(SWITCHOFFSET(s.UpdatedAt, '+07:00') AS DATETIME2(0)) > w.CreatedAt
GROUP BY w.StoreCode, w.WeekStart, w.CreatedAt;
GO

-- one row per employee x secondment day: home-store "Đi hỗ trợ" rows joined to the receiving store's roster, plus
-- receiving-store rows whose home store has no roster for that week. Hours = hours worked at the receiving store.
CREATE VIEW sched.vw_secondment_hours AS
SELECT h.WeekStart, h.WorkDate, h.Weekday, h.StoreCode AS HomeStore, h.SupportStore AS ReceivingStore, h.EmployeeId,
       h.EmployeeName, h.Position, h.EmploymentType,
       x.DayType AS ReceivingDayType, x.StartTime, x.EndTime, x.ShiftCode, ISNULL(x.Hours, 0) AS Hours,
       CAST(CASE WHEN x.EmployeeId IS NULL THEN 0 ELSE 1 END AS BIT) AS ReceivingScheduled,
       CAST(1 AS BIT) AS HomeScheduled
FROM sched.ScheduleRoster h
LEFT JOIN sched.ScheduleRoster x ON x.StoreCode = h.SupportStore AND x.WorkDate = h.WorkDate AND x.EmployeeId = h.EmployeeId
WHERE h.DayType = N'Đi hỗ trợ' AND h.SupportStore IS NOT NULL
UNION ALL
SELECT x.WeekStart, x.WorkDate, x.Weekday, x.HomeStore, x.StoreCode, x.EmployeeId, x.EmployeeName, x.Position, x.EmploymentType,
       x.DayType, x.StartTime, x.EndTime, x.ShiftCode, x.Hours, CAST(1 AS BIT), CAST(0 AS BIT)
FROM sched.ScheduleRoster x
WHERE x.HomeStore IS NOT NULL AND x.DayType <> N'Ở store gốc'
  AND NOT EXISTS (SELECT 1 FROM sched.ScheduleRoster h
                  WHERE h.StoreCode = x.HomeStore AND h.WorkDate = x.WorkDate AND h.EmployeeId = x.EmployeeId
                    AND h.DayType = N'Đi hỗ trợ');
GO
