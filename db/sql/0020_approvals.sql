-- Approval flows [DECISION 07-Dec-2026, Thanh]
-- 1) Đi hỗ trợ: the home store lends, the receiving store accepts. dbo.employee_secondment.Status (EF, NVARCHAR(20)) gets
--    Pending (chờ store nhận duyệt) / Rejected besides Active / Cancelled; the engine only uses Active. Who asked / decided
--    and the reject reason are logged here (the EF table has no column for them, EF migrations are not ours).
-- 2) Sửa ca tay: when the week TCPH after the SM edits is outside the band (target x [0.95, 1.05]) the edits wait for an
--    AM / OM (Báo cáo khu vực permission) as a request; inside the band they are saved directly as before.
-- vw_schedule_stale: a Pending secondment is not in force yet, so it does not make a schedule "cũ".

CREATE TABLE sched.secondment_decision (
    Id           INT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_secondment_decision PRIMARY KEY,
    SecondmentId INT            NOT NULL,
    Action       NVARCHAR(20)   NOT NULL,          -- request / approve / reject / auto (receiving store is the creator's)
    Note         NVARCHAR(500)  NULL,
    DecidedBy    NVARCHAR(256)  NOT NULL,
    DecidedAt    DATETIME2(0)   NOT NULL            -- Vietnam time
);
GO
CREATE INDEX IX_secondment_decision_sec ON sched.secondment_decision (SecondmentId, Id);
GO

CREATE TABLE sched.schedule_edit_request (
    Id           INT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_schedule_edit_request PRIMARY KEY,
    StoreCode    NVARCHAR(10)   NOT NULL,
    WeekStart    DATE           NOT NULL,
    Status       NVARCHAR(20)   NOT NULL,          -- Pending / Approved / Rejected / Superseded / Cancelled
    EditsJson    NVARCHAR(MAX)  NOT NULL,          -- the ShiftEditRequest list sent by the SM
    EditCount    INT            NOT NULL,
    TcphTarget   DECIMAL(8, 2)  NULL,
    TcphMin      DECIMAL(8, 2)  NULL,
    TcphMax      DECIMAL(8, 2)  NULL,
    TcphBefore   DECIMAL(8, 2)  NULL,
    TcphAfter    DECIMAL(8, 2)  NULL,
    LaborHoursBefore DECIMAL(10, 2) NULL,
    LaborHoursAfter  DECIMAL(10, 2) NULL,
    RequestNote  NVARCHAR(500)  NULL,
    RequestedBy  NVARCHAR(256)  NOT NULL,
    RequestedAt  DATETIME2(0)   NOT NULL,
    DecidedBy    NVARCHAR(256)  NULL,
    DecidedAt    DATETIME2(0)   NULL,
    DecisionNote NVARCHAR(500)  NULL
);
GO
CREATE INDEX IX_schedule_edit_request_week ON sched.schedule_edit_request (StoreCode, WeekStart, Status);
GO

ALTER VIEW sched.vw_schedule_stale AS
SELECT w.StoreCode, w.WeekStart, w.CreatedAt AS ScheduledAt,
       MAX(c.ChangedAt) AS ChangedAt, COUNT(*) AS ChangeCount,
       SUM(CASE WHEN c.Kind = 'secondment' THEN 1 ELSE 0 END) AS SecondmentChanges,
       SUM(CASE WHEN c.Kind = 'availability' THEN 1 ELSE 0 END) AS AvailabilityChanges
FROM sched.ScheduleWeeks w
CROSS APPLY (
    SELECT 'secondment' AS Kind, CAST(SWITCHOFFSET(s.UpdatedAt, '+07:00') AS DATETIME2(0)) AS ChangedAt
    FROM dbo.employee_secondment s
    WHERE (s.HomePlantCode = w.StoreCode OR s.ReceivingStoreCode = w.StoreCode)
      AND s.StartDate <= w.WeekEnd AND s.EndDate >= w.WeekStart
      AND s.Status <> N'Pending'
    UNION ALL
    SELECT 'availability', CAST(SWITCHOFFSET(a.UpdatedAt, '+07:00') AS DATETIME2(0))
    FROM dbo.employee_availability_slot a
    WHERE a.PlantCode = w.StoreCode AND a.WeekStartMonday = COALESCE(w.AvailabilityWeek, w.WeekStart)
) c
WHERE c.ChangedAt > w.CreatedAt
GROUP BY w.StoreCode, w.WeekStart, w.CreatedAt;
GO
