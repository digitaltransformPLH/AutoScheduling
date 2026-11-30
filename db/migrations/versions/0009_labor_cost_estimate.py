"""Labor cost estimate: runs db/sql/0009_labor_cost_estimate.sql (sched.labor_cost_rate, position weights, Est* columns).

Downgrade drops the Est* columns, the views and the tables (rates can be loaded again with `labor-rates`).
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0009'
down_revision = '0008'
branch_labels = None
depends_on = None

_COLS = "EstLaborCost, EstFtCost, EstPtCost, EstRevenue, EstLaborCostPct"


def upgrade() -> None:
    run_sql_file('0009_labor_cost_estimate.sql')


def downgrade() -> None:
    op.execute(f"ALTER TABLE sched.ScheduleDailySummary DROP COLUMN {_COLS}")
    op.execute(f"ALTER TABLE sched.ScheduleWeeks DROP COLUMN {_COLS}")
    op.execute("EXEC sp_refreshview N'sched.vw_schedule_week'")
    op.execute("EXEC sp_refreshview N'sched.vw_schedule_daily'")
    op.execute("DROP VIEW IF EXISTS sched.vw_labor_cost_rate")
    op.execute("DROP VIEW IF EXISTS sched.vw_engine_labor_cost_weight")
    op.execute("DROP VIEW IF EXISTS sched.vw_engine_labor_cost_rate")
    op.execute("DROP TABLE IF EXISTS sched.labor_cost_position_weight")
    op.execute("DROP TABLE IF EXISTS sched.labor_cost_rate")
