-- 0011 Sửa ca tay trên Roster tuần (không chạy lại engine):
-- * sched.ScheduleRoster: IsManual / EditedBy / EditedAt (ca do SM sửa tay; "Tạo lại lịch" sẽ thay toàn bộ lịch).
-- * sched.schedule_edit_log: lịch sử chỉnh sửa (giữ lại cả khi lịch bị tạo lại).

ALTER TABLE sched.ScheduleRoster ADD
    IsManual BIT NOT NULL CONSTRAINT DF_ScheduleRoster_IsManual DEFAULT (0),
    EditedBy NVARCHAR(256) NULL,
    EditedAt DATETIME2(0) NULL;
GO

-- SELECT * views keep the column list of their creation time
EXEC sp_refreshview N'sched.vw_schedule_roster';
GO

CREATE TABLE sched.schedule_edit_log (
    Id          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_schedule_edit_log PRIMARY KEY,
    StoreCode   NVARCHAR(10)  NOT NULL,
    WeekStart   DATE          NOT NULL,
    WorkDate    DATE          NOT NULL,
    EmployeeId  NVARCHAR(20)  NOT NULL,
    EmployeeName NVARCHAR(200) NULL,
    Action      NVARCHAR(10)  NOT NULL,     -- set / off
    OldValue    NVARCHAR(100) NULL,         -- vd "07:30-15:30" / "OFF tuần"
    NewValue    NVARCHAR(100) NULL,
    Note        NVARCHAR(200) NULL,
    EditedBy    NVARCHAR(256) NOT NULL,
    EditedAt    DATETIME2(0)  NOT NULL
);
CREATE INDEX IX_schedule_edit_log_Week ON sched.schedule_edit_log (StoreCode, WeekStart, Id DESC);
GO

CREATE VIEW sched.vw_schedule_edit_log AS
SELECT Id, StoreCode, WeekStart, WorkDate, EmployeeId, EmployeeName, Action, OldValue, NewValue, Note, EditedBy, EditedAt
FROM sched.schedule_edit_log;
GO
