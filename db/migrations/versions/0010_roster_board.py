"""Roster tuần kiểu Palexy: runs db/sql/0010_roster_board.sql (sched.weather_daily + weather / day-event views).

Downgrade drops the views and the table (weather can be loaded again with `weather`).
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0010'
down_revision = '0009'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0010_roster_board.sql')


def downgrade() -> None:
    op.execute("DROP VIEW IF EXISTS sched.vw_store_day_event")
    op.execute("DROP VIEW IF EXISTS sched.vw_store_weather_daily")
    op.execute("DROP TABLE IF EXISTS sched.weather_daily")
