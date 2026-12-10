"""ScheduleWeeks.BaselineCpch / BaselineWeeklyHours / BaselinePeriods (3 payroll periods before the week).

Runs db/sql/0026_week_baseline.sql. Additive: three nullable columns, then sp_refreshview because sched.vw_schedule_week is SELECT *.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = "0026"
down_revision = "0025"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0026_week_baseline.sql")


def downgrade() -> None:
    op.execute("ALTER TABLE sched.ScheduleWeeks DROP COLUMN BaselineCpch, BaselineWeeklyHours, BaselinePeriods")
    op.execute("EXEC sp_refreshview N'sched.vw_schedule_week'")
