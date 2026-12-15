"""Off-floor activity (training / business trip / meeting): table, engine view, ScheduleRoster columns. Runs db/sql/0032_employee_activity.sql. Additive only."""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = "0032"
down_revision = "0031"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0032_employee_activity.sql")


def downgrade() -> None:
    op.execute("DROP VIEW sched.vw_engine_activity")
    op.execute("ALTER TABLE sched.ScheduleRoster DROP COLUMN ActivityType, ActivityHours, ActivityStart, ActivityEnd")
    op.execute("EXEC sp_refreshview N'sched.vw_schedule_roster'")
    op.execute("DROP TABLE sched.employee_activity")
