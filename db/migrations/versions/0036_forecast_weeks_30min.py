"""sched.vw_forecast_weeks reads the 30-minute forecast. Runs db/sql/0036_forecast_weeks_30min.sql."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from alembic import op  # noqa: E402
from sqlfile import run_sql_file  # noqa: E402

revision = "0036"
down_revision = "0035"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0036_forecast_weeks_30min.sql")


def downgrade() -> None:
    op.execute(
        "CREATE OR ALTER VIEW sched.vw_forecast_weeks AS "
        "SELECT week_start AS WeekStart, COUNT(DISTINCT store_id) AS StoreCount, MAX(created_at) AS CreatedAt, "
        "MAX(method_version) AS MethodVersion FROM dbo.forecast_tc_hourly GROUP BY week_start")
