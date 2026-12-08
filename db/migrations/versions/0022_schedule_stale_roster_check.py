"""Lịch cũ khi lịch lệch điều động / 1 NV làm 2 store cùng ngày: runs db/sql/0022_schedule_stale_roster_check.sql
(sched.vw_schedule_stale_detail also checks the stored rosters against Active secondments, from today on).

Downgrade restores the 0021 view.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0022'
down_revision = '0021'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0022_schedule_stale_roster_check.sql')


def downgrade() -> None:
    run_sql_file('0021_schedule_stale_detail.sql')
