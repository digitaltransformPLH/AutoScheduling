-- Hoạt động ngoài quầy (training / công tác / họp) [spec 002]: nhân viên có công ở store nhưng không đứng quầy.
-- * sched.employee_activity: 1 nhân viên x 1 ngày; StartTime / EndTime NULL = cả ngày. PaidHours = giờ tính công.
-- * sched.vw_engine_activity: engine đọc (cả ngày = như nghỉ phép: không xếp ca; khung giờ = giờ bận).
-- * sched.ScheduleRoster: ActivityType + ActivityHours / Start / End. Cả ngày: DayType = N'Hoạt động' (Hours = PaidHours);
--   theo khung giờ: dòng 'Làm' như cũ + 4 cột này (giờ hoạt động tính thêm, không vào người đứng quầy / WH của CPCH).
CREATE TABLE sched.employee_activity (
    Id           INT IDENTITY(1,1) NOT NULL,
    StoreCode    NVARCHAR(10)  NOT NULL,              -- store ghi giờ công
    EmployeeId   NVARCHAR(20)  NOT NULL,              -- mã nhân viên (EmployeeNumber)
    WorkDate     DATE          NOT NULL,
    StartTime    TIME(0)       NULL,
    EndTime      TIME(0)       NULL,
    ActivityType VARCHAR(20)   NOT NULL,
    PaidHours    DECIMAL(4,1)  NOT NULL,
    Note         NVARCHAR(500) NULL,
    CreatedBy    NVARCHAR(256) NULL,
    CreatedAt    DATETIME2(0)  NOT NULL CONSTRAINT DF_employee_activity_CreatedAt DEFAULT (SYSDATETIME()),
    UpdatedBy    NVARCHAR(256) NULL,
    UpdatedAt    DATETIME2(0)  NULL,
    CONSTRAINT PK_employee_activity PRIMARY KEY (Id),
    CONSTRAINT UQ_employee_activity_day UNIQUE (StoreCode, EmployeeId, WorkDate),
    CONSTRAINT CK_employee_activity_type CHECK (ActivityType IN ('TRAINING', 'BUSINESS_TRIP', 'MEETING')),
    CONSTRAINT CK_employee_activity_window CHECK ((StartTime IS NULL AND EndTime IS NULL) OR (StartTime IS NOT NULL AND EndTime IS NOT NULL AND EndTime > StartTime)),
    CONSTRAINT CK_employee_activity_hours CHECK (PaidHours > 0 AND PaidHours <= 24)
);
GO

CREATE VIEW sched.vw_engine_activity AS
SELECT
    a.StoreCode               AS store_id,
    a.EmployeeId              AS employee_id,
    a.WorkDate                AS work_date,
    CONVERT(CHAR(5), a.StartTime, 108) AS start_time,
    CONVERT(CHAR(5), a.EndTime, 108)   AS end_time,
    a.ActivityType            AS activity_type,
    a.PaidHours               AS paid_hours,
    a.Note                    AS note
FROM sched.employee_activity a;
GO

ALTER TABLE sched.ScheduleRoster ADD
    ActivityType  VARCHAR(20)  NULL,
    ActivityHours DECIMAL(4,1) NULL,
    ActivityStart TIME(0)      NULL,
    ActivityEnd   TIME(0)      NULL;
GO
EXEC sp_refreshview N'sched.vw_schedule_roster';
GO
