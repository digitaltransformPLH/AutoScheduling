"""Lịch cũ có lý do: runs db/sql/0021_schedule_stale_detail.sql (sched.vw_schedule_stale_detail lists each change made
after the schedule; a cancelled / rejected secondment counts only when the schedule had it).

Downgrade drops the detail view and restores the 0020 sched.vw_schedule_stale.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0021'
down_revision = '0020'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0021_schedule_stale_detail.sql')


def downgrade() -> None:
    op.execute("""
ALTER VIEW sched.vw_schedule_stale AS
SELECT w.StoreCode, w.WeekStart, w.CreatedAt AS ScheduledAt,
       MAX(c.ChangedAt) AS ChangedAt, COUNT(*) AS ChangeCount,
       SUM(CASE WHEN c.Kind = 'secondment' THEN 1 ELSE 0 END) AS SecondmentChanges,
       SUM(CASE WHEN c.Kind = 'availability' THEN 1 ELSE 0 END) AS AvailabilityChanges
FROM sched.ScheduleWeeks w
CROSS APPLY (
    SELECT 'secondment' AS Kind, CAST(SWITCHOFFSET(s.UpdatedAt, '+07:00') AS DATETIME2(0)) AS ChangedAt
    FROM dbo.employee_secondment s
    WHERE (s.HomePlantCode = w.StoreCode OR s.ReceivingStoreCode = w.StoreCode)
      AND s.StartDate <= w.WeekEnd AND s.EndDate >= w.WeekStart
      AND s.Status <> N'Pending'
    UNION ALL
    SELECT 'availability', CAST(SWITCHOFFSET(a.UpdatedAt, '+07:00') AS DATETIME2(0))
    FROM dbo.employee_availability_slot a
    WHERE a.PlantCode = w.StoreCode AND a.WeekStartMonday = COALESCE(w.AvailabilityWeek, w.WeekStart)
) c
WHERE c.ChangedAt > w.CreatedAt
GROUP BY w.StoreCode, w.WeekStart, w.CreatedAt
""")
    op.execute("DROP VIEW sched.vw_schedule_stale_detail")
