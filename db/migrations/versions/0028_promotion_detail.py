"""sched.promotion.Detail: what each promotion gives (buy / get, combo contents, price). Runs db/sql/0028_promotion_detail.sql. Additive only."""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0028_promotion_detail.sql")


def downgrade() -> None:
    op.execute("ALTER TABLE sched.promotion DROP COLUMN Detail")
