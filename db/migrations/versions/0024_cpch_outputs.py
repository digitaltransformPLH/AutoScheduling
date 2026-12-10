"""Spec 001 outputs: demand-method switch (sched.demand_method_setting + views), DemandMethod on engine_run / schedules,
CPCH columns (NULL until phase P3), 30-minute coverage table sched.ScheduleSlotCoverage + sched.vw_schedule_slot.

Runs db/sql/0024_cpch_outputs.sql (additive only). Downgrade drops what this revision adds, puts back the 0003
vw_engine_runs and refreshes the SELECT * views.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None

_DROP = (
    "IF OBJECT_ID(N'sched.vw_schedule_slot', N'V') IS NOT NULL DROP VIEW sched.vw_schedule_slot",
    "IF OBJECT_ID(N'sched.ScheduleSlotCoverage', N'U') IS NOT NULL DROP TABLE sched.ScheduleSlotCoverage",
    "ALTER TABLE sched.schedule_edit_request DROP COLUMN DemandMethod, CpchTarget, CpchMin, CpchMax, CpchBefore, CpchAfter",
    "ALTER TABLE sched.ScheduleDailySummary DROP COLUMN ForecastCups, Cpch, CpchInTarget, CpchHoursMin, CpchHoursMax",
    "ALTER TABLE sched.ScheduleWeeks DROP COLUMN DemandMethod, CpchTarget, StoreIsb, WeeklyCpch, CpchInTarget, ForecastCups, "
    "CupPerTcWindowEnd",
    "CREATE OR ALTER VIEW sched.vw_engine_runs AS SELECT RunId, StoreCode, WeekStart, AvailabilityWeek, Status, Assessment, Message, "
    "RequestedBy, RequestedAt, StartedAt, FinishedAt FROM sched.engine_run",
    "ALTER TABLE sched.engine_run DROP COLUMN DemandMethod",
    "IF OBJECT_ID(N'sched.vw_demand_method_history', N'V') IS NOT NULL DROP VIEW sched.vw_demand_method_history",
    "IF OBJECT_ID(N'sched.vw_demand_method_current', N'V') IS NOT NULL DROP VIEW sched.vw_demand_method_current",
    "IF OBJECT_ID(N'sched.demand_method_setting', N'U') IS NOT NULL DROP TABLE sched.demand_method_setting",
    "EXEC sp_refreshview N'sched.vw_schedule_week'",
    "EXEC sp_refreshview N'sched.vw_schedule_daily'",
    "EXEC sp_refreshview N'sched.vw_schedule_hourly'",
)


def upgrade() -> None:
    run_sql_file("0024_cpch_outputs.sql")


def downgrade() -> None:
    for stmt in _DROP:
        op.execute(stmt)
