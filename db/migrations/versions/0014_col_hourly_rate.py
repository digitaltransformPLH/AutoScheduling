"""COL by one hourly rate: runs db/sql/0014_col_hourly_rate.sql (HourlyCost / PaidHours on sched.labor_cost_rate,
engine rate view + actual daily COL view use it).

Downgrade drops the columns and restores the 0013 views.
"""
import re
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import SQL_DIR, run_sql_file  # noqa: E402

revision = '0014'
down_revision = '0013'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0014_col_hourly_rate.sql')


def downgrade() -> None:
    op.execute("CREATE OR ALTER VIEW sched.vw_engine_labor_cost_rate AS SELECT StoreCode AS store_id, EffectiveFrom AS effective_from, "
               "FtDailyCost AS ft_daily_cost, PtHourlyRate AS pt_hourly_rate, AvgTicket AS avg_ticket, MealDailyCost AS meal_daily_cost "
               "FROM sched.labor_cost_rate")
    op.execute("ALTER TABLE sched.labor_cost_rate DROP COLUMN HourlyCost, PaidHours")
    op.execute("EXEC sp_refreshview N'sched.vw_labor_cost_rate'")
    # the 0013 batch that creates the actual daily COL view
    text = (SQL_DIR / '0013_col_attendance.sql').read_text(encoding='utf-8')
    batch = next(b for b in re.split(r"^\s*GO\s*$", text, flags=re.M | re.I) if 'VIEW sched.vw_actual_labor_cost_daily' in b)
    op.execute(batch)
