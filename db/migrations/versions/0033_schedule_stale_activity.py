"""Stale schedule also for off-floor activity changes. Runs db/sql/0033_schedule_stale_activity.sql."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = "0033"
down_revision = "0032"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0033_schedule_stale_activity.sql")


def downgrade() -> None:
    run_sql_file("0022_schedule_stale_roster_check.sql")
