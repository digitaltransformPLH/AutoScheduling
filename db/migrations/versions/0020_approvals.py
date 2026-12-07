"""Approval flows: runs db/sql/0020_approvals.sql (sched.secondment_decision, sched.schedule_edit_request; a Pending
secondment no longer makes a schedule stale).

Downgrade drops the two tables and puts back the 0019 view.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0020'
down_revision = '0019'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0020_approvals.sql')


def downgrade() -> None:
    op.execute("DROP TABLE sched.schedule_edit_request")
    op.execute("DROP TABLE sched.secondment_decision")
    run_sql_file('0019_schedule_stale_availability.sql')
