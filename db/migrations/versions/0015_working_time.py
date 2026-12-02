"""Giờ công theo tháng: runs db/sql/0015_working_time.sql (sched.vw_working_time_daily = lịch + chấm công theo ngày).

Downgrade drops the view.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0015'
down_revision = '0014'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0015_working_time.sql')


def downgrade() -> None:
    op.execute("DROP VIEW IF EXISTS sched.vw_working_time_daily")
