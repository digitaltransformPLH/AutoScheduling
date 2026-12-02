"""COL đầy đủ from attendance: runs db/sql/0013_col_attendance.sql (sched.actual_attendance, meal rate on
sched.labor_cost_rate, sched.vw_actual_labor_cost_daily).

Downgrade drops the new objects / columns and restores the 0009 engine rate view.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0013'
down_revision = '0012'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0013_col_attendance.sql')


def downgrade() -> None:
    op.execute("DROP VIEW IF EXISTS sched.vw_actual_labor_cost_daily")
    op.execute("DROP VIEW IF EXISTS sched.vw_actual_attendance")
    op.execute("DROP TABLE IF EXISTS sched.actual_attendance")
    op.execute("ALTER TABLE sched.labor_cost_rate DROP COLUMN MealDailyCost, MealMonthlyCost, FtPaidDays, PtPaidHours, MealDays")
    op.execute("EXEC sp_refreshview N'sched.vw_labor_cost_rate'")
    op.execute("CREATE OR ALTER VIEW sched.vw_engine_labor_cost_rate AS SELECT StoreCode AS store_id, EffectiveFrom AS effective_from, "
               "FtDailyCost AS ft_daily_cost, PtHourlyRate AS pt_hourly_rate, AvgTicket AS avg_ticket FROM sched.labor_cost_rate")
