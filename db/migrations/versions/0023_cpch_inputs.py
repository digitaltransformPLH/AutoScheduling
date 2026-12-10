"""CPCH inputs: sale-type map, actual cups, cup per TC, special days + uplift, 30-minute forecast view.

Runs db/sql/0023_cpch_inputs.sql. sched.vw_engine_forecast (hourly) is not changed.
Downgrade drops only the objects this revision adds.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None

_DROP = (
    "IF OBJECT_ID(N'sched.vw_engine_cup_uplift', N'V') IS NOT NULL DROP VIEW sched.vw_engine_cup_uplift",
    "IF OBJECT_ID(N'sched.vw_actual_cups_30min', N'V') IS NOT NULL DROP VIEW sched.vw_actual_cups_30min",
    "IF OBJECT_ID(N'sched.vw_engine_cup_per_tc', N'V') IS NOT NULL DROP VIEW sched.vw_engine_cup_per_tc",
    "IF OBJECT_ID(N'sched.vw_engine_forecast_30min', N'V') IS NOT NULL DROP VIEW sched.vw_engine_forecast_30min",
    "IF OBJECT_ID(N'sched.cup_per_tc_run', N'U') IS NOT NULL DROP TABLE sched.cup_per_tc_run",
    "IF OBJECT_ID(N'sched.cup_uplift', N'U') IS NOT NULL DROP TABLE sched.cup_uplift",
    "IF OBJECT_ID(N'sched.special_day', N'U') IS NOT NULL DROP TABLE sched.special_day",
    "IF OBJECT_ID(N'sched.cup_per_tc', N'U') IS NOT NULL DROP TABLE sched.cup_per_tc",
    "IF OBJECT_ID(N'sched.actual_cups_30min', N'U') IS NOT NULL DROP TABLE sched.actual_cups_30min",
    "IF OBJECT_ID(N'sched.cup_sale_type_channel', N'U') IS NOT NULL DROP TABLE sched.cup_sale_type_channel",
)


def upgrade() -> None:
    run_sql_file("0023_cpch_inputs.sql")


def downgrade() -> None:
    for stmt in _DROP:
        op.execute(stmt)
