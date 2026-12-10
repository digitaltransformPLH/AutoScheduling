"""ScheduleRoster.StationPlan: the station assignment the timeline bar shows.

Runs db/sql/0025_roster_station_plan.sql. Additive: one nullable column, then sp_refreshview
because sched.vw_schedule_roster is SELECT *.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = "0025"
down_revision = "0024"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0025_roster_station_plan.sql")


def downgrade() -> None:
    op.execute("ALTER TABLE sched.ScheduleRoster DROP COLUMN StationPlan")
    op.execute("EXEC sp_refreshview N'sched.vw_schedule_roster'")
