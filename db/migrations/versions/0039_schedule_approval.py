"""Several busy rows per employee-day + AM approval of every schedule. Runs db/sql/0039_schedule_approval.sql."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # db/migrations (sqlfile helper)
from alembic import op  # noqa: E402
from sqlfile import run_sql_file  # noqa: E402

revision = "0039"
down_revision = "0038"
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file("0039_schedule_approval.sql")


def downgrade() -> None:
    op.execute("DROP VIEW sched.vw_schedule_approval")
    op.execute("DROP TABLE sched.schedule_approval")
    # fails while an employee has 2 busy rows on one day: merge / delete those first
    op.execute("DROP INDEX IX_employee_availability_slot_PlantCode_EmployeeNumber_WorkDate ON dbo.employee_availability_slot")
    op.execute("CREATE UNIQUE INDEX IX_employee_availability_slot_PlantCode_EmployeeNumber_WorkDate "
               "ON dbo.employee_availability_slot (PlantCode, EmployeeNumber, WorkDate)")
