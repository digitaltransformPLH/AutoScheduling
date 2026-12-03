"""Doanh thu thực tế theo ngày: runs db/sql/0016_actual_sales.sql (sched.actual_sales_daily + sched.vw_actual_sales_daily).

Downgrade drops the view and the table.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0016'
down_revision = '0015'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0016_actual_sales.sql')


def downgrade() -> None:
    op.execute("DROP VIEW IF EXISTS sched.vw_actual_sales_daily")
    op.execute("DROP TABLE IF EXISTS sched.actual_sales_daily")
