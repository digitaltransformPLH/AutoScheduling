"""Manual shift edits on a stored roster, without re-running the optimiser.

The UI keeps the edits as a draft and sends them together: the stored roster (sched.ScheduleRoster) is rebuilt into an
engine `Roster` on top of the store-week inputs and every rule is checked before / after the edits (`check_roster`:
SPEC H01-H17, skill, staff vs demand, TCPH) so the user sees what the edits break (dry run). On confirm the edits are
applied and the same validation / coverage / skill / KPI / cost code as an engine run produces every Schedule* table again
(`pipeline.evaluate_roster`) in one write. Edited days keep IsManual = 1 (an engine re-run replaces the whole week,
edits included) and every edit goes to sched.schedule_edit_log.

Spec 001: the check runs on the 30-min grid (violations "lúc 21:30–22:00") and uses the demand method stored on the
schedule (ScheduleWeeks.DemandMethod, NULL = tcph), never the current switch (R-21).
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import Engine, text

from .config import DEFAULT_CONFIG, Config
from .db import get_engine
from .inputs import demand_method as dm
from .issues import CRITICAL, WARNING, IssueLog
from .optimizer.preflight import build_templates
from .optimizer.roster import Roster
from .output.db_writer import (
    DAYTYPE_ACTIVITY,
    DAYTYPE_AL,
    DAYTYPE_AWAY,
    DAYTYPE_HOME,
    DAYTYPE_OFF,
    DAYTYPE_WORK,
    OFF_NOT_STARTED,
    SHIFT_ROLE_VI,
    WEEKDAY_VI,
    build_payload,
    write_payload,
)
from .output.tables import build_daily_kpi, build_slot_coverage
from .pipeline import RunResult, SqlSource, evaluate_roster, prepare_store_week
from .settings import get_settings
from .timeutil import fmt_hhmm, parse_hhmm, slot_ranges
from .validation.rules import validate_roster
from .validation.skills import evaluate_skills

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
    wk = conn.execute(text(
        "SELECT AvailabilityWeek, RunId, CreatedAt, CreatedBy, DemandMethod, CpchTarget, StoreIsb, CupPerTcWindowEnd, PlanPriority "
        "FROM sched.ScheduleWeeks WHERE StoreCode = :s AND WeekStart = :w"), {"s": store, "w": week}).mappings().first()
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
        elif x.off_reason == OFF_NOT_STARTED:      # new employee, before the start day: stays so
            r.not_started[eid].add(d)
        elif x.day_type == DAYTYPE_OFF:            # weekly OFF, busy, enough staff, manual: all stay OFF
            r.off[eid].add(d)
    # leave / secondment days of the stored roster must still match the inputs (else the roster is out of date)
    for eid in r.emps:
        for d in r.dates:
            x = stored.get((eid, d))
            want = (DAYTYPE_AL if d in r.al.get(eid, ()) else DAYTYPE_AWAY if d in r.away.get(eid, {})
                    else DAYTYPE_HOME if d in r.not_here.get(eid, ())
                    else DAYTYPE_ACTIVITY if r.activity_all_day(eid, d) is not None else None)
            have = x.day_type if x and x.day_type in (DAYTYPE_AL, DAYTYPE_AWAY, DAYTYPE_HOME, DAYTYPE_ACTIVITY) else None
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


# ----------------------------------------------------------------------------- rule check (Vietnamese, for the UI)
ERR, WARN = "Lỗi", "Cảnh báo"


def _day(d: date) -> str:
    return f"{WEEKDAY_VI[d.weekday()]} {d:%d/%m}"


def _slots(slots) -> str:
    """Slot start minutes -> '21:30–22:00, 23:00–23:30'."""
    return slot_ranges(slots)


def stored_config(cfg: Config, wk: dict) -> Config:
    """Config of an edit / update: the demand method stored on the schedule (NULL = tcph, R-21); EditError when this engine
    build cannot evaluate it."""
    method = dm.normalise(wk.get("DemandMethod")) or dm.STORED_DEFAULT
    try:
        method = dm.validate(method)
    except dm.DemandMethodError as exc:
        raise EditError(str(exc)) from exc
    prio = {"target": "band_first", "coverage": "coverage_first"}.get(wk.get("PlanPriority") or "")
    return cfg.with_overrides(demand_method=method, cpch_priority=prio)    # NULL priority = the engine default (coverage first)


def _issue_vi(i, r: Roster, cfg: Config) -> tuple[str, str, str]:
    """Engine issue -> (severity, rule, message) in Vietnamese, with names / times taken from the roster."""
    emp = r.emps.get(i.employee_id) if i.employee_id else None
    who = f"{emp.name} ({emp.employee_id})" if emp else (i.employee_id or "")
    d = i.date
    sh = r.shift_of(i.employee_id, d) if emp and d else None
    span = f"ca {sh.start_hhmm}-{sh.end_hhmm} ({sh.hours:g}h)" if sh else "ca"
    at = f"{who} {_day(d)}" if d else who
    c, cal, store = i.code, r.cal, r.store
    if c in ("INVALID_OPEN_SHIFT_START", "INVALID_SHIFT_AFTER_CLEAN_END"):
        return ERR, "Ngoài giờ hoạt động", f"{at}: {span} ngoài khung {fmt_hhmm(cal.setup_start)}–{fmt_hhmm(cal.clean_end)} (setup → dọn dẹp)"
    if c == "EMPLOYEE_BUSY_CONFLICT":
        return ERR, "Trùng lịch bận", f"{at}: {span} trùng giờ bận / nghỉ phép / đi hỗ trợ đã đăng ký"
    if c in ("INVALID_FT_SHIFT_LENGTH", "INVALID_MANAGER_SHIFT_LENGTH"):
        return ERR, "Độ dài ca", f"{at}: {span}, FT / quản lý phải làm đúng {cfg.ft_shift_hours}h"
    if c == "INVALID_PT_FRACTIONAL_SHIFT_LENGTH":
        return ERR, "Độ dài ca", f"{at}: {span}, PT phải {cfg.pt_min_hours}–{cfg.pt_max_hours} giờ chẵn"
    if c == "INVALID_SPECIAL_LABOR_PT_SHIFT_LENGTH":
        if d:
            return ERR, "Độ dài ca", f"{at}: {span}, PT đặc biệt phải đúng {cfg.special_pt_hours}h"
        hrs = r.weekly_hours(emp.employee_id) if emp else 0
        return ERR, "Giờ công tuần", f"{who}: {hrs:g}h/tuần > tối đa {cfg.special_pt_weekly_max}h"
    if c == "REQUIRED_SHIFT_NO_CODE":
        return ERR, "Mã ca chấm công", f"{at}: {span} không có mã ca chấm công (không xuất được File 2)"
    if c == "MULTIPLE_SHIFTS_PER_DAY":
        return ERR, "1 ca / ngày", f"{at}: nhiều hơn 1 ca trong ngày"
    if c == "WEEKLY_HOUR_LIMIT":
        cap = cfg.ft_max_weekly_hours if emp is None or emp.is_fixed else cfg.pt_regular_weekly_cap
        hrs = r.weekly_hours(emp.employee_id) if emp else 0
        return ERR, "Giờ công tuần", f"{who}: {hrs:g}h/tuần > tối đa {cap:g}h"
    if c == "INVALID_FT_WEEKLY_RULE":
        n = r.days_worked(emp.employee_id) if emp else 0
        return ERR, "6 ngày làm + 1 OFF", f"{who}: FT / quản lý phải làm 6 ngày + 1 OFF tuần (đang {n} ngày làm ở store)"
    if c == "MORNING_AFTER_NIGHT_SHIFT":
        return ERR, "Ca đêm → ca sáng (store 24h)", f"{at}: làm ca đêm hôm trước nên không được ca sáng (bắt đầu trước {fmt_hhmm(r.morning_cutoff)})"
    if c == "SKILL_GAP":
        return WARN, "Skill", i.message
    if d is not None and d in r.open_dates:
        st = r.day_state(d)
        if c == "INSUFFICIENT_OPENERS":
            return ERR, "Mở cửa", f"{_day(d)}: {st.openers}/{store.open_staff} người ca mở cửa"
        if c == "INSUFFICIENT_CLOSERS":
            return ERR, "Đóng cửa", f"{_day(d)}: {st.closers}/{store.close_staff} người ca đóng cửa"
        if c == "MANAGER_OPEN_GAP":
            o = cal.ft_open_shift(cfg.ft_shift_hours)
            return ERR, "Mở cửa", f"{_day(d)}: không có quản lý làm ca mở cửa {fmt_hhmm(o[0])}-{fmt_hhmm(o[1])}"
        if c == "MANAGER_CLOSE_GAP":
            o = cal.ft_close_shift(cfg.ft_shift_hours)
            return ERR, "Đóng cửa", f"{_day(d)}: không có quản lý làm ca đóng cửa {fmt_hhmm(o[0])}-{fmt_hhmm(o[1])}"
        if c == "INVALID_MANAGER_COVERAGE":
            hs = [h for h in cal.operating_slots if st.scheduled_manager(h) < 1]
            return ERR, "Quản lý (MOD)", f"{_day(d)}: không có quản lý lúc {_slots(hs)}"
        if c == "MIN_STORE_COVERAGE_VIOLATION":
            hs = [h for h in cal.operating_slots if st.staff.get(h, 0) < store.min_staff_per_slot]
            return ERR, "Số người tối thiểu", f"{_day(d)}: dưới {store.min_staff_per_slot} người lúc {_slots(hs)}"
        if c == "TRAINING_MANAGER_REGULAR_PAIR_REQUIRED":
            return ERR, "Quản lý Training", f"{at}: quản lý Training không có quản lý Regular làm cùng ca"
        if c == "MANAGER_GROUP_SAME_DAY_OFF_BREACH":
            return WARN, "OFF quản lý", f"{_day(d)}: nhiều quản lý cùng OFF"
    return (ERR if i.severity == CRITICAL else WARN), c, i.message


def _num(v) -> float | None:
    return None if v is None or v != v else float(v)      # NaN -> None


def check_roster(swi, r: Roster, cfg: Config) -> tuple[list[dict], dict]:
    """Rules of an (edited) roster: SPEC hard rules H01-H17, skill (Proficiency), staff vs demand, TCPH day / week.
    Returns (violations, summary); a violation has a `key` (same problem) and a `metric` (bigger = worse)."""
    log = IssueLog(store_id=r.store.store_id, week_start=r.week_start)
    validate_roster(r, swi.shift_codes, cfg, log)
    evaluate_skills(r, swi.proficiency, log)
    out: list[dict] = []
    seen: set = set()
    for i in log:
        if i.severity not in (CRITICAL, WARNING):
            continue
        sev, rule, msg = _issue_vi(i, r, cfg)
        key = (rule, i.employee_id, i.date, msg)
        if key not in seen:
            seen.add(key)
            out.append({"severity": sev, "rule": rule, "message": msg, "employeeId": i.employee_id, "workDate": i.date,
                        "key": key, "metric": 0.0})
    store = r.store
    coverage = build_slot_coverage(swi, r, cfg)
    daily = build_daily_kpi(swi, r, coverage)
    gap_slots: dict = {}
    for d, m, g in zip(coverage["date"], coverage["slot"], coverage["staff_gap"], strict=True):
        if g > 0:
            gap_slots.setdefault(d, {}).setdefault(int(g), []).append(int(m))
    for x in daily.to_dict("records"):
        d = x["date"]
        if x.get("status") != "OPEN":
            continue
        gap = _num(x.get("staff_gap_hours")) or 0.0
        if gap > 0:
            where = "; ".join(f"thiếu {n} người lúc {_slots(ms)}" for n, ms in sorted(gap_slots.get(d, {}).items()))
            out.append({"severity": WARN, "rule": "Thiếu người theo nhu cầu", "employeeId": None, "workDate": d,
                        "message": f"{_day(d)}: thiếu {gap:g} giờ-người so với nhu cầu theo forecast" + (f" ({where})" if where else ""),
                        "key": ("staff_gap", d), "metric": gap})
        tcph = _num(x.get("tcph"))
        if tcph is not None and store.tcph_target > 0 and not x.get("tcph_in_band"):
            hrs = _num(x.get("labor_reg")) or 0                      # TCPH hours: Regular only
            lo, hi = _num(x.get("tcph_band_min_hours")), _num(x.get("tcph_band_max_hours"))
            if lo is None:
                lo, hi = _num(x.get("band_min_hours")), _num(x.get("band_max_hours"))
            side = "thấp" if tcph < store.tcph_floor else "cao"
            band = f", khung {lo:.1f}–{hi:.1f}h" if lo is not None and hi is not None else ""
            out.append({"severity": WARN, "rule": "TCPH ngày", "employeeId": None, "workDate": d,
                        "message": f"{_day(d)}: TCPH {tcph:.2f} {side} hơn khung {store.tcph_floor:.2f}–{store.tcph_ceiling:.2f} "
                                   f"(giờ công {hrs:g}h{band})",
                        "key": ("tcph_day", d, side), "metric": abs(tcph - store.tcph_target)})
        cpch = _num(x.get("cpch"))
        if store.uses_cpch and cpch is not None and x.get("cpch_in_band") is False:
            hrs = _num(x.get("labor_reg")) or 0
            lo, hi = _num(x.get("band_min_hours")), _num(x.get("band_max_hours"))
            side = "thấp" if cpch < store.prod_floor else "cao"
            band = f", khung {lo:.1f}–{hi:.1f}h" if lo is not None and hi is not None else ""
            out.append({"severity": WARN, "rule": "CPCH ngày", "employeeId": None, "workDate": d,
                        "message": f"{_day(d)}: CPCH {cpch:.2f} {side} hơn khung {store.prod_floor:.2f}–{store.prod_ceiling:.2f} "
                                   f"(giờ công {hrs:g}h{band})",
                        "key": ("cpch_day", d, side), "metric": abs(cpch - store.prod_target)})
    tc = float(daily["adtc"].fillna(0).sum()) if "adtc" in daily else 0.0
    hours = float(daily["labor_reg"].fillna(0).sum()) if len(daily) else 0.0
    wk = tc / hours if hours > 0 else None
    cups = float(daily["cups"].fillna(0).sum()) if "cups" in daily.columns else None
    wk_cpch = cups / hours if cups is not None and hours > 0 else None
    if wk is not None and store.tcph_target > 0 and not store.tcph_floor - 1e-9 <= wk <= store.tcph_ceiling + 1e-9:
        side = "thấp" if wk < store.tcph_floor else "cao"
        out.append({"severity": WARN, "rule": "TCPH tuần", "employeeId": None, "workDate": None,
                    "message": f"TCPH tuần {wk:.2f} {side} hơn khung {store.tcph_floor:.2f}–{store.tcph_ceiling:.2f} "
                               f"(target {store.tcph_target:.2f}; giờ công {hours:g}h)",
                    "key": ("tcph_week", side), "metric": abs(wk - store.tcph_target)})
    if store.uses_cpch and wk_cpch is not None and not store.prod_floor - 1e-9 <= wk_cpch <= store.prod_ceiling + 1e-9:
        side = "thấp" if wk_cpch < store.prod_floor else "cao"
        out.append({"severity": WARN, "rule": "CPCH tuần", "employeeId": None, "workDate": None,
                    "message": f"CPCH tuần {wk_cpch:.2f} {side} hơn khung {store.prod_floor:.2f}–{store.prod_ceiling:.2f} "
                               f"(target {store.prod_target:.2f}; giờ công {hours:g}h)",
                    "key": ("cpch_week", side), "metric": abs(wk_cpch - store.prod_target)})
    gap_total = float(daily["staff_gap_hours"].fillna(0).sum()) if "staff_gap_hours" in daily else 0.0
    summary = {"tcph": round(wk, 2) if wk is not None else None, "laborHours": round(hours, 1), "staffGapHours": round(gap_total, 1),
               "tcphMin": round(store.tcph_floor, 2) if store.tcph_target > 0 else None,
               "tcphMax": round(store.tcph_ceiling, 2) if store.tcph_target > 0 else None,
               "tcphTarget": round(store.tcph_target, 2) if store.tcph_target > 0 else None,
               "method": cfg.demand_method,
               "cpch": round(wk_cpch, 2) if wk_cpch is not None else None,
               "cpchMin": round(store.prod_floor, 2) if store.uses_cpch else None,
               "cpchMax": round(store.prod_ceiling, 2) if store.uses_cpch else None,
               "cpchTarget": round(store.prod_target, 2) if store.uses_cpch else None}
    return out, summary


def diff_violations(before: list[dict], after: list[dict]) -> tuple[list[dict], int]:
    """Violations after the edits; `isNew` = not there before the edits (or worse). Plus how many old ones are gone."""
    old = {v["key"]: v["metric"] for v in before}
    now = {v["key"] for v in after}
    res = []
    for v in after:
        m = old.get(v["key"])
        res.append({"severity": v["severity"], "rule": v["rule"], "message": v["message"], "employeeId": v["employeeId"],
                    "workDate": v["workDate"].isoformat() if v["workDate"] else None, "isNew": m is None or v["metric"] > m + 1e-9})
    res.sort(key=lambda v: (not v["isNew"], v["severity"] != ERR, v["workDate"] or "", v["rule"]))
    return res, sum(1 for k in old if k not in now)


# ----------------------------------------------------------------------------- batch edit
@dataclass
class ShiftEdit:
    employee_id: str
    work_date: date
    action: str
    start: str | None = None
    end: str | None = None
    note: str | None = None
    reason: str | None = None       # sched.edit_reason.Code (required by the API on a user save; NULL in old approval requests)


def refuse_past_days(edits: list[ShiftEdit], today: date) -> None:
    """Days before today are history (attendance already counted): manual edits from today on [DECISION 04-Dec-2026,
    was from tomorrow]."""
    past = sorted({x.work_date for x in edits if x.work_date < today})
    if past:
        days = ", ".join(f"{d:%d/%m}" for d in past)
        raise EditError(f"Không sửa được ca của ngày đã qua ({days}); chỉ sửa từ hôm nay {today:%d/%m} trở đi")


def apply_one(r: Roster, stored: dict, x: ShiftEdit, next_monday_start: int | None = None) -> tuple[str, list[dict]]:
    """Apply one edit to the roster. EditError for an edit that cannot exist at all (leave / closed day / bad times);
    rule breaches are not refused here (check_roster reports them). Returns (label for the edit log, extra violations
    the roster validation cannot see: H17 against next week's Monday)."""
    emp = r.emps.get(x.employee_id)
    if emp is None:
        raise EditError(f"Nhân viên {x.employee_id} không thuộc lịch store {r.store.store_id} tuần này")
    d = x.work_date
    at = f"{emp.name} {d:%d/%m}"
    if x.action not in ACTIONS:
        raise EditError(f"{at}: thao tác không hợp lệ ({x.action})")
    if d not in r.dates:
        raise EditError(f"{at}: ngày không thuộc tuần {r.week_start:%d/%m/%Y}")
    if d not in r.open_dates:
        raise EditError(f"{at}: store đóng cửa ngày này")
    if d in r.al.get(x.employee_id, ()):
        raise EditError(f"{at}: nhân viên nghỉ phép ngày này (sửa ở màn Availability)")
    if (act := r.activity_all_day(x.employee_id, d)) is not None and x.action != "off":
        raise EditError(f"{at}: nhân viên có hoạt động ngoài quầy cả ngày ({act.activity}), sửa ở tab Hoạt động")
    if d in r.away.get(x.employee_id, {}):
        raise EditError(f"{at}: nhân viên đi hỗ trợ store {r.away[x.employee_id][d]} (sửa ở màn Secondment)")
    if d in r.not_here.get(x.employee_id, ()):
        raise EditError(f"{at}: nhân viên làm ở store gốc {emp.home_store} ngày này")
    r.not_started[x.employee_id].discard(d)    # the SM decides that day by hand
    if x.action == "off":
        r.remove(x.employee_id, d)
        r.off[x.employee_id].add(d)
        return f"OFF ({OFF_MANUAL})", []
    s, e = parse_hhmm(x.start or ""), parse_hhmm(x.end or "")
    if s is None or e is None:
        raise EditError(f"{at}: giờ bắt đầu / kết thúc không hợp lệ (HH:mm)")
    if e <= s:
        if not r.store.is_24h:
            raise EditError(f"{at}: giờ kết thúc phải sau giờ bắt đầu")
        e += 24 * 60
    if not MIN_SHIFT_MIN <= e - s <= MAX_SHIFT_MIN:
        raise EditError(f"{at}: ca phải dài từ 1 đến 12 giờ")
    old = stored.get((x.employee_id, d))
    keep = _tags(old.role) if old and old.day_type == DAYTYPE_WORK else set()
    r.remove(x.employee_id, d)
    r.off[x.employee_id].discard(d)
    r.add(x.employee_id, d, s, e, keep | {"MANUAL"})
    extra = []
    if next_monday_start is not None and e > 24 * 60 and d == r.dates[-1]:
        msg = h17_conflict(r, x.employee_id, d, s, e, next_monday_start)
        if msg:
            extra.append({"severity": ERR, "rule": "Ca đêm → ca sáng (store 24h)", "message": f"{emp.name}: {msg}",
                          "employeeId": x.employee_id, "workDate": d, "key": ("h17_next_week", x.employee_id), "metric": 0.0})
    return f"{fmt_hhmm(s)}-{fmt_hhmm(e)}", extra


def apply_edits(store: str, week: date, edits: list[ShiftEdit], user: str = "system", dry_run: bool = False,
                cfg: Config | None = None, engine: Engine | None = None) -> dict:
    """Apply several manual shift edits at once on the stored roster, check every rule and, unless dry_run, store the
    recomputed store-week in one write. Rule breaches do not block saving: the UI lists them and the user decides.
    Raises EditError (Vietnamese) when the week cannot be edited or an edit is impossible."""
    if not edits:
        raise EditError("Chưa có thay đổi nào")
    engine = engine or get_engine()
    cfg = cfg or DEFAULT_CONFIG.with_overrides(allow_past_weeks=get_settings().allow_past_weeks)
    last = {(x.employee_id, x.work_date): x for x in edits}            # one edit per employee-day (the last one wins)
    refuse_past_days(list(last.values()), _now().date())
    with engine.connect() as conn:
        busy = conn.execute(text("SELECT COUNT(*) FROM sched.engine_run WHERE StoreCode = :s AND WeekStart = :w "
                                 "AND Status IN ('queued', 'running')"), {"s": store, "w": week}).scalar()
        if busy:
            raise EditError("Engine đang xếp lịch cho store-tuần này, thử lại sau khi chạy xong")
        stale = conn.execute(text("SELECT COUNT(*) FROM sched.vw_schedule_stale WHERE StoreCode = :s AND WeekStart = :w"),
                             {"s": store, "w": week}).scalar()
        if stale:
            raise EditError("Lịch cũ: lịch bận / đi hỗ trợ của tuần đã đổi sau khi tạo lịch. Bấm \"Cập nhật lịch\" trước khi sửa ca")
        wk, stored = load_stored(conn, store, week)
        cfg = stored_config(cfg, wk)
        sunday = week + timedelta(days=6)
        nxt_mon = {eid: _minutes(v) for eid, v in conn.execute(text(
            "SELECT EmployeeId, StartTime FROM sched.ScheduleRoster WHERE StoreCode = :s AND WorkDate = :d AND DayType = N'Làm'"),
            {"s": store, "d": sunday + timedelta(days=1)}).all()} if any(d == sunday for _, d in last) else {}

    issues = IssueLog(store_id=store, week_start=week)
    swi, issues = prepare_store_week(store, week, cfg, SqlSource(availability_week=wk["AvailabilityWeek"]), issues=issues,
                                     stored_schedule=True, stored_cpch_target=_num(wk.get("CpchTarget")),
                                     stored_store_isb=_num(wk.get("StoreIsb")), stored_cup_window=wk.get("CupPerTcWindowEnd"))
    if swi is None or issues.has_critical():
        crit = "; ".join(i.message for i in issues if i.severity == CRITICAL)[:500]
        raise EditError(f"Không đọc được dữ liệu đầu vào của store-tuần: {crit or 'lỗi không rõ'}")
    res = RunResult(store_id=store, week_start=week, issues=issues, swi=swi)
    r, skipped = rebuild_roster(res, stored, cfg)
    if skipped:
        raise EditError("Dữ liệu nhân viên đã đổi sau khi tạo lịch (" + "; ".join(skipped[:3]) + "). Bấm \"Cập nhật lịch\" trước khi sửa ca")

    before, sum_before = check_roster(swi, r, cfg)
    labels: dict[tuple[str, date], str] = {}
    extra: list[dict] = []
    for k, x in last.items():
        labels[k], more = apply_one(r, stored, x, nxt_mon.get(x.employee_id) if r.store.is_24h else None)
        extra += more
    after, sum_after = check_roster(swi, r, cfg)
    violations, resolved = diff_violations(before, after + extra)
    errors = sum(1 for v in violations if v["isNew"] and v["severity"] == ERR)
    out = {"ok": True, "saved": False, "violations": violations, "resolved": resolved, "before": sum_before, "after": sum_after,
           "edits": len(last), "message": f"{len(last)} thay đổi: " + (f"{errors} lỗi mới" if errors else "không có lỗi mới")}
    if dry_run:
        return out

    evaluate_roster(res, r, cfg, sql_inputs=True)
    now = _now()
    payload = build_payload(res, cfg, created_by=wk["CreatedBy"], run_id=wk["RunId"])
    payload["ScheduleWeeks"][0]["CreatedAt"] = wk["CreatedAt"]          # keep when / by whom the schedule was made
    manual = {k: v for k, v in stored.items() if v.is_manual and k not in last}

    def after_write(conn) -> None:
        upd = text("UPDATE sched.ScheduleRoster SET IsManual = 1, EditedBy = :by, EditedAt = :at, "
                   "OffReason = CASE WHEN DayType = N'OFF' THEN :off ELSE OffReason END, Note = COALESCE(:note, Note) "
                   "WHERE StoreCode = :s AND WeekStart = :w AND EmployeeId = :e AND WorkDate = :d")
        for (eid, d), v in manual.items():
            conn.execute(upd, {"by": v.edited_by, "at": v.edited_at, "off": OFF_MANUAL, "note": v.note, "s": store, "w": week,
                               "e": eid, "d": d})
        log = text("INSERT INTO sched.schedule_edit_log (StoreCode, WeekStart, WorkDate, EmployeeId, EmployeeName, Action, "
                   "OldValue, NewValue, Note, EditedBy, EditedAt, ReasonCode) VALUES (:s, :w, :d, :e, :n, :a, :o, :nv, :note, :by, :at, :rc)")
        for (eid, d), x in last.items():
            note = (x.note or "").strip()[:200] or None
            conn.execute(upd, {"by": user, "at": now, "off": OFF_MANUAL, "note": note, "s": store, "w": week, "e": eid, "d": d})
            conn.execute(log, {"s": store, "w": week, "d": d, "e": eid, "n": r.emps[eid].name, "a": x.action,
                               "o": _label(stored.get((eid, d)))[:100], "nv": labels[(eid, d)][:100], "note": note, "by": user, "at": now,
                               "rc": (x.reason or "").strip()[:30] or None})

    write_payload(engine, payload, built_by=user, after=after_write)
    out["saved"] = True
    out["message"] = f"Đã lưu {len(last)} thay đổi vào lịch" + (f" ({errors} lỗi mới vẫn còn)" if errors else "")
    return out
