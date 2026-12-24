"""Day events and HasForecast from the 30-minute forecast. Runs db/sql/0040_events_from_30min.sql."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from alembic import op  # noqa: E402
from sqlfile import run_sql_file  # noqa: E402

revision = "0040"
down_revision = "0039"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0040_events_from_30min.sql")


def downgrade() -> None:
    op.execute("""CREATE OR ALTER VIEW sched.vw_store_day_event AS
WITH f AS (
    SELECT store_id, forecast_date, day_type, event_key, created_at,
           MAX(created_at) OVER (PARTITION BY store_id, week_start) AS latest
    FROM dbo.forecast_tc_hourly
)
SELECT CAST(store_id AS NVARCHAR(20)) AS StoreCode, forecast_date AS WorkDate,
       MAX(day_type) AS DayType, MAX(event_key) AS EventKey
FROM f
WHERE created_at = latest
GROUP BY store_id, forecast_date;""")
    op.execute("""CREATE OR ALTER VIEW sched.vw_store_list AS
SELECT
    s.store_id                AS StoreCode,
    s.short_name              AS StoreName,
    s.opening_time            AS OpeningTime,
    s.closing_time            AS ClosingTime,
    s.tcph_target             AS TcphTarget,
    (SELECT COUNT(*) FROM dbo.dim_employee e WHERE e.PlantCode = s.store_id AND e.Status = N'Active') AS EmployeeCount,
    CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.forecast_tc_hourly f WHERE f.store_id = s.store_id) THEN 1 ELSE 0 END AS BIT) AS HasForecast,
    CAST(CASE WHEN s.opening_time IS NOT NULL
              AND EXISTS (SELECT 1 FROM dbo.dim_employee e WHERE e.PlantCode = s.store_id AND e.Status = N'Active') THEN 1 ELSE 0 END AS BIT) AS ReadyToSchedule,
    (SELECT COUNT(*) FROM sched.ScheduleWeeks w WHERE w.StoreCode = s.store_id) AS ScheduledWeeks
FROM sched.vw_engine_store s
WHERE s.is_active = 1;""")
