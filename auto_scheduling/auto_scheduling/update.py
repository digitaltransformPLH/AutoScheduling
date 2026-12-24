"""Update a stored schedule after its inputs changed (busy / leave / secondment / employees) without re-running it.

"Tạo lại lịch" replaces the whole week and loses the SM's manual edits. "Cập nhật lịch" keeps the stored roster:
  * days before today stay as stored (history);
  * a shift that no longer fits (new busy time, leave, secondment day, employee gone / not borrowed that day) is dropped
    and its day is "affected" (also: a leave / secondment day that no longer applies, a new employee who can work);
  * days that are not affected keep every stored shift (locked);
  * affected days (from today on) are re-planned by the engine's greedy steps (manager open / close + MOD, skill, FT
    windows, PT open / close, PT gap fill, efficiency, H13 floor, NSO PT) around what the SM decided:
    manual shifts stay (locked), the weekly OFF of FT / managers and manual OFF stay.
The user sees the list of changed shifts and the rule check (dry run) before saving; every changed shift goes to
sched.schedule_edit_log (Action = update). Saving also marks the schedule as made now, which clears the
"Lịch cũ, cần cập nhật" warning (sched.vw_schedule_stale compares input changes with ScheduleWeeks.CreatedAt).
"""
from __future__ import annotations

from datetime import date, timedelta

from sqlalchemy import Engine, text

from .config import DEFAULT_CONFIG, Config
from .db import get_engine
from .edit import (
    ERR,
    OFF_MANUAL,
    EditError,
    StoredDay,
    _label,
    _now,
    _num,
    _tags,
    check_roster,
    diff_violations,
    load_stored,
    rebuild_roster,
    stored_config,
)
from .issues import CRITICAL, IssueLog
from .optimizer.greedy import GreedyScheduler
from .optimizer.preflight import build_templates
from .output.db_writer import (
    ACTIVITY_VI,
    DAYTYPE_ACTIVITY,
    DAYTYPE_AL,
    DAYTYPE_AWAY,
    DAYTYPE_HOME,
    DAYTYPE_OFF,
    DAYTYPE_WORK,
    OFF_NOT_STARTED,
    build_payload,
    write_payload,
)
from .pipeline import RunResult, SqlSource, evaluate_roster, prepare_store_week
from .settings import get_settings
from .timeutil import fmt_hhmm

DAY_MIN = 24 * 60
REASON_FILL = "Xếp lại ngày có thay đổi"


def _span(x: StoredDay) -> tuple[int, int] | None:
    if x.day_type != DAYTYPE_WORK or x.start is None or x.end is None:
        return None
    return x.start, x.end if x.end > x.start else x.end + DAY_MIN


def conflict_reason(r, eid: str, d: date, s: int, e: int) -> str | None:
    """Why a stored shift no longer fits the current inputs (Vietnamese), None when it still fits."""
    if d in r.al.get(eid, ()):
        return "Nghỉ phép (AL)"
    if (act := r.activity_all_day(eid, d)) is not None:
        return ACTIVITY_VI.get(act.activity, "Hoạt động ngoài quầy")
    if d in r.away.get(eid, {}):
        return f"Đi hỗ trợ store {r.away[eid][d]}"
    if d in r.not_here.get(eid, ()):
        return "Không còn được mượn ngày này"
    if d not in r.open_dates:
        return "Store đóng cửa"
    if r.busy_conflict(eid, d, s, e):
        return "Trùng giờ bận mới đăng ký"
    return None


def repair_roster(res: RunResult, stored: dict[tuple[str, date], StoredDay], cfg: Config, today: date):
    """Stored roster + current inputs -> (roster, dropped {(eid, d): reason}, gone [(eid, d, StoredDay)], affected days).

    A day is affected (from today on) when a stored shift no longer fits, an employee left, a leave / secondment day of
    the stored roster no longer matches the inputs, or a new employee can work that day (a new employee starts the day
    after the update, no weekly OFF this week [DECISION 07-Dec-2026]). Affected days are re-planned by
    the greedy steps around the shifts the SM edited by hand (kept, locked) and the weekly OFF of FT / managers; every
    other day keeps its stored shifts (locked)."""
    swi = res.swi
    templates = build_templates(swi.calendar, swi.shift_codes, cfg, res.issues)
    g = GreedyScheduler(swi, templates, cfg, res.issues)
    r = g.r
    dropped: dict[tuple[str, date], str] = {}
    gone: list[tuple[str, date, StoredDay]] = []
    affected: set[date] = set()
    seen = {eid for eid, _ in stored if eid in r.emps}
    items = sorted(stored.items(), key=lambda kv: (kv[0][1], kv[0][0]))
    for (eid, d), x in items:                         # "Chưa vào làm" days of an earlier update stay so
        if eid in r.emps and x.off_reason == OFF_NOT_STARTED and not _span(x):
            r.not_started[eid].add(d)
    for emp in r.emps.values():                       # new employee: scheduled from tomorrow on
        if emp.employee_id not in seen and not emp.is_borrowed:
            r.not_started[emp.employee_id].update(d for d in r.dates if d <= today)

    # 1) what no longer fits -> affected days
    for (eid, d), x in items:
        if d < today:
            continue
        span = _span(x)
        if eid not in r.emps:
            if span:
                gone.append((eid, d, x))
                affected.add(d)
            continue
        if span:
            why = conflict_reason(r, eid, d, *span)
            if why is not None:
                dropped[(eid, d)] = why
                affected.add(d)
        elif x.day_type in (DAYTYPE_AL, DAYTYPE_AWAY, DAYTYPE_HOME, DAYTYPE_ACTIVITY) and not r.unavailable_all_day(eid, d):
            affected.add(d)                                   # leave / secondment cancelled: can work again
    for emp in r.emps.values():
        if emp.employee_id not in seen:
            affected.update(d for d in r.open_dates if d >= today and not r.unavailable_all_day(emp.employee_id, d))
    affected &= set(r.open_dates)

    # 2) keep: past days, unaffected days, manual shifts; weekly OFF of FT / managers and manual OFF
    for (eid, d), x in items:
        if eid not in r.emps:
            continue
        emp = r.emps[eid]
        span = _span(x)
        if span:
            if (eid, d) in dropped or (d >= today and d in affected and not x.is_manual):
                continue
            if d in r.open_dates and not r.unavailable_all_day(eid, d):
                r.add(eid, d, *span, _tags(x.role) | ({"MANUAL"} if x.is_manual else set()), locked=True)
        elif x.day_type == DAYTYPE_OFF and (d < today or x.is_manual or emp.is_fixed or d not in affected):
            r.off[eid].add(d)

    # FT / manager new to this store-week: no weekly OFF, the days before they started count as it [DECISION 07-Dec-2026]

    # NSO PT: only the ones whose shifts were re-planned (else step 13 tops every one up to 20h again)
    replanned = {eid for (eid, d), x in items if d in affected and _span(x)}
    specials = [e for e in g.special_pt() if e.employee_id in replanned or e.employee_id not in seen]
    all_dates = r.open_dates
    r.open_dates = sorted(affected)
    try:
        if affected:
            prev = {(eid, d): sp for (eid, d), x in items if d in affected and (sp := _span(x))}
            _manager_open_close(g, prev)
            g._pair_training_managers()
            g.step_skill_fill()
            g.step3_fixed_windows()
            g.step4_pt_open_close()
            g.step5_pt_gap_fill()
            g.step7_efficiency_pass()
            g.trainee_share()
            g.step12_floor_repair()
            g.special_pt = lambda: specials          # type: ignore[method-assign]
            g.step13_special_pt()
    finally:
        r.open_dates = all_dates
    r.invalidate()
    return r, dropped, gone, affected


def _manager_open_close(g: GreedyScheduler, prev: dict[tuple[str, date], tuple[int, int]] | None = None) -> None:
    """Step 2 of the engine on the days being re-planned, around the shifts kept: a manager on the open / close shift
    only when no kept shift opens / closes with a manager, then the MOD gap fill. A manager who had that same open /
    close shift in the stored schedule keeps it first (fewer changes: a manager lent away must not move the other one
    from close to open), then the usual pick fills what is left."""
    r, cal, cfg = g.r, g.cal, g.cfg
    prev = prev or {}
    slots = (("OPEN", cal.ft_open_shift(cfg.ft_shift_hours)), ("CLOSE", cal.ft_close_shift(cfg.ft_shift_hours)))
    for d in r.open_dates:
        if not g.store.is_24h:
            for keep_stored in (True, False):
                for tag, (s, e) in slots:
                    if any(sh.is_manager and tag in sh.tags for sh in r.shifts_on(d)):
                        continue
                    if keep_stored:
                        pick = next((m.employee_id for m in g.managers() if prev.get((m.employee_id, d)) == (s, e)
                                     and r.available(m.employee_id, d, s, e)), None)
                    else:
                        pick = g._pick_manager(d, s, e, order="rank")
                    if pick is not None:
                        r.add(pick, d, s, e, {tag}, locked=True)
        g._mod_gap_fill(d, max(cfg.max_manager_gap_fill_shifts, 3) if g.store.is_24h else cfg.max_manager_gap_fill_shifts)


def _no_shift(r, eid: str, d: date) -> str:
    """What the updated roster says on a day without a shift (as in the schedule: secondment / leave / OFF)."""
    if (to := r.away.get(eid, {}).get(d)) is not None:
        return f"Đi hỗ trợ {to}"
    if d in r.al.get(eid, ()):
        return "Nghỉ phép"
    if (act := r.activity_all_day(eid, d)) is not None:
        return ACTIVITY_VI.get(act.activity, "Hoạt động")
    return "OFF" if d in r.off.get(eid, ()) else "Không xếp ca"


def _changes(r, stored: dict[tuple[str, date], StoredDay], dropped: dict, gone: list, today: date) -> list[dict]:
    """Shifts that differ between the stored roster and the updated one, from today on."""
    out: list[dict] = []
    keys = {k for k in stored if k[1] >= today and k[0] in r.emps} | {k for k in r.shifts if k[1] >= today}
    for eid, d in sorted(keys, key=lambda k: (k[1], r.emps[k[0]].name if k[0] in r.emps else k[0])):
        x = stored.get((eid, d))
        old = _span(x) if x else None
        sh = r.shift_of(eid, d)
        new = (sh.start_min, sh.end_min) if sh else None
        if old == new:
            continue
        why = dropped.get((eid, d))
        reason = (f"{why} → xếp ca khác" if new else why) if why else REASON_FILL
        out.append({"employeeId": eid, "employeeName": r.emps[eid].name, "workDate": d.isoformat(),
                    "oldValue": _label(x) if old else (x.off_reason or x.day_type if x else "—"),
                    "newValue": f"{fmt_hhmm(new[0])}-{fmt_hhmm(new[1])}" if new else _no_shift(r, eid, d),
                    "reason": reason})
    for eid, d, x in gone:
        out.append({"employeeId": eid, "employeeName": x.name, "workDate": d.isoformat(), "oldValue": _label(x),
                    "newValue": "—", "reason": "Không còn thuộc store / không còn được mượn"})
    out.sort(key=lambda c: (c["workDate"], c["employeeName"]))
    return out


def update_schedule(store: str, week: date, user: str = "system", dry_run: bool = False, availability_week: date | None = None,
                    cfg: Config | None = None, engine: Engine | None = None, today: date | None = None) -> dict:
    """Keep the stored schedule, re-plan only what the current inputs break (see module doc). dry_run = list the changes
    and the rule check, nothing written. Raises EditError (Vietnamese) when the week cannot be updated."""
    engine = engine or get_engine()
    settings = get_settings()
    cfg = cfg or DEFAULT_CONFIG.with_overrides(allow_past_weeks=settings.allow_past_weeks)
    today = today or _now().date()
    if week + timedelta(days=6) < today:
        raise EditError("Tuần đã qua, không cập nhật lịch được")
    if availability_week is None and settings.default_availability_week:
        availability_week = date.fromisoformat(settings.default_availability_week)
    with engine.connect() as conn:
        busy = conn.execute(text("SELECT COUNT(*) FROM sched.engine_run WHERE StoreCode = :s AND WeekStart = :w "
                                 "AND Status IN ('queued', 'running')"), {"s": store, "w": week}).scalar()
        if busy:
            raise EditError("Engine đang xếp lịch cho store-tuần này, thử lại sau khi chạy xong")
        wk, stored = load_stored(conn, store, week)
    cfg = stored_config(cfg, wk)                      # method stored on the schedule, not the switch (R-21)

    issues = IssueLog(store_id=store, week_start=week)
    swi, issues = prepare_store_week(store, week, cfg, SqlSource(availability_week=availability_week), issues=issues,
                                     stored_schedule=True, stored_cpch_target=_num(wk.get("CpchTarget")),
                                     stored_store_isb=_num(wk.get("StoreIsb")), stored_cup_window=wk.get("CupPerTcWindowEnd"))
    if swi is None or issues.has_critical():
        crit = "; ".join(i.message for i in issues if i.severity == CRITICAL)[:500]
        raise EditError(f"Không đọc được dữ liệu đầu vào của store-tuần: {crit or 'lỗi không rõ'}")
    res = RunResult(store_id=store, week_start=week, issues=issues, swi=swi)

    before_r, _ = rebuild_roster(res, stored, cfg)
    before, sum_before = check_roster(swi, before_r, cfg)
    r, dropped, gone, affected = repair_roster(res, stored, cfg, today)
    after, sum_after = check_roster(swi, r, cfg)
    violations, resolved = diff_violations(before, after)
    changes = _changes(r, stored, dropped, gone, today)
    errors = sum(1 for v in violations if v["isNew"] and v["severity"] == ERR)
    head = f"{len(changes)} ca thay đổi" if changes else "Lịch đã khớp dữ liệu mới, không có ca nào cần đổi"
    out = {"ok": True, "saved": False, "changes": changes, "violations": violations, "resolved": resolved,
           "before": sum_before, "after": sum_after, "edits": len(changes),
           "affectedDays": [d.isoformat() for d in sorted(affected)],
           "message": head + (f": {errors} lỗi mới" if errors else "")}
    if dry_run:
        return out

    evaluate_roster(res, r, cfg, sql_inputs=True)
    now = _now()
    payload = build_payload(res, cfg, created_by=wk["CreatedBy"], run_id=wk["RunId"])
    payload["ScheduleWeeks"][0]["CreatedAt"] = now       # schedule now matches the inputs: clears the stale warning
    changed = {(c["employeeId"], date.fromisoformat(c["workDate"])) for c in changes}
    manual = {k: v for k, v in stored.items() if v.is_manual and k not in changed and k[0] in r.emps}

    def after_write(conn) -> None:
        upd = text("UPDATE sched.ScheduleRoster SET IsManual = 1, EditedBy = :by, EditedAt = :at, "
                   "OffReason = CASE WHEN DayType = N'OFF' THEN :off ELSE OffReason END, Note = COALESCE(:note, Note) "
                   "WHERE StoreCode = :s AND WeekStart = :w AND EmployeeId = :e AND WorkDate = :d")
        for (eid, d), v in manual.items():
            conn.execute(upd, {"by": v.edited_by, "at": v.edited_at, "off": OFF_MANUAL, "note": v.note, "s": store, "w": week,
                               "e": eid, "d": d})
        mark = text("UPDATE sched.ScheduleRoster SET EditedBy = :by, EditedAt = :at "
                    "WHERE StoreCode = :s AND WeekStart = :w AND EmployeeId = :e AND WorkDate = :d")
        log = text("INSERT INTO sched.schedule_edit_log (StoreCode, WeekStart, WorkDate, EmployeeId, EmployeeName, Action, "
                   "OldValue, NewValue, Note, EditedBy, EditedAt) VALUES (:s, :w, :d, :e, :n, 'update', :o, :nv, :note, :by, :at)")
        for c in changes:
            d = date.fromisoformat(c["workDate"])
            conn.execute(mark, {"by": user, "at": now, "s": store, "w": week, "e": c["employeeId"], "d": d})
            conn.execute(log, {"s": store, "w": week, "d": d, "e": c["employeeId"], "n": c["employeeName"], "o": c["oldValue"][:100],
                               "nv": c["newValue"][:100], "note": c["reason"][:200], "by": user, "at": now})

    write_payload(engine, payload, built_by=user, after=after_write)
    out["saved"] = True
    out["message"] = (f"Đã cập nhật lịch: {len(changes)} ca thay đổi" if changes else "Đã cập nhật lịch, không có ca nào thay đổi") \
        + (f" ({errors} lỗi mới vẫn còn)" if errors else "")
    return out
