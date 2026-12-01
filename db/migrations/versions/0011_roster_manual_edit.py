"""Manual shift edits: runs db/sql/0011_roster_manual_edit.sql (ScheduleRoster.IsManual/EditedBy/EditedAt + sched.schedule_edit_log).

Downgrade drops the log and the columns.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0011'
down_revision = '0010'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0011_roster_manual_edit.sql')


def downgrade() -> None:
    op.execute("DROP VIEW IF EXISTS sched.vw_schedule_edit_log")
    op.execute("DROP TABLE IF EXISTS sched.schedule_edit_log")
    op.execute("ALTER TABLE sched.ScheduleRoster DROP CONSTRAINT DF_ScheduleRoster_IsManual")
    op.execute("ALTER TABLE sched.ScheduleRoster DROP COLUMN IsManual, EditedBy, EditedAt")
    op.execute("EXEC sp_refreshview N'sched.vw_schedule_roster'")
