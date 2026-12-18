-- Pilot (18-Dec-2026): every manual shift edit carries a reason so the pilot can track why SMs change the engine roster.
-- * sched.edit_reason: reason list (code + Vietnamese label shown to the SM, 7 reasons); NeedsNote = the SM must also
--   write a note (none today; kept for a later "Khác"). Swap / move by drag & drop = 1 reason for both edited days.
-- * sched.schedule_edit_log.ReasonCode: reason of each manual edit (NULL for 'update' rows and edits saved before 0037).
-- * sched.vw_schedule_edit_log: + ReasonCode, ReasonLabel.

CREATE TABLE sched.edit_reason (
    Code       NVARCHAR(30)  NOT NULL CONSTRAINT PK_edit_reason PRIMARY KEY,
    Label      NVARCHAR(100) NOT NULL,
    SortOrder  INT           NOT NULL,
    NeedsNote  BIT           NOT NULL CONSTRAINT DF_edit_reason_NeedsNote DEFAULT 0,
    IsActive   BIT           NOT NULL CONSTRAINT DF_edit_reason_IsActive DEFAULT 1
);
GO

INSERT INTO sched.edit_reason (Code, Label, SortOrder, NeedsNote) VALUES
 (N'PEAK_SHORT',      N'Thiếu nhân viên giờ cao điểm',                         10, 0),
 (N'LOW_OVER',        N'Dư nhân viên, cắt giờ',                                20, 0),
 (N'EMP_UNAVAILABLE', N'Nhân viên bận / nghỉ đột xuất',                        30, 0),
 (N'EMP_SWAP',        N'Nhân viên xin đổi ca',                                 40, 0),
 (N'SKILL',           N'Kỹ năng (Proficiency): cần người đúng quầy / kèm người mới', 50, 0),
 (N'MOD',             N'Thiếu / thừa quản lý (MOD)',                           60, 0),
 (N'PROMO_EVENT',     N'Khuyến mãi, sự kiện, đơn lớn',                         70, 0);
GO

ALTER TABLE sched.schedule_edit_log ADD ReasonCode NVARCHAR(30) NULL
    CONSTRAINT FK_schedule_edit_log_reason REFERENCES sched.edit_reason (Code);
GO

CREATE OR ALTER VIEW sched.vw_schedule_edit_log AS
SELECT l.Id, l.StoreCode, l.WeekStart, l.WorkDate, l.EmployeeId, l.EmployeeName, l.Action, l.OldValue, l.NewValue, l.Note,
       l.EditedBy, l.EditedAt, l.ReasonCode, r.Label AS ReasonLabel
FROM sched.schedule_edit_log l
LEFT JOIN sched.edit_reason r ON r.Code = l.ReasonCode;
GO
