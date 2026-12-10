-- Baseline of the store before the engine, shown next to the week CPCH / labor hours on the roster page.
-- BaselineCpch = total drink cups sold / total attendance hours over the (up to) 3 latest payroll periods (26th -> 25th) before the week,
-- counting only days that have both cups (sched.actual_cups_30min) and attendance (sched.actual_attendance).
-- BaselineWeeklyHours = the same attendance hours as a weekly average. BaselinePeriods = the covered dates, for the tooltip.
-- NULL when the store has no attendance yet. Written by the engine at run time.
ALTER TABLE sched.ScheduleWeeks ADD
    BaselineCpch        DECIMAL(6,2)  NULL,
    BaselineWeeklyHours DECIMAL(8,1)  NULL,
    BaselinePeriods     NVARCHAR(60)  NULL;
GO
EXEC sp_refreshview N'sched.vw_schedule_week';
GO
