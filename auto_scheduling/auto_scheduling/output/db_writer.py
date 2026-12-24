"""Write a store-week suggested roster into schema `sched` (db/sql/0001_sched_core.sql).

One store-week = one set of rows: writing again replaces the previous roster of that store-week
(DELETE sched.ScheduleWeeks -> children cascade, then INSERT) in one transaction, and bumps
sched.meta_build so the web UI refreshes. Values shown to users are Vietnamese.

30-min grid (spec 001 R-18, migration 0024): sched.ScheduleSlotCoverage gets one row per open date x 30-min slot;
sched.ScheduleHourlyCoverage keeps its schema and gets the hourly roll-up of the two half hours (Q-15 default:
ForecastTc = sum, NeededStaff / MissingStaff = max, ScheduledStaff / ManagersOnDuty = min, Status = the worse one), so
the area report still counts one row per hour. ScheduleWeeks.DemandMethod = method of the run (CPCH columns: phase P3).
"""
from __future__ import annotations

import getpass
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import Engine, text

from ..config import SLOT_MINUTES
from ..db import ado_to_odbc, describe_connection  # noqa: F401  (re-exported for older callers)
from ..output.tables import sorted_employees
from ..timeutil import DAY_MINUTES, monday_of, parse_hhmm

WEEKDAY_VI = ("Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật")
STATUS_VI = {"DRAFT": "Nháp", "BLOCKED": "Không xếp được"}
ASSESSMENT_VI = {"HEALTHY": "Tốt", "ATTENTION": "Cần chú ý", "CRITICAL": "Rủi ro cao"}
SEVERITY_VI = {"CRITICAL": "Lỗi", "WARNING": "Cảnh báo", "SUGGESTION": "Gợi ý"}
COVERAGE_VI = {"OK": "Đủ người", "OVERSTAFF": "Dư người", "STAFF_GAP": "Thiếu người", "MANAGER_GAP": "Thiếu quản lý"}
SHIFT_ROLE_VI = {"OPEN": "Mở cửa", "CLOSE": "Đóng cửa", "MOD_FILL": "Quản lý giữa ca", "PAIR": "Kèm quản lý", "FLOOR": "Bù đủ 2 người"}
DAYTYPE_WORK, DAYTYPE_OFF, DAYTYPE_AL, DAYTYPE_NONE = "Làm", "OFF", "Nghỉ phép", "Không xếp ca"
DAYTYPE_AWAY, DAYTYPE_HOME = "Đi hỗ trợ", "Ở store gốc"
# off-floor activity (spec 002): paid, not on the floor
DAYTYPE_ACTIVITY = "Hoạt động"
ACTIVITY_VI = {"TRAINING": "Đi training", "BUSINESS_TRIP": "Công tác", "MEETING": "Họp"}
# why an employee has no shift [DECISION 30-Nov-2026]
OFF_REASON_VI = {"BUSY": "OFF bận", "WEEKLY": "OFF tuần", "ENOUGH": "OFF do đã đủ người", "CLOSED": "Store đóng cửa",
                 "NOT_STARTED": "Chưa vào làm"}
OFF_NOT_STARTED = OFF_REASON_VI["NOT_STARTED"]
# cpch_priority of the engine config -> ScheduleWeeks.PlanPriority (migration 0030)
PRIORITY_CODE = {"band_first": "target", "coverage_first": "coverage"}
# issues that describe system data, not the roster: kept in validation_issues.csv only
from ..validation.kpi import SYSTEM_DATA_CODES as HIDDEN_CODES  # noqa: E402

WEEK_COLS = ["StoreCode", "WeekStart", "WeekEnd", "StoreName", "OpeningTime", "ClosingTime", "Status", "Assessment", "TcphTarget",
             "WeeklyTcph", "TcphInTarget", "ForecastTc", "LaborHours", "NsoHours", "StaffCoveragePct", "ManagerCoveragePct",
             "EmployeeCount", "ErrorCount", "WarningCount", "AvailabilityWeek", "RunId", "Note", "CreatedAt", "CreatedBy",
             "SkillCoveragePct", "EstLaborCost", "EstFtCost", "EstPtCost", "EstRevenue", "EstLaborCostPct", "DemandMethod",
             "CpchTarget", "StoreIsb", "WeeklyCpch", "CpchInTarget", "ForecastCups", "CupPerTcWindowEnd",
             "BaselineCpch", "BaselineWeeklyHours", "BaselinePeriods", "PlanPriority"]
ROSTER_COLS = ["StoreCode", "WeekStart", "WorkDate", "Weekday", "EmployeeId", "EmployeeName", "Position", "EmploymentType",
               "LaborGroup", "HomeStore", "DayType", "StartTime", "EndTime", "Hours", "ShiftCode", "ShiftRole", "Note", "SortOrder",
               "OffReason", "SupportStore", "SkillNote", "SkillGapSlots", "StationPlan",
               "ActivityType", "ActivityHours", "ActivityStart", "ActivityEnd"]
DAILY_COLS = ["StoreCode", "WeekStart", "WorkDate", "Weekday", "DayStatus", "ForecastTc", "RegularHours", "TrainingHours", "NsoHours",
              "Tcph", "TcphInclNso", "TcphInTarget", "TargetHoursMin", "TargetHoursMax", "NeededStaffHours", "ScheduledStaffHours",
              "MissingStaffHours", "HoursWithoutManager", "Openers", "Closers",               "EstLaborCost", "EstFtCost", "EstPtCost", "EstRevenue",
              "EstLaborCostPct", "ForecastCups", "Cpch", "CpchInTarget", "CpchHoursMin", "CpchHoursMax"]
HOURLY_COLS = ["StoreCode", "WeekStart", "WorkDate", "Weekday", "Slot", "TimeSlot", "ForecastTc", "IsPeakHour", "NeededStaff",
               "ScheduledStaff", "ManagersOnDuty", "MissingStaff", "Status", "SkillNote"]
SLOT_COLS = ["StoreCode", "WeekStart", "WorkDate", "Weekday", "SlotStartMin", "TimeSlot", "ForecastTc", "ForecastTcInstore",
             "ForecastTcDelivery", "CupPerTcInstore", "CupPerTcDelivery", "ForecastCups", "LaborHours", "NeededStaff", "ScheduledStaff",
             "ManagersOnDuty", "MissingStaff", "Status", "IsPeak", "SkillNote"]
ISSUE_COLS = ["StoreCode", "WeekStart", "Severity", "WorkDate", "EmployeeId", "EmployeeName", "Message", "IssueCode"]

TABLE_COLS = {"ScheduleWeeks": WEEK_COLS, "ScheduleRoster": ROSTER_COLS, "ScheduleDailySummary": DAILY_COLS,
              "ScheduleHourlyCoverage": HOURLY_COLS, "ScheduleSlotCoverage": SLOT_COLS, "ScheduleIssues": ISSUE_COLS}
# worse status wins when two half hours are rolled up into one hour
_STATUS_RANK = {"OK": 0, "OVERSTAFF": 1, "STAFF_GAP": 2, "MANAGER_GAP": 3}


# ----------------------------------------------------------------------------- value helpers
def _dec(v, places: int = 1):
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if f != f or f in (float("inf"), float("-inf")):
        return None
    return Decimal(str(round(f, places)))


def _int(v):
    if v is None or (isinstance(v, float) and v != v):
        return None
    return int(round(float(v)))


def _bool(v):
    if v is None or (isinstance(v, float) and v != v):
        return None
    return bool(v)


def _text(v) -> str | None:
    if v is None or (isinstance(v, float) and v != v) or str(v) == "":
        return None
    return str(v)


def _time(minutes: int) -> time:
    m = int(minutes) % DAY_MINUTES
    return time(m // 60, m % 60)


def _hhmm(minutes: int) -> str:
    return "24:00" if minutes >= DAY_MINUTES else f"{minutes // 60:02d}:{minutes % 60:02d}"


def _cost(c: dict | None) -> tuple:
    """labor_cost.LaborCost day / week dict -> EstLaborCost, EstFtCost, EstPtCost, EstRevenue, EstLaborCostPct."""
    if not c:
        return (None,) * 5
    return _dec(c["total"], 0), _dec(c["ft"], 0), _dec(c["pt"], 0), _dec(c["revenue"], 0), _dec(c["pct"])


def _weekday(d: date) -> str:
    return WEEKDAY_VI[d.weekday()]


def _activity_note(b) -> str:
    """'Đi training: Barista L2' (+ window and paid hours when it is not the whole day)."""
    label = ACTIVITY_VI.get(b.activity, b.activity)
    when = f" {_hhmm(b.start_min)}–{_hhmm(b.end_min)}" if b.start_min is not None else ""
    return f"{label}{when}" + (f": {b.activity_note}" if b.activity_note else "")


def _join_note(a: str | None, b: str) -> str:
    return f"{a} · {b}" if a else b


def shift_role(tags: set[str]) -> str | None:
    roles = [SHIFT_ROLE_VI[t] for t in ("OPEN", "CLOSE", "MOD_FILL", "PAIR", "FLOOR") if t in tags]
    return ", ".join(roles) or None


# ----------------------------------------------------------------------------- payload
def build_payload(res, cfg, created_by: str | None = None, now: datetime | None = None, run_id: int | None = None) -> dict[str, list[dict]]:
    """RunResult -> rows (dicts keyed by column) per table. Pure: no DB access."""
    from ..issues import CRITICAL, WARNING
    from ..planning_window import server_today

    tz = ZoneInfo(cfg.timezone)
    now = (now or datetime.now(tz)).astimezone(tz)
    sid, week = res.store_id, res.week_start
    swi = res.swi
    store = swi.store if swi is not None else None
    emps = {e.employee_id: e for e in swi.employees} if swi is not None else {}
    issues = [i for i in res.issues if i.code not in HIDDEN_CODES]
    blocked = res.roster is None
    k = res.kpi
    daily = res.daily_kpi
    aw = swi.availability_week if swi is not None else None

    notes = []
    if week <= monday_of(server_today(cfg, now)):
        notes.append("Chạy thử cho tuần đã qua (back-test)")
    if aw and aw != week:
        notes.append(f"dùng lịch bận tuần {aw:%d/%m/%Y}")

    forecast_tc = labor = nso = cups_total = None
    if daily is not None and len(daily):
        open_days = daily[daily["status"] == "OPEN"]
        forecast_tc = open_days["adtc"].sum()
        labor = open_days["labor_reg"].sum()                                   # CPCH hours (Regular + Training)
        nso = open_days["labor_nso"].sum()                                     # NSO: outside CPCH
        if "cups" in open_days.columns:
            cups_total = float(open_days["cups"].sum())

    week_row = dict(zip(WEEK_COLS, (
        sid, week, week + timedelta(days=6), store.short_name if store else None,
        None if store is None or store.is_24h else _hhmm(store.opening_min),
        None if store is None or store.is_24h else _hhmm(store.closing_min),
        STATUS_VI["BLOCKED" if blocked else "DRAFT"], ASSESSMENT_VI.get(k.planning_status) if k else ASSESSMENT_VI["CRITICAL"],
        _dec(store.tcph_target, 2) if store else None, _dec(k.weekly_tcph, 2) if k else None, _bool(k.tcph_in_band) if k else None,
        _dec(forecast_tc), _dec(labor), _dec(nso), _dec(k.coverage_pct) if k else None, _dec(k.manager_coverage_pct) if k else None,
        len(emps), sum(i.severity == CRITICAL for i in issues), sum(i.severity == WARNING for i in issues),
        aw, run_id, "; ".join(notes) or None, now.replace(tzinfo=None, microsecond=0), created_by or getpass.getuser(),
        _dec(k.skill_coverage_pct) if k else None,
        *_cost(getattr(res, "labor_cost", None) and res.labor_cost.week),
        getattr(cfg, "demand_method", None) or "tcph",
        _dec(store.cpch_target, 2) if store is not None and store.cpch_target else None,
        _dec(store.store_isb, 2) if store is not None and store.store_isb is not None else None,
        _dec(k.weekly_cpch, 2) if k is not None else None,
        _bool(k.cpch_in_band) if k is not None else None,
        _dec(cups_total, 1),
        store.cup_window_end if store is not None else None,
        None, None, None,                                                      # Baseline*: filled by write_run (needs the DB)
        PRIORITY_CODE.get(getattr(cfg, "cpch_priority", None)) if getattr(cfg, "demand_method", None) == "cpch" else None,
    ), strict=True))

    roster_rows: list[dict] = []
    opens: dict[date, int] = {}
    closes: dict[date, int] = {}
    if not blocked:
        r = res.roster
        codes = swi.shift_codes
        skills = getattr(res, "skills", None)
        al_s, al_e = parse_hhmm(cfg.al_shift_start), parse_hhmm(cfg.al_shift_end)
        for order, emp in enumerate(sorted_employees(list(r.emps.values())), start=1):
            eid = emp.employee_id
            for d in r.dates:
                sh = r.shift_of(eid, d)
                note = support = None
                act = r.activity.get(eid, {}).get(d)
                act_cols = (act.activity, _dec(act.activity_hours), _time(act.start_min) if act.start_min is not None else None,
                            _time(act.end_min) if act.end_min is not None else None) if act is not None else (None, None, None, None)
                reason = OFF_REASON_VI.get(r.off_reason(eid, d) or "")
                skill_note, skill_slots = skills.employee_note(eid, d) if skills is not None else (None, None)
                station_plan = skills.station_plan(eid, d) if skills is not None else None
                if sh is not None:
                    row = (DAYTYPE_WORK, _time(sh.start_min), _time(sh.end_min), _dec(sh.hours), codes.lookup(sh.start_min, sh.end_min),
                           shift_role(sh.tags))
                    opens[d] = opens.get(d, 0) + ("OPEN" in sh.tags)
                    closes[d] = closes.get(d, 0) + ("CLOSE" in sh.tags)
                    if emp.is_borrowed:
                        note = f"Mượn từ store {emp.home_store}"
                    if act is not None:                                   # activity in a window: the shift row carries it
                        note = _join_note(note, _activity_note(act))
                elif d in r.al.get(eid, ()):
                    row = (DAYTYPE_AL, _time(al_s), _time(al_e), _dec(cfg.al_paid_hours), codes.lookup(al_s, al_e), None)
                elif d in r.away.get(eid, {}):
                    # hours belong to the receiving store [DECISION 30-Nov-2026]: no hours here; File 2 (uploaded by
                    # the home store) takes the shift from the receiving store's roster via SupportStore
                    support = r.away[eid][d]
                    row = (DAYTYPE_AWAY, None, None, Decimal("0"), None, None)
                    note = f"Hỗ trợ store {support} (giờ công tính cho store {support})"
                elif act is not None and act.start_min is None:
                    row = (DAYTYPE_ACTIVITY, None, None, _dec(act.activity_hours), None, None)
                    note = _activity_note(act)
                elif d in r.not_here.get(eid, ()):
                    row = (DAYTYPE_HOME, None, None, Decimal("0"), None, None)
                    note = f"Nhân viên store {emp.home_store}"
                elif d not in r.open_dates or d in r.off.get(eid, ()):
                    row = (DAYTYPE_OFF, None, None, Decimal("0"), None, None)
                else:
                    row = (DAYTYPE_NONE, None, None, Decimal("0"), None, None)
                if act is not None and act.start_min is not None and sh is None:
                    note = _join_note(note, _activity_note(act))
                day_type, st, en, hrs, code, role = row
                roster_rows.append(dict(zip(ROSTER_COLS, (
                    sid, week, d, _weekday(d), eid, emp.name, emp.position_display, emp.employment_type, emp.labor_group,
                    emp.home_store, day_type, st, en, hrs, code, role, note[:200] if note else None, order, reason, support,
                    skill_note[:300] if skill_note else None, skill_slots,
                    station_plan[:800] if station_plan else None, *act_cols), strict=True)))

    daily_rows: list[dict] = []
    lc = getattr(res, "labor_cost", None)
    if daily is not None:
        for x in daily.to_dict("records"):
            g = x.get
            d = g("date")
            daily_rows.append(dict(zip(DAILY_COLS, (
                sid, week, d, _weekday(d), "Mở cửa" if g("status") == "OPEN" else "Đóng cửa", _dec(g("adtc")),
                _dec(g("labor_reg")), _dec(g("labor_train")), _dec(g("labor_nso")), _dec(g("tcph"), 2), _dec(g("tcph_nso"), 2),
                _bool(g("tcph_in_band")),
                _dec(g("tcph_band_min_hours") if g("tcph_band_min_hours") is not None else g("band_min_hours")),
                _dec(g("tcph_band_max_hours") if g("tcph_band_max_hours") is not None else g("band_max_hours")),
                _int(g("required_hours")),
                _int(g("scheduled_hours")), _int(g("staff_gap_hours")), _int(g("manager_gap_hours")), opens.get(d, 0), closes.get(d, 0),
                *_cost(lc.days.get(d) if lc is not None else None),
                _dec(g("cups"), 1), _dec(g("cpch"), 2), _bool(g("cpch_in_band")),
                _dec(g("cups") / store.report_ceiling) if store is not None and store.uses_cpch and g("cups") is not None else None,
                _dec(g("cups") / store.report_floor) if store is not None and store.uses_cpch and g("cups") is not None else None), strict=True)))

    slot_rows: list[dict] = []
    hourly_rows: list[dict] = []
    if res.coverage is not None:
        hours: dict[tuple[date, int], dict] = {}
        for c in res.coverage.itertuples(index=False):
            m = int(c.slot)
            note = (_text(getattr(c, "skill_note", None)) or "")[:300] or None
            slot_rows.append(dict(zip(SLOT_COLS, (
                sid, week, c.date, _weekday(c.date), m, f"{_hhmm(m)}-{_hhmm(m + SLOT_MINUTES)}",
                _dec(c.forecast_tc, 2), _dec(getattr(c, "tc_dine_in", None), 2), _dec(getattr(c, "tc_delivery", None), 2),
                _dec(getattr(c, "cpt_instore", None), 3), _dec(getattr(c, "cpt_delivery", None), 3),
                _dec(getattr(c, "cups", None), 2), _dec(getattr(c, "labor_hours", None), 3),
                int(c.required_staff), int(c.scheduled_staff), int(c.scheduled_manager), int(c.staff_gap),
                COVERAGE_VI.get(str(c.status), str(c.status)), bool(c.is_peak), note), strict=True)))
            h = m // 60
            agg = hours.get((c.date, h))
            if agg is None:
                hours[(c.date, h)] = {"tc": float(c.forecast_tc or 0.0), "peak": bool(c.is_peak), "need": int(c.required_staff),
                                      "sched": int(c.scheduled_staff), "mgr": int(c.scheduled_manager), "gap": int(c.staff_gap),
                                      "status": str(c.status), "notes": [note] if note else []}
            else:
                agg["tc"] += float(c.forecast_tc or 0.0)
                agg["peak"] = agg["peak"] or bool(c.is_peak)
                agg["need"] = max(agg["need"], int(c.required_staff))
                agg["sched"] = min(agg["sched"], int(c.scheduled_staff))
                agg["mgr"] = min(agg["mgr"], int(c.scheduled_manager))
                agg["gap"] = max(agg["gap"], int(c.staff_gap))
                if _STATUS_RANK.get(str(c.status), 0) > _STATUS_RANK.get(agg["status"], 0):
                    agg["status"] = str(c.status)
                if note and note not in agg["notes"]:
                    agg["notes"].append(note)
        for (d, h), a in hours.items():
            hourly_rows.append(dict(zip(HOURLY_COLS, (
                sid, week, d, _weekday(d), h, f"{h:02d}:00-{(h + 1) % 24:02d}:00", _dec(a["tc"]), a["peak"],
                a["need"], a["sched"], a["mgr"], a["gap"], COVERAGE_VI.get(a["status"], a["status"]),
                ("; ".join(a["notes"]))[:300] or None), strict=True)))

    issue_rows: list[dict] = []
    for i in issues:
        if i.severity not in (CRITICAL, WARNING):
            continue                                   # INFO stays in validation_issues.csv
        name = emps[i.employee_id].name if i.employee_id in emps else None
        issue_rows.append(dict(zip(ISSUE_COLS, (sid, week, SEVERITY_VI[i.severity], i.date, i.employee_id, name, i.message[:1000], i.code), strict=True)))
    for rec in (k.recommendations if k else []):
        issue_rows.append(dict(zip(ISSUE_COLS, (sid, week, SEVERITY_VI["SUGGESTION"], rec.get("date"), None, None,
                                                str(rec["text"])[:1000], rec.get("type")), strict=True)))
    order = {"Lỗi": 0, "Cảnh báo": 1, "Gợi ý": 2}
    issue_rows.sort(key=lambda r: (order[r["Severity"]], r["WorkDate"] or date.min, r["IssueCode"] or ""))

    return {"ScheduleWeeks": [week_row], "ScheduleRoster": roster_rows, "ScheduleDailySummary": daily_rows,
            "ScheduleHourlyCoverage": hourly_rows, "ScheduleSlotCoverage": slot_rows, "ScheduleIssues": issue_rows}


# ----------------------------------------------------------------------------- write
def write_payload(engine: Engine, payload: dict, schema: str = "sched", built_by: str | None = None, after=None) -> bool:
    """Replace the store-week in one transaction + bump sched.meta_build. Returns True when an older roster was replaced.
    `after(conn)` runs in the same transaction once the rows are in (manual-edit flags + edit log)."""
    wk = payload["ScheduleWeeks"][0]
    with engine.begin() as conn:
        replaced = conn.execute(text(f"DELETE FROM {schema}.ScheduleWeeks WHERE StoreCode = :s AND WeekStart = :w"),
                                {"s": wk["StoreCode"], "w": wk["WeekStart"]}).rowcount > 0
        for table, cols in TABLE_COLS.items():
            rows = payload[table]
            if rows:
                conn.execute(text(f"INSERT INTO {schema}.{table} ({', '.join(cols)}) VALUES ({', '.join(':' + c for c in cols)})"), rows)
        if after is not None:
            after(conn)
        v = int(conn.execute(text(f"SELECT ISNULL(MAX(DataVersion), 0) + 1 FROM {schema}.meta_build")).scalar())
        conn.execute(text(f"INSERT INTO {schema}.meta_build (Component, DataVersion, BuiltAt, BuiltBy, Detail) VALUES "
                          f"('schedule', :v, :t, :u, :d)"),
                     {"v": v, "t": wk["CreatedAt"], "u": built_by or wk["CreatedBy"], "d": f"{wk['StoreCode']} {wk['WeekStart']}"})
    return replaced


def write_run(res, cfg, engine: Engine | None = None, created_by: str | None = None, run_id: int | None = None) -> tuple[bool, dict[str, int]]:
    from ..db import get_engine
    from ..inputs.baseline import store_baseline

    engine = engine or get_engine()
    payload = build_payload(res, cfg, created_by, run_id=run_id)
    payload["ScheduleWeeks"][0].update(store_baseline(engine, res.store_id, res.week_start))
    replaced = write_payload(engine, payload)
    return replaced, {t: len(payload[t]) for t in TABLE_COLS}
