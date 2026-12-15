"""sched.ScheduleVariant: the parked other version (by target / by coverage) of a store-week schedule. Runs db/sql/0031_schedule_variant.sql. Additive only."""
import sys
from pathlib import Path

from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = "0031"
down_revision = "0030"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0031_schedule_variant.sql")


def downgrade() -> None:
    op.execute("DROP TABLE sched.ScheduleVariant")
