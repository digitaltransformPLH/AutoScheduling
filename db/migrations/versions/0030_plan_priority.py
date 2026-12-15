"""ScheduleWeeks.PlanPriority: 'target' (band first) or 'coverage' (coverage first), both on CPCH.

Runs db/sql/0030_plan_priority.sql. Additive: one nullable column, then sp_refreshview because sched.vw_schedule_week is SELECT *.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = "0030"
down_revision = "0029"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0030_plan_priority.sql")


def downgrade() -> None:
    op.execute("ALTER TABLE sched.ScheduleWeeks DROP COLUMN PlanPriority")
    op.execute("EXEC sp_refreshview N'sched.vw_schedule_week'")
