"""Run the engine for one store-week and store the result (used by the API and the CLI).

Flow: sched.engine_run row (queued) -> running -> engine (SQL source) -> sched.Schedule* replaced -> done / failed.
A run that is blocked by input errors still writes ScheduleWeeks (status "Không xếp được") + issues so the UI
can show why.

Demand method (spec 001 R-01, AC-01..AC-03): env SCHED_DEMAND_METHOD (set by the .NET app) > the latest row of
sched.demand_method_setting > cpch; written to engine_run.DemandMethod. An invalid value, or a method this engine build
cannot schedule with yet (cpch before phase P3), fails the run before anything is replaced.
"""
from __future__ import annotations

import getpass
import traceback
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import Engine, text

from .config import DEFAULT_CONFIG, VALID_DEMAND_METHODS, Config
from .db import get_engine
from .inputs import demand_method as dm
from .output.db_writer import ASSESSMENT_VI, write_run
from .pipeline import SqlSource, run_store_week
from .planning_window import server_today
from .settings import get_settings
from .timeutil import monday_of

TZ = ZoneInfo("Asia/Ho_Chi_Minh")


def _now() -> datetime:
    return datetime.now(TZ).replace(tzinfo=None, microsecond=0)


def create_run(engine: Engine, store: str, week: date, availability_week: date | None, user: str) -> int:
    with engine.begin() as conn:
        return int(conn.execute(text(
            "INSERT INTO sched.engine_run (StoreCode, WeekStart, AvailabilityWeek, Status, RequestedBy, RequestedAt) "
            "OUTPUT INSERTED.RunId VALUES (:s, :w, :a, 'queued', :u, :t)"),
            {"s": store, "w": week, "a": availability_week, "u": user, "t": _now()}).scalar())


def _update(engine: Engine, run_id: int, **cols) -> None:
    sets = ", ".join(f"{k} = :{k}" for k in cols)
    with engine.begin() as conn:
        conn.execute(text(f"UPDATE sched.engine_run SET {sets} WHERE RunId = :run_id"), {**cols, "run_id": run_id})


def execute_run(run_id: int, store: str, week: date, availability_week: date | None, user: str,
                cfg: Config | None = None, engine: Engine | None = None) -> dict:
    """Run + store; never raises (failures are written to engine_run)."""
    engine = engine or get_engine()
    settings = get_settings()
    cfg = cfg or DEFAULT_CONFIG.with_overrides(allow_past_weeks=settings.allow_past_weeks)   # SCHED_ALLOW_PAST_WEEKS
    raw, _ = dm.resolve(None, settings.demand_method, engine)
    known = raw if raw in VALID_DEMAND_METHODS else None
    _update(engine, run_id, Status="running", StartedAt=_now(), DemandMethod=known)
    try:
        method = dm.validate(raw)
    except dm.DemandMethodError as exc:
        # refused before running: the stored schedule of that week is kept (AC-03)
        _update(engine, run_id, Status="failed", FinishedAt=_now(), Message=str(exc)[:2000])
        return {"run_id": run_id, "status": "failed", "error": str(exc), "code": "DEMAND_METHOD_INVALID" if known is None
                else "DEMAND_METHOD_NOT_READY", "demand_method": raw}
    cfg = cfg.with_overrides(demand_method=method)
    if not cfg.allow_past_weeks and week <= monday_of(server_today(cfg)):
        # SPEC 8.4: refused before running, so the stored schedule of that week is kept (a blocked run used to replace it)
        first = monday_of(server_today(cfg)) + timedelta(days=7)
        msg = (f"Không tạo lịch cho tuần đã qua hoặc tuần hiện tại (tuần {week:%d/%m/%Y}). "
               f"Chỉ tạo lịch từ tuần {first:%d/%m/%Y} trở đi.")
        _update(engine, run_id, Status="failed", FinishedAt=_now(), Message=msg)
        return {"run_id": run_id, "status": "failed", "error": msg, "code": "WEEK_NOT_IN_PLANNING_WINDOW"}
    try:
        res = run_store_week(store, week, cfg, SqlSource(availability_week=availability_week), write_outputs=False)
        if any(i.code == "CUP_PER_TC_MISSING" for i in res.issues):
            msg = "; ".join(i.message for i in res.issues if i.code == "CUP_PER_TC_MISSING")[:2000]
            _update(engine, run_id, Status="failed", FinishedAt=_now(), Message=msg)
            return {"run_id": run_id, "status": "failed", "error": msg, "code": "CUP_PER_TC_MISSING", "demand_method": method}
        replaced, counts = write_run(res, cfg, engine=engine, created_by=user, run_id=run_id)
        assessment = ASSESSMENT_VI.get(res.kpi.planning_status) if res.kpi else ASSESSMENT_VI["CRITICAL"]
        crit = sum(i.severity == "CRITICAL" for i in res.issues)
        msg = ("Không xếp được lịch: " + "; ".join(i.message for i in res.issues if i.severity == "CRITICAL")[:1500]) if res.blocked \
            else f"{counts['ScheduleRoster']} dòng roster, {crit} lỗi" + (" (thay lịch cũ)" if replaced else "")
        _update(engine, run_id, Status="done", FinishedAt=_now(), Assessment=assessment, Message=msg[:2000])
        return {"run_id": run_id, "status": "done", "assessment": assessment, "blocked": res.blocked, "counts": counts,
                "demand_method": method}
    except Exception as exc:  # noqa: BLE001 - reported to the UI through engine_run
        _update(engine, run_id, Status="failed", FinishedAt=_now(), Message=f"{type(exc).__name__}: {exc}"[:2000])
        traceback.print_exc()
        return {"run_id": run_id, "status": "failed", "error": str(exc)}


RESULT_MARK = "##SHIFT_EDIT_RESULT##"


def edit_shift_from_file(path: str, engine: Engine | None = None) -> str:
    """Entry point for the .NET app: JSON request file -> apply_edits -> one result line `RESULT_MARK + json` (never raises).

    Request: {"store", "week", "user", "dryRun": bool, "edits": [{"employeeId", "workDate", "action": "set"|"off",
    "startTime", "endTime", "note"}]}. dryRun = only check the rules (nothing is written).
    "mode": "update" = "Cập nhật lịch" (update.update_schedule: keep the stored roster, re-plan only what changed inputs
    break); no edits then."""
    import json
    from pathlib import Path

    from .edit import EditError, ShiftEdit, apply_edits
    from .update import update_schedule

    try:
        q = json.loads(Path(path).read_text(encoding="utf-8"))
        if q.get("mode") == "update":
            out = update_schedule(q["store"], date.fromisoformat(q["week"]), q.get("user") or "system",
                                  dry_run=bool(q.get("dryRun")), engine=engine)
            return RESULT_MARK + json.dumps(out, ensure_ascii=False, default=str)
        edits = [ShiftEdit(str(x["employeeId"]), date.fromisoformat(x["workDate"]), x["action"], x.get("startTime"),
                           x.get("endTime"), x.get("note")) for x in q.get("edits") or []]
        out = apply_edits(q["store"], date.fromisoformat(q["week"]), edits, q.get("user") or "system",
                          dry_run=bool(q.get("dryRun")), engine=engine)
    except EditError as exc:
        out = {"ok": False, "message": str(exc)}
    except Exception as exc:  # noqa: BLE001 - reported to the UI
        traceback.print_exc()
        out = {"ok": False, "message": f"Lỗi khi cập nhật lịch: {type(exc).__name__}: {exc}"[:1000]}
    return RESULT_MARK + json.dumps(out, ensure_ascii=False, default=str)


def run_and_store(store: str, week: date, availability_week: date | None = None, user: str | None = None,
                  cfg: Config | None = None) -> dict:
    engine = get_engine()
    user = user or getpass.getuser()
    run_id = create_run(engine, store, week, availability_week, user)
    return execute_run(run_id, store, week, availability_week, user, cfg, engine)
