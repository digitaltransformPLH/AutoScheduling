"""TCPH target optional in store config. Runs db/sql/0038_tcph_target_optional.sql."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from sqlfile import run_sql_file  # noqa: E402

revision = "0038"
down_revision = "0037"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0038_tcph_target_optional.sql")


def downgrade() -> None:
    pass  # views only; a store without a TCPH target simply stays "ready"
