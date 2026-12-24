-- 0039 [REQUEST 24-Dec-2026, Thanh]
-- 1) Lịch bận: one employee may have several busy rows on one day (06:00-11:00 and 16:00-22:00). The EF index
--    (PlantCode, EmployeeNumber, WorkDate) was UNIQUE, so a file with 2 rows failed as a whole. Same index, not unique.
--    The EF model keeps IsUnique (EF migrations are not ours); overlapping rows are refused by the API (BusySlotRules).
-- 2) Phê duyệt lịch: an AM / OM approves every schedule of their stores, edited or not, inside or outside the CPCH target.
--    A decision holds for one version of the schedule (VersionAt = last time it was created / updated / edited); any later
--    change puts the schedule back to Pending.

DROP INDEX IX_employee_availability_slot_PlantCode_EmployeeNumber_WorkDate ON dbo.employee_availability_slot;
GO
CREATE INDEX IX_employee_availability_slot_PlantCode_EmployeeNumber_WorkDate
    ON dbo.employee_availability_slot (PlantCode, EmployeeNumber, WorkDate);
GO

CREATE TABLE sched.schedule_approval (
    Id        INT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_schedule_approval PRIMARY KEY,
    StoreCode NVARCHAR(10)  NOT NULL,
    WeekStart DATE          NOT NULL,
    VersionAt DATETIME2(0)  NOT NULL,          -- version of the schedule the decision is about
    Status    NVARCHAR(20)  NOT NULL CONSTRAINT CK_schedule_approval_Status CHECK (Status IN (N'Approved', N'Returned')),
    Note      NVARCHAR(500) NULL,
    DecidedBy NVARCHAR(256) NOT NULL,
    DecidedAt DATETIME2(0)  NOT NULL           -- Vietnam time
);
GO
CREATE INDEX IX_schedule_approval_week ON sched.schedule_approval (StoreCode, WeekStart, Id);
GO

CREATE VIEW sched.vw_schedule_approval AS
SELECT w.StoreCode, w.WeekStart, w.WeekEnd, w.LaborHours, w.WeeklyCpch, w.ErrorCount, w.WarningCount, w.CreatedAt, w.CreatedBy,
       v.VersionAt,
       (SELECT COUNT(*) FROM sched.ScheduleRoster r WHERE r.StoreCode = w.StoreCode AND r.WeekStart = w.WeekStart AND r.IsManual = 1) AS ManualShifts,
       (SELECT COUNT(*) FROM sched.schedule_edit_request q WHERE q.StoreCode = w.StoreCode AND q.WeekStart = w.WeekStart AND q.Status = N'Pending') AS PendingEdits,
       CASE WHEN d.VersionAt = v.VersionAt THEN d.Status ELSE N'Pending' END AS Status,
       d.Status AS LastDecision, d.DecidedBy, d.DecidedAt, d.Note AS DecisionNote
FROM sched.ScheduleWeeks w
CROSS APPLY (
    SELECT CAST(MAX(x.At) AS DATETIME2(0)) AS VersionAt
    FROM (SELECT w.CreatedAt AS At
          UNION ALL
          SELECT l.EditedAt FROM sched.schedule_edit_log l WHERE l.StoreCode = w.StoreCode AND l.WeekStart = w.WeekStart) x
) v
OUTER APPLY (
    SELECT TOP 1 a.Status, a.VersionAt, a.DecidedBy, a.DecidedAt, a.Note
    FROM sched.schedule_approval a
    WHERE a.StoreCode = w.StoreCode AND a.WeekStart = w.WeekStart
    ORDER BY a.Id DESC
) d;
GO
