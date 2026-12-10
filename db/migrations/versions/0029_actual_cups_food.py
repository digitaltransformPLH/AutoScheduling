"""Cups + Food columns on sched.actual_tc_hourly / sched.actual_sales_daily. Runs db/sql/0029_actual_cups_food.sql. Additive only."""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = "0029"
down_revision = "0028"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0029_actual_cups_food.sql")


def downgrade() -> None:
    op.execute("ALTER TABLE sched.actual_sales_daily DROP COLUMN Cups, Food")
    op.execute("ALTER TABLE sched.actual_tc_hourly DROP COLUMN Cups, Food")
