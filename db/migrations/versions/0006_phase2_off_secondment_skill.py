"""Phase 2: runs db/sql/0006_phase2_off_secondment_skill.sql (OffReason, SupportStore, skill columns,
dbo.employee_proficiency, stale / secondment-hours / proficiency views).

Downgrade drops the views and the new columns; dbo.employee_proficiency keeps its data (imported by SM) —
drop it by hand if needed.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0006'
down_revision = '0005'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0006_phase2_off_secondment_skill.sql')


def downgrade() -> None:
    for v in ("vw_secondment_hours", "vw_schedule_stale", "vw_input_proficiency", "vw_engine_proficiency"):
        op.execute(f"DROP VIEW IF EXISTS sched.{v}")
    op.execute("ALTER TABLE sched.ScheduleHourlyCoverage DROP COLUMN SkillNote")
    op.execute("ALTER TABLE sched.ScheduleWeeks DROP COLUMN SkillCoveragePct")
    op.execute("ALTER TABLE sched.ScheduleRoster DROP COLUMN OffReason, SupportStore")
    for v in ("vw_schedule_roster", "vw_schedule_hourly", "vw_schedule_week"):
        op.execute(f"EXEC sp_refreshview N'sched.{v}'")
