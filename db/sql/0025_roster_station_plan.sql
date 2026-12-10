-- Station each person stands at during a shift (engine assign_people, one station per 30-min slot).
-- NULL on schedules written before this column, and when the store has no Proficiency Chart.
-- One code ("CASHIER") when the shift stays on one station, otherwise
-- "CASHIER@07:00-11:00;TOPPING@11:00-15:00". The timeline bar reads this; it does not guess.
ALTER TABLE sched.ScheduleRoster ADD StationPlan NVARCHAR(800) NULL;
GO
EXEC sp_refreshview N'sched.vw_schedule_roster';
GO
