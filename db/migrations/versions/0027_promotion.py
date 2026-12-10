"""sched.promotion + sched.vw_promotion_day: promotions from SAGE per channel (roster shows what runs each day; promo backtest).

Runs db/sql/0027_promotion.sql. Additive only.
"""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = "0027"
down_revision = "0026"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0027_promotion.sql")


def downgrade() -> None:
    op.execute("DROP VIEW sched.vw_promotion_day")
    op.execute("DROP TABLE sched.promotion")
