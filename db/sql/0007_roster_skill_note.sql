-- Skill gaps per employee-day for the "Ai làm lúc nào" timeline [DECISION 30-Nov-2026, Thanh]:
-- SkillNote = "Lobby lv1 lúc 08h–11h; ..." (mandatory station this employee stands at below level 3),
-- SkillGapSlots = "8,9,10" (slot start hours, for the red dots on the shift bar).
ALTER TABLE sched.ScheduleRoster ADD SkillNote NVARCHAR(300) NULL, SkillGapSlots NVARCHAR(100) NULL;
GO
EXEC sp_refreshview N'sched.vw_schedule_roster';
GO
