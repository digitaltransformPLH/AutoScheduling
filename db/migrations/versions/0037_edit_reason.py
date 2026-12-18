"""Reason of each manual shift edit (pilot tracking). Runs db/sql/0037_edit_reason.sql."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from alembic import op  # noqa: E402
from sqlfile import run_sql_file  # noqa: E402

revision = "0037"
down_revision = "0036"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0037_edit_reason.sql")


def downgrade() -> None:
    op.execute(
        "CREATE OR ALTER VIEW sched.vw_schedule_edit_log AS "
        "SELECT Id, StoreCode, WeekStart, WorkDate, EmployeeId, EmployeeName, Action, OldValue, NewValue, Note, EditedBy, EditedAt "
        "FROM sched.schedule_edit_log")
    op.execute("ALTER TABLE sched.schedule_edit_log DROP CONSTRAINT FK_schedule_edit_log_reason")
    op.execute("ALTER TABLE sched.schedule_edit_log DROP COLUMN ReasonCode")
    op.execute("DROP TABLE sched.edit_reason")
