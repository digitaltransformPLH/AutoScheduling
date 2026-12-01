"""Manual shift edits on a stored roster, without re-running the optimiser.

The stored roster (sched.ScheduleRoster) is rebuilt into an engine `Roster` on top of the store-week inputs, the edit is applied,
then the same validation / coverage / skill / KPI / cost code as an engine run produces every Schedule* table again
(`pipeline.evaluate_roster`), so the numbers after an edit match what the engine would show for that roster.
Edited days keep IsManual = 1 (an engine re-run replaces the whole week, edits included) and every edit goes to
sched.schedule_edit_log.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import Engine, text

from .config import DEFAULT_CONFIG, Config
from .db import get_engine
from .issues import CRITICAL, WARNING, IssueLog
from .optimizer.preflight import build_templates
from .optimizer.roster import Roster
from .output.db_writer import (
    DAYTYPE_AL,
    DAYTYPE_AWAY,
    DAYTYPE_HOME,
    DAYTYPE_OFF,
    DAYTYPE_WORK,
    SHIFT_ROLE_VI,
    build_payload,
    write_payload,
)
from .pipeline import RunResult, SqlSource, evaluate_roster, prepare_store_week
from .settings import get_settings
from .timeutil import fmt_hhmm, parse_hhmm

TZ = ZoneInfo("Asia/Ho_Chi_Minh")
OFF_MANUAL = "Chỉnh tay"
ACTIONS = ("set", "off")
_ROLE_TAGS = {v: k for k, v in SHIFT_ROLE_VI.items()}
MIN_SHIFT_MIN, MAX_SHIFT_MIN = 60, 12 * 60


class EditError(ValueError):
    """Edit refused (shown to the user as is, in Vietnamese)."""


@dataclass
class StoredDay:
    day_type: str
    start: int | None
    end: int | None
    role: str | None
    off_reason: str | None
    note: str | None
    is_manual: bool
    edited_by: str | None
    edited_at: datetime | None
    name: str


def _now() -> datetime:
    return datetime.now(TZ).replace(tzinfo=None, microsecond=0)


def _minutes(v) -> int | None:
    if v is None:
        return None
    if isinstance(v, time):
        return v.hour * 60 + v.minute
    return parse_hhmm(str(v))


def _tags(role: str | None) -> set[str]:
    """ShiftRole ("Mở cửa, Quản lý giữa ca") -> engine tags; OPEN / CLOSE are recomputed by Roster.add."""
    tags = {_ROLE_TAGS[p.strip()] for p in (role or "").split(",") if p.strip() in _ROLE_TAGS}
    return tags - {"OPEN", "CLOSE"}


def _label(d: StoredDay | None) -> str:
    if d is None:
        return "—"
    if d.day_type == DAYTYPE_WORK and d.start is not None and d.end is not None:
        return f"{fmt_hhmm(d.start)}-{fmt_hhmm(d.end)}"
    return d.off_reason or d.day_type


def load_stored(conn, store: str, week: date) -> tuple[dict, dict[tuple[str, date], StoredDay]]:
    wk = conn.execute(text("SELECT AvailabilityWeek, RunId, CreatedAt, CreatedBy FROM sched.ScheduleWeeks WHERE StoreCode = :s AND WeekStart = :w"),
                      {"s": store, "w": week}).mappings().first()
    if wk is None:
        raise EditError(f"Chưa có lịch cho store {store} tuần {week:%d/%m/%Y}")
    rows = conn.execute(text(
        "SELECT EmployeeId, EmployeeName, WorkDate, DayType, StartTime, EndTime, ShiftRole, OffReason, Note, IsManual, EditedBy, EditedAt "
        "FROM sched.ScheduleRoster WHERE StoreCode = :s AND WeekStart = :w"), {"s": store, "w": week}).mappings().all()
    stored = {(r["EmployeeId"], r["WorkDate"]): StoredDay(r["DayType"], _minutes(r["StartTime"]), _minutes(r["EndTime"]), r["ShiftRole"],
                                                          r["OffReason"], r["Note"], bool(r["IsManual"]), r["EditedBy"], r["EditedAt"],
                                                          r["EmployeeName"])
              for r in rows}
    return dict(wk), stored


def rebuild_roster(res: RunResult, stored: dict[tuple[str, date], StoredDay], cfg: Config) -> tuple[Roster, list[str]]:
    """Stored rows -> engine Roster (AL / secondment / borrowed days come from the inputs, as in a run)."""
    swi = res.swi
    templates = build_templates(swi.calendar, swi.shift_codes, cfg, res.issues)
    r = Roster(swi.employees, swi.busy, swi.calendar, res.week_start, templates, cfg, prev_night=swi.prev_night)
    skipped: list[str] = []
    for (eid, d), x in sorted(stored.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        if eid not in r.emps:
            if x.day_type == DAYTYPE_WORK:
                skipped.append(f"{x.name} ({eid}) không còn trong dữ liệu nhân viên của store: bỏ ca {d:%d/%m}")
            continue
        if x.day_type == DAYTYPE_WORK and x.start is not None and x.end is not None and not r.unavailable_all_day(eid, d):
            r.add(eid, d, x.start, x.end if x.end > x.start else x.end + 24 * 60, _tags(x.role) | ({"MANUAL"} if x.is_manual else set()))
        elif x.day_type == DAYTYPE_OFF:            # weekly OFF, busy, enough staff, manual: all stay OFF
            r.off[eid].add(d)
    # leave / secondment days of the stored roster must still match the inputs (else the roster is out of date)
    for eid in r.emps:
        for d in r.dates:
            x = stored.get((eid, d))
            want = (DAYTYPE_AL if d in r.al.get(eid, ()) else DAYTYPE_AWAY if d in r.away.get(eid, {})
                    else DAYTYPE_HOME if d in r.not_here.get(eid, ()) else None)
            have = x.day_type if x and x.day_type in (DAYTYPE_AL, DAYTYPE_AWAY, DAYTYPE_HOME) else None
            if want != have and x is not None:
                skipped.append(f"{x.name} ({eid}) ngày {d:%d/%m}: lịch ghi '{x.day_type}', dữ liệu hiện tại là '{want or 'ngày làm/OFF'}'")
    return r, skipped


def h17_conflict(r: Roster, employee_id: str, d: date, s: int, e: int, next_monday_start: int | None = None) -> str | None:
    """24h stores (H17): no morning shift (start < MORNING_SHIFT_CUTOFF) the day after a shift that crosses midnight.
    Checks the new shift [s, e) on d against the day before and the day after (next week's Monday via next_monday_start).
    Returns a Vietnamese message, or None when the shift is allowed."""
    if not r.store.is_24h:
        return None
    cutoff = r.morning_cutoff
    if s < cutoff and r.night_before(employee_id, d):
        return (f"Rule store 24h: nhân viên đã làm ca đêm hôm trước ({(d - timedelta(days=1)):%d/%m}) nên không được làm ca sáng "
                f"(bắt đầu trước {fmt_hhmm(cutoff)}) ngày {d:%d/%m}")
    if e > 24 * 60:
        nxt = r.shift_of(employee_id, d + timedelta(days=1))
        start_next = nxt.start_min if nxt is not None else next_monday_start if d == r.dates[-1] else None
        if start_next is not None and start_next < cutoff:
            return (f"Rule store 24h: ca đêm ngày {d:%d/%m} không được xếp vì ngày hôm sau ({(d + timedelta(days=1)):%d/%m}) "
                    f"nhân viên đã có ca sáng {fmt_hhmm(start_next)}")
    return None


def apply_edit(store: str, week: date, employee_id: str, work_date: date, action: str, start: str | None = None,
               end: str | None = None, note: str | None = None, user: str = "system", cfg: Config | None = None,
               engine: Engine | None = None) -> dict:
    """Set (add / move) or remove (-> OFF) one shift, then recompute and store the whole store-week.
    Raises EditError with a Vietnamese message when the edit is not allowed."""
    if action not in ACTIONS:
        raise EditError(f"Thao tác không hợp lệ: {action}")
    engine = engine or get_engine()
    cfg = cfg or DEFAULT_CONFIG.with_overrides(allow_past_weeks=get_settings().allow_past_weeks)
    with engine.connect() as conn:
        busy = conn.execute(text("SELECT COUNT(*) FROM sched.engine_run WHERE StoreCode = :s AND WeekStart = :w "
                                 "AND Status IN ('queued', 'running')"), {"s": store, "w": week}).scalar()
        if busy:
            raise EditError("Engine đang xếp lịch cho store-tuần này, thử lại sau khi chạy xong")
        stale = conn.execute(text("SELECT COUNT(*) FROM sched.vw_schedule_stale WHERE StoreCode = :s AND WeekStart = :w"),
                             {"s": store, "w": week}).scalar()
        if stale:
            raise EditError("Lịch cũ: điều động của tuần đã đổi sau khi tạo lịch. Bấm \"Tạo lại lịch\" trước khi sửa ca")
        wk, stored = load_stored(conn, store, week)

    issues = IssueLog(store_id=store, week_start=week)
    swi, issues = prepare_store_week(store, week, cfg, SqlSource(availability_week=wk["AvailabilityWeek"]), issues=issues)
    if swi is None or issues.has_critical():
        crit = "; ".join(i.message for i in issues if i.severity == CRITICAL)[:500]
        raise EditError(f"Không đọc được dữ liệu đầu vào của store-tuần: {crit or 'lỗi không rõ'}")
    res = RunResult(store_id=store, week_start=week, issues=issues, swi=swi)
    r, skipped = rebuild_roster(res, stored, cfg)
    if skipped:
        raise EditError("Dữ liệu nhân viên đã đổi sau khi tạo lịch (" + "; ".join(skipped[:3]) + "). Bấm \"Tạo lại lịch\" trước khi sửa ca")

    emp = r.emps.get(employee_id)
    if emp is None:
        raise EditError(f"Nhân viên {employee_id} không thuộc lịch store {store} tuần này")
    if work_date not in r.dates:
        raise EditError(f"Ngày {work_date:%d/%m/%Y} không thuộc tuần {week:%d/%m/%Y}")
    if work_date not in r.open_dates:
        raise EditError("Store đóng cửa ngày này")
    if work_date in r.al.get(employee_id, ()):
        raise EditError(f"{emp.name} nghỉ phép ngày này (sửa ở màn Availability)")
    if work_date in r.away.get(employee_id, {}):
        raise EditError(f"{emp.name} đi hỗ trợ store {r.away[employee_id][work_date]} ngày này (sửa ở màn Secondment)")
    if work_date in r.not_here.get(employee_id, ()):
        raise EditError(f"{emp.name} làm ở store gốc {emp.home_store} ngày này")

    old = stored.get((employee_id, work_date))
    if action == "set":
        s, e = parse_hhmm(start or ""), parse_hhmm(end or "")
        if s is None or e is None:
            raise EditError("Giờ bắt đầu / kết thúc không hợp lệ (HH:mm)")
        if e <= s:
            e += 24 * 60
            if not r.store.is_24h:
                raise EditError("Giờ kết thúc phải sau giờ bắt đầu")
        if not MIN_SHIFT_MIN <= e - s <= MAX_SHIFT_MIN:
            raise EditError("Ca phải dài từ 1 đến 12 giờ")
        nxt_mon = None
        if r.store.is_24h and e > 24 * 60 and work_date == r.dates[-1]:      # Sunday night vs next week's Monday morning
            with engine.connect() as conn:
                v = conn.execute(text("SELECT StartTime FROM sched.ScheduleRoster WHERE StoreCode = :s AND EmployeeId = :e "
                                      "AND WorkDate = :d AND DayType = N'Làm'"),
                                 {"s": store, "e": employee_id, "d": work_date + timedelta(days=1)}).scalar()
            nxt_mon = _minutes(v)
        msg = h17_conflict(r, employee_id, work_date, s, e, nxt_mon)
        if msg:
            raise EditError(msg)
        r.remove(employee_id, work_date)
        r.off[employee_id].discard(work_date)
        keep = _tags(old.role) if old and old.day_type == DAYTYPE_WORK else set()
        r.add(employee_id, work_date, s, e, keep | {"MANUAL"})
        new_label = f"{fmt_hhmm(s)}-{fmt_hhmm(e)}"
    else:
        if r.remove(employee_id, work_date) is None:
            raise EditError(f"{emp.name} không có ca ngày {work_date:%d/%m}")
        r.off[employee_id].add(work_date)
        new_label = f"OFF ({OFF_MANUAL})"

    evaluate_roster(res, r, cfg, sql_inputs=True)
    now = _now()
    payload = build_payload(res, cfg, created_by=wk["CreatedBy"], run_id=wk["RunId"])
    w = payload["ScheduleWeeks"][0]
    w["CreatedAt"] = wk["CreatedAt"]                     # keep when / by whom the schedule was made

    manual = {k: v for k, v in stored.items() if v.is_manual}
    key = (employee_id, work_date)
    note = (note or "").strip()[:200] or None

    def after(conn) -> None:
        upd = text("UPDATE sched.ScheduleRoster SET IsManual = 1, EditedBy = :by, EditedAt = :at, "
                   "OffReason = CASE WHEN DayType = N'OFF' THEN :off ELSE OffReason END, Note = COALESCE(:note, Note) "
                   "WHERE StoreCode = :s AND WeekStart = :w AND EmployeeId = :e AND WorkDate = :d")
        for (eid, d), v in manual.items():
            if (eid, d) != key:
                conn.execute(upd, {"by": v.edited_by, "at": v.edited_at, "off": OFF_MANUAL, "note": v.note, "s": store, "w": week,
                                   "e": eid, "d": d})
        conn.execute(upd, {"by": user, "at": now, "off": OFF_MANUAL, "note": note, "s": store, "w": week, "e": employee_id, "d": work_date})
        conn.execute(text("INSERT INTO sched.schedule_edit_log (StoreCode, WeekStart, WorkDate, EmployeeId, EmployeeName, Action, "
                          "OldValue, NewValue, Note, EditedBy, EditedAt) VALUES (:s, :w, :d, :e, :n, :a, :o, :nv, :note, :by, :at)"),
                     {"s": store, "w": week, "d": work_date, "e": employee_id, "n": emp.name, "a": action, "o": _label(old)[:100],
                      "nv": new_label[:100], "note": note, "by": user, "at": now})

    write_payload(engine, payload, built_by=user, after=after)
    mine = [i.message for i in res.issues if i.severity in (CRITICAL, WARNING) and i.employee_id == employee_id
            and (i.date is None or i.date == work_date)]
    return {"ok": True, "message": f"Đã cập nhật ca {emp.name} ngày {work_date:%d/%m}: {new_label}",
            "warnings": (mine + skipped)[:20], "weeklyTcph": res.kpi.weekly_tcph if res.kpi else None}
