"""Back-test compare table (Palexy / target / coverage). Runs db/sql/0034_backtest_compare.sql."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from alembic import op  # noqa: E402
from sqlfile import run_sql_file  # noqa: E402

revision = "0034"
down_revision = "0033"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0034_backtest_compare.sql")


def downgrade() -> None:
    op.execute("DROP TABLE sched.backtest_compare")
