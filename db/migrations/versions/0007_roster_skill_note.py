"""ScheduleRoster.SkillNote / SkillGapSlots: runs db/sql/0007_roster_skill_note.sql."""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0007'
down_revision = '0006'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0007_roster_skill_note.sql')


def downgrade() -> None:
    op.execute("ALTER TABLE sched.ScheduleRoster DROP COLUMN SkillNote, SkillGapSlots")
    op.execute("EXEC sp_refreshview N'sched.vw_schedule_roster'")
