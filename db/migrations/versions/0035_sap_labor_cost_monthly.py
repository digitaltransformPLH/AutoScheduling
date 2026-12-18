"""SAP labor cost + revenue per store-month (page Báo cáo COL %). Runs db/sql/0035_sap_labor_cost_monthly.sql."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from alembic import op  # noqa: E402
from sqlfile import run_sql_file  # noqa: E402

revision = "0035"
down_revision = "0034"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0035_sap_labor_cost_monthly.sql")


def downgrade() -> None:
    op.execute("DROP VIEW sched.vw_sap_labor_cost_monthly")
    op.execute("DROP TABLE sched.sap_labor_cost_monthly")
