"""Thời gian trước / sau giờ mở cửa theo store: runs db/sql/0017_store_open_buffer.sql
(sched.store_open_buffer + vw_engine_store.before_open_min / after_close_min, store 0001 hidden).

Downgrade restores the 0002 view (no buffer columns, store 0001 listed) and drops the table.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = '0017'
down_revision = '0016'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file('0017_store_open_buffer.sql')


def downgrade() -> None:
    op.execute("""
ALTER VIEW sched.vw_engine_store AS
SELECT
    s.Code                    AS store_id,
    s.Id                      AS store_db_id,
    s.Name                    AS short_name,
    s.IsActive                AS is_active,
    d.OpenTime                AS opening_time,
    d.CloseTime               AS closing_time,
    CAST(CASE WHEN d.OpenTime = N'00:00' AND d.CloseTime IN (N'24:00', N'23:59', N'00:00') THEN 1 ELSE 0 END AS BIT) AS is_24h,
    CAST(0 AS BIT)            AS closed_sat,
    CAST(0 AS BIT)            AS closed_sun,
    o.tcph_target,
    o.tcph_ceiling_mult,
    o.open_staff,
    o.close_staff,
    o.min_staff_per_slot
FROM dbo.dim_store s
LEFT JOIN dbo.dim_store_detail d ON d.StoreCode = s.Code
LEFT JOIN dbo.ops_store_config o ON o.store_id = s.Id
""")
    op.execute("EXEC sp_refreshview N'sched.vw_input_store_config'")
    op.execute("EXEC sp_refreshview N'sched.vw_store_list'")
    op.execute("DROP TABLE IF EXISTS sched.store_open_buffer")
