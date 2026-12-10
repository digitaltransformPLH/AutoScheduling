"""Chain-wide demand method switch (spec 001 R-01, AC-01..AC-03): `sched.demand_method_setting` (append-only, latest row
wins, read through `sched.vw_demand_method_current`).

[DECISION 10-Dec-2026, Thanh] Only CPCH schedules: a new schedule is always CPCH. TCPH stays a reference figure on the page.
Only the CLI `--demand-method` (back-test / dev) can still ask for tcph; the env value and sched.demand_method_setting
are ignored. Edits / "Cập nhật lịch" use the method stored on the schedule (ScheduleWeeks.DemandMethod, NULL = tcph), R-21.
"""
from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

from sqlalchemy import Engine, text
from sqlalchemy.exc import DBAPIError

from ..config import VALID_DEMAND_METHODS

DEFAULT_METHOD = "cpch"          # spec: missing row -> cpch
STORED_DEFAULT = "tcph"          # schedules made before the feature (NULL) are TCPH
# both methods schedule on this build (spec 001 P3: cup lookup, CPCH band, CPCH columns on the stored week)
READY_METHODS = ("tcph", "cpch")


class DemandMethodError(ValueError):
    """Invalid or not-ready demand method (message in Vietnamese, shown to the user)."""


def normalise(value: str | None) -> str | None:
    if value is None:
        return None
    v = str(value).strip().lower()
    return v or None


def invalid_message(value: str) -> str:
    return f"Cách tính nhu cầu không hợp lệ: {value} (chỉ nhận cpch / tcph)"


def not_ready_message(value: str) -> str:
    return (f"CPCH chưa sẵn sàng: bản engine này chỉ xếp lịch theo TCPH (cách tính đang chọn: {value}). "
            "Administrator chuyển cách tính về TCPH rồi tạo lịch lại.")


def validate(value: str) -> str:
    """-> the method, or DemandMethodError (invalid value / not ready in this build)."""
    v = normalise(value)
    if v not in VALID_DEMAND_METHODS:
        raise DemandMethodError(invalid_message(str(value)))
    if v not in READY_METHODS:
        raise DemandMethodError(not_ready_message(v))
    return v


def read_current(engine: Engine) -> str | None:
    """Latest row of sched.demand_method_setting (1 query). None when the table is empty or not migrated yet (< 0024)."""
    try:
        with engine.connect() as conn:
            row = conn.execute(text("SELECT TOP 1 Method FROM sched.vw_demand_method_current")).first()
    except DBAPIError:
        return None
    return normalise(row[0]) if row else None


def resolve(cli_value: str | None, env_value: str | None, engine: Engine | None) -> tuple[str, str]:
    """-> (raw method, source). The raw value is not validated here (an invalid one must fail the run, AC-03)."""
    if normalise(cli_value):
        return normalise(cli_value), "cli"
    return DEFAULT_METHOD, "fixed"


def set_method(engine: Engine, method: str, changed_by: str, note: str | None = None, tz: str = "Asia/Ho_Chi_Minh") -> int:
    """Append one row (the new current value) + bump sched.meta_build. Returns the new Id. Any method of the CHECK list is
    accepted (the switch may be set to cpch before the CPCH engine is deployed; runs then fail cleanly)."""
    v = normalise(method)
    if v not in VALID_DEMAND_METHODS:
        raise DemandMethodError(invalid_message(str(method)))
    now = datetime.now(ZoneInfo(tz)).replace(tzinfo=None, microsecond=0)
    with engine.begin() as conn:
        new_id = int(conn.execute(text(
            "INSERT INTO sched.demand_method_setting (Method, ChangedBy, ChangedAt, Note) OUTPUT INSERTED.Id "
            "VALUES (:m, :u, :t, :n)"), {"m": v, "u": changed_by, "t": now, "n": (note or None) and note[:200]}).scalar())
        ver = int(conn.execute(text("SELECT ISNULL(MAX(DataVersion), 0) + 1 FROM sched.meta_build")).scalar())
        conn.execute(text("INSERT INTO sched.meta_build (Component, DataVersion, BuiltAt, BuiltBy, Detail) VALUES "
                          "('demand_method', :v, :t, :u, :d)"), {"v": ver, "t": now, "u": changed_by, "d": f"demand method = {v}"})
    return new_id


def history(engine: Engine, top: int = 20) -> list[dict]:
    with engine.connect() as conn:
        rows = conn.execute(text(f"SELECT TOP {int(top)} Id, Method, ChangedBy, ChangedAt, Note FROM sched.vw_demand_method_history "
                                 "ORDER BY Id DESC")).mappings().all()
    return [dict(r) for r in rows]
