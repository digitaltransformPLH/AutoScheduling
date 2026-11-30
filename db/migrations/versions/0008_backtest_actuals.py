"""Back-test actuals: runs db/sql/0008_backtest_actuals.sql (sched.actual_tc_hourly, sched.actual_roster + views).

Downgrade drops the views and the tables (actual data can be loaded again from the source files).
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0008'
down_revision = '0007'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0008_backtest_actuals.sql')


def downgrade() -> None:
    op.execute("DROP VIEW IF EXISTS sched.vw_actual_roster")
    op.execute("DROP VIEW IF EXISTS sched.vw_actual_tc_hourly")
    op.execute("DROP TABLE IF EXISTS sched.actual_roster")
    op.execute("DROP TABLE IF EXISTS sched.actual_tc_hourly")
