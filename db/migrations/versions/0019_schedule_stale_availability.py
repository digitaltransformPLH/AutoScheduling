"""Lịch cũ khi lịch bận đổi: runs db/sql/0019_schedule_stale_availability.sql (sched.vw_schedule_stale also counts busy
rows changed after the schedule was made).

Downgrade restores the 0006 view (secondment changes only).
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0019'
down_revision = '0018'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0019_schedule_stale_availability.sql')


def downgrade() -> None:
    op.execute("""
ALTER VIEW sched.vw_schedule_stale AS
SELECT w.StoreCode, w.WeekStart, w.CreatedAt AS ScheduledAt,
       MAX(CAST(SWITCHOFFSET(s.UpdatedAt, '+07:00') AS DATETIME2(0))) AS ChangedAt, COUNT(*) AS ChangeCount
FROM sched.ScheduleWeeks w
JOIN dbo.employee_secondment s
  ON (s.HomePlantCode = w.StoreCode OR s.ReceivingStoreCode = w.StoreCode)
 AND s.StartDate <= w.WeekEnd AND s.EndDate >= w.WeekStart
WHERE CAST(SWITCHOFFSET(s.UpdatedAt, '+07:00') AS DATETIME2(0)) > w.CreatedAt
GROUP BY w.StoreCode, w.WeekStart, w.CreatedAt
""")
