-- How the schedule was planned (both on CPCH): 'target' = band first (weekly CPCH inside the band of the target, fewer hours),
-- 'coverage' = coverage first (enough people every slot). NULL = schedule made before the choice existed (= coverage).
ALTER TABLE sched.ScheduleWeeks ADD PlanPriority VARCHAR(10) NULL;
GO
EXEC sp_refreshview N'sched.vw_schedule_week';
GO
