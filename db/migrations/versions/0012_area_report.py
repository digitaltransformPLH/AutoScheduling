"""Area report (OM / AM): runs db/sql/0012_area_report.sql (sched.vw_store_org).

Downgrade drops the view.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0012'
down_revision = '0011'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0012_area_report.sql')


def downgrade() -> None:
    op.execute("DROP VIEW IF EXISTS sched.vw_store_org")
