"""Store-week pipeline.

* `prepare_store_week()` - load + validate inputs and build demand (P0 + P1).
* `run_store_week()`     - pre-flight (6.0) + greedy optimizer (6.4) + validation (6.1 / 8)
                           + output tables (7.1), review workbook and File 2 (7.2).
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

import pandas as pd

from .calendar import StoreCalendar
from .config import DATA_DIR, REPORTS_DIR, Config
from .demand.slots import PeakWindow, build_slot_demand, daily_demand, split_hourly, week_peak_windows
from .inputs.availability_file import default_availability_path, load_availability_file
from .inputs.forecast import load_store_week_forecast, read_forecast
from .inputs.loaders import load_busy, load_employees, resolve_store
from .inputs.shift_codes import ShiftCodeTable, load_shift_codes
from .issues import IssueLog
from .labor_cost import LaborCost, LaborRate, estimate_labor_cost
from .models import BusyBlock, Employee, StoreParams
from .optimizer.greedy import optimise
from .optimizer.preflight import TemplateSet, build_templates
from .optimizer.roster import Roster
from .output.attendance import format_errors, write_attendance_file
from .output.review import write_review_workbook
from .output.tables import build_daily_kpi, build_schedule, build_slot_coverage, build_validation_issues, roster_grid
from .planning_window import can_publish, check_planning_window
from .timeutil import parse_hhmm
from .validation.kpi import WeekKPI, compute_kpi
from .validation.rules import validate_roster
from .validation.skills import SkillResult, evaluate_skills


@dataclass(frozen=True)
class InputPaths:
    """File source for offline debugging (the platform reads SQL, see SqlSource): CSV/XLSX in the SPEC Section 2 layout.
    Employees + busy come from `availability_dir/Availability File {store}.xlsx`, else from dim_employee / busy."""
    dim_store: Path
    ops_input: Path
    dim_employee: Path | None = None
    busy: Path | None = None
    availability_dir: Path | None = DATA_DIR    # per-store "Availability File {store}.xlsx" (preferred when present)
    shift_codes: Path | None = None             # CSV shift_code,start,end,duration_hours (the platform uses dbo.dim_shift_code)
    forecast: Path = DATA_DIR / "forecast_tc_30min.parquet"      # 30-min rows (columns of sched.vw_engine_forecast_30min)
    busy_semantics: str = "busy"                # see inputs.availability_file

    def employee_sources(self, store_id: str) -> tuple[object, object, str]:
        """-> (dim_employee source, busy source, description)."""
        if self.availability_dir is not None:
            p = default_availability_path(self.availability_dir, store_id)
            if p.exists():
                emp, busy = load_availability_file(p, store_id, self.busy_semantics)
                return emp, busy, f"{p.name} (busy_semantics={self.busy_semantics})"
        if self.dim_employee is None or self.busy is None:
            raise FileNotFoundError(f"no Availability File for store {store_id} and no dim_employee / busy files given")
        return self.dim_employee, self.busy, f"{self.dim_employee.name} + {self.busy.name}"


@dataclass(frozen=True)
class SqlSource:
    """Read inputs from SQL Server views sched.vw_engine_* (dbo tables of the ASP.NET app).
    availability_week: busy data of that week is reused for the schedule week (back-test); None = same week."""
    conn: str | None = None
    availability_week: date | None = None
    # back-test scenario C: {(date, hour): actual bills} replaces the forecast quantile column for the week (spread over the
    # two half hours in proportion to the forecast, demand.slots.split_hourly)
    tc_override: dict | None = field(default=None, compare=False, hash=False)


@dataclass
class StoreWeekInput:
    store: StoreParams
    calendar: StoreCalendar
    week_start: date
    employees: list[Employee]
    busy: list[BusyBlock]
    shift_codes: ShiftCodeTable
    demand: pd.DataFrame                    # slot grid with required_staff
    daily: pd.DataFrame                     # per date budget / band / feasibility
    peak_windows: list[PeakWindow] = field(default_factory=list)
    employee_source: str = ""
    availability_week: date | None = None
    proficiency: dict[str, dict[str, int]] | None = None   # None = no Proficiency source (file mode): skill check skipped
    labor_rate: LaborRate | None = None                    # sched.labor_cost_rate (None = no estimate)
    labor_weights: dict[str, float] = field(default_factory=dict)
    # 24h stores, H17 across the week boundary: employees whose previous-week Sunday shift crosses midnight;
    # None = previous week's roster not known (file mode / no stored roster)
    prev_night: frozenset[str] | None = None


@dataclass
class RunResult:
    store_id: str
    week_start: date
    issues: IssueLog
    swi: StoreWeekInput | None = None
    templates: TemplateSet | None = None
    roster: Roster | None = None
    schedule: pd.DataFrame | None = None
    coverage: pd.DataFrame | None = None
    daily_kpi: pd.DataFrame | None = None
    validation_issues: pd.DataFrame | None = None
    grid: pd.DataFrame | None = None
    kpi: WeekKPI | None = None
    out_dir: Path | None = None
    files: dict[str, Path] = field(default_factory=dict)
    file2_errors: list[str] = field(default_factory=list)
    skills: SkillResult | None = None
    labor_cost: LaborCost | None = None

    @property
    def blocked(self) -> bool:
        return self.roster is None


def check_manager_capacity(cal: StoreCalendar, week_start: date, employees: list[Employee],
                           busy: list[BusyBlock], cfg: Config, issues: IssueLog) -> None:
    """SPEC 4.4: MOD-hours needed ~ window x open days vs 48h per manager-group employee."""
    n_open = len(cal.open_dates(week_start))
    span = 24.0 if cal.store.is_24h else cal.window_hours
    need = span * n_open
    al = {b.employee_id for b in busy if b.is_al or b.all_day_activity}
    al_hours = {e: cfg.al_paid_hours * sum(1 for b in busy if (b.is_al or b.all_day_activity) and b.employee_id == e) for e in al}
    mods = [e for e in employees if e.counts_as_mod]
    trainers = [e for e in employees if e.can_act_as_manager and e.labor_group != "Training"]
    cap_mod = sum(cfg.ft_max_weekly_hours - al_hours.get(e.employee_id, 0) for e in mods)
    cap_all = cap_mod + sum(cfg.ft_max_weekly_hours - al_hours.get(e.employee_id, 0) for e in trainers)
    if cap_all < need:
        issues.warning("INSUFFICIENT_MANAGER_CAPACITY",
                       f"MOD hours needed ~{need:.0f}h ({span:g}h x {n_open} days) but {len(mods)} manager-group "
                       f"+ {len(trainers)} Barista Trainer give at most {cap_all:.0f}h; MANAGER_GAP expected")
    elif cap_mod < need:
        issues.info("MANAGER_CAPACITY_NEEDS_TRAINER",
                    f"MOD hours needed ~{need:.0f}h; managers give {cap_mod:.0f}h, Barista Trainer fallback required")


def check_fixed_labor_vs_band(daily: pd.DataFrame, employees: list[Employee], busy: list[BusyBlock], store: StoreParams,
                              cfg: Config, issues: IssueLog) -> None:
    """Band-first sanity check: fixed employees (FT / manager) always work 6 x 8h. If that alone exceeds the
    weekly band max hours (TC / band floor), the band cannot be met and PT get no hours."""
    fixed = [e for e in employees if e.is_fixed]
    away_days = {e.employee_id: sum(1 for b in busy if (b.is_al or b.away_to or b.all_day_activity) and b.employee_id == e.employee_id) for e in fixed}

    def local_days(e: Employee) -> int:
        if e.is_borrowed:
            return len(e.borrowed_weekdays or ())
        return cfg.ft_work_days_per_week - away_days[e.employee_id]

    fixed_hours = sum(cfg.ft_shift_hours * max(0, local_days(e)) for e in fixed)
    volume = float(daily["volume"].sum()) if "volume" in daily.columns else float(daily["adtc"].sum())
    band_max, band_min = volume / store.report_floor, volume / store.report_ceiling
    if fixed_hours > band_max + 1e-6:
        prod = volume / fixed_hours if fixed_hours else float("nan")
        code = "FIXED_LABOR_EXCEEDS_CPCH_BAND" if store.uses_cpch else "FIXED_LABOR_EXCEEDS_TCPH_BAND"
        unit = "cups" if store.uses_cpch else "TC"
        issues.warning(code,
                       f"{len(fixed)} fixed employees give {fixed_hours:g}h/week before any PT, but the band allows "
                       f"{band_min:.0f}-{band_max:.0f}h ({unit} {volume:.0f} / band floor {store.report_floor:.2f}); weekly {store.prod_name} <= {prod:.2f} "
                       f"even with 0 PT hours. Band-first will leave PT unused; review headcount or the target")


def _cpch_frame(store: StoreParams, fc: pd.DataFrame, employees: list[Employee], proficiency, cfg: Config, issues: IssueLog,
                 paths, week_start: date, stored_target: float | None, stored_isb: float | None,
                 stored_window: date | None) -> tuple[StoreParams, pd.DataFrame]:
    """ISB -> CPCH target, cup per TC of the snapshot, cups on the forecast frame. Critical CUP_PER_TC_MISSING stops the run."""
    from dataclasses import replace

    from .demand.cpch import IsbPerson, cpch_target, store_isb
    from .inputs.cup_per_tc import annotate_cups, latest_window, load_rates, load_uplifts

    people = [IsbPerson(e.labor_group, (proficiency or {}).get(e.employee_id) or None, borrowed=e.is_borrowed) for e in employees]
    isb = store_isb(people) if stored_isb is None else float(stored_isb)
    target = cpch_target(isb, cfg) if stored_target is None else float(stored_target)
    window = stored_window
    if isinstance(paths, SqlSource):
        from .db import get_engine
        engine = get_engine(paths.conn)
        if window is None:
            window = latest_window(engine, store.store_id, week_start)
        if window is None:
            issues.critical("CUP_PER_TC_MISSING",
                            f"store {store.store_id}: không có snapshot cup per TC với WindowEnd < {week_start:%d/%m/%Y}. Không xếp lịch.",
                            store_id=store.store_id)
        else:
            rates = load_rates(engine, store.store_id, window)
            events: set[tuple[str, str]] = set()
            if "day_type" in fc.columns:
                special = fc[fc["day_type"].isin(["MEGA", "SOCIAL"])]
                for day_type, event_key in special[["day_type", "event_key"]].drop_duplicates().itertuples(index=False):
                    events.add((str(day_type), str(event_key or day_type)))
            fc = annotate_cups(fc, rates, load_uplifts(engine, store.store_id, events), issues, store.store_id)
    elif "cups" not in fc.columns and "cpt_instore" not in fc.columns:
        issues.critical("CUP_PER_TC_MISSING",
                        f"store {store.store_id}: forecast không có số ly hoặc cup per TC. Không xếp lịch.",
                        store_id=store.store_id)
    store = replace(store, demand_method="cpch", cpch_target=target, store_isb=isb, cup_window_end=window,
                    cpch_ceiling_mult=1 + cfg.cpch_band_pct, cpch_floor_mult=1 - cfg.cpch_band_pct,
                    cpch_range=(cfg.cpch_min, cfg.cpch_max) if cfg.cpch_priority == "coverage_first" else None)
    return store, fc


def prepare_store_week(store_id: str, week_start: date, cfg: Config, paths: InputPaths | SqlSource = SqlSource(),
                       issues: IssueLog | None = None, now=None,
                       stored_schedule: bool = False,
                       stored_cpch_target: float | None = None, stored_store_isb: float | None = None,
                       stored_cup_window: date | None = None) -> tuple[StoreWeekInput | None, IssueLog]:
    """stored_schedule = the inputs are read to edit / update a schedule already stored (sửa ca tay, "Cập nhật lịch"):
    the current week is allowed (those paths refuse past days themselves); a new run needs a week after the current one."""
    issues = issues if issues is not None else IssueLog(store_id=store_id, week_start=week_start)

    if stored_schedule:
        if week_start.weekday() != 0:
            issues.critical("WEEK_START_NOT_MONDAY", f"week_start {week_start} is not a Monday")
            return None, issues
    elif not check_planning_window(week_start, cfg, issues, now=now):
        return None, issues

    availability_week = None
    proficiency = None
    labor_rate, labor_weights = None, {}
    if isinstance(paths, SqlSource):
        from .db import get_engine
        from .inputs.sql_source import load_sql_inputs, load_sql_shift_codes

        engine = get_engine(paths.conn)
        shift_codes = load_shift_codes(load_sql_shift_codes(engine), issues)          # dbo.dim_shift_code
        sql = load_sql_inputs(engine, store_id, week_start, paths.availability_week)
        availability_week = sql.availability_week
        proficiency = sql.proficiency
        labor_rate, labor_weights = sql.labor_rate, sql.labor_weights
        store = resolve_store(store_id, sql.dim_store, sql.ops, cfg, issues)
        employees = load_employees(sql.employees, issues, store_id=store_id)
        employees += borrowed_employees(sql.secondments_in, store_id, issues)
        busy = load_busy(sql.busy, employees, issues, store_id=store_id)
        busy += away_blocks(sql.secondments_out, {e.employee_id for e in employees}, issues)
        busy += activity_blocks(sql.activities, {e.employee_id for e in employees}, issues)
        forecast_frame = read_forecast(sql.forecast) if len(sql.forecast) else None
        if forecast_frame is not None and paths.tc_override is not None:
            q = cfg.forecast_quantile
            forecast_frame = forecast_frame.copy()
            forecast_frame[q] = split_hourly(forecast_frame, paths.tc_override, q, date_col="forecast_date")
            issues.info("FORECAST_REPLACED_BY_ACTUAL", "back-test: forecast replaced by actual TC (scenario C)")
        src_label = "SQL Server" + (f" (lịch bận tuần {availability_week})" if availability_week != week_start else "")
        prev_night = load_prev_night(engine, store_id, week_start) if store is not None and store.is_24h else None
    else:
        if paths.shift_codes is None:
            raise ValueError("file source needs InputPaths.shift_codes (CSV); the platform reads dbo.dim_shift_code")
        shift_codes = load_shift_codes(paths.shift_codes, issues)
        store = resolve_store(store_id, paths.dim_store, paths.ops_input, cfg, issues)
        emp_src, busy_src, src_label = paths.employee_sources(store_id)
        employees = load_employees(emp_src, issues, store_id=store_id)
        busy = load_busy(busy_src, employees, issues, store_id=store_id)
        forecast_frame = read_forecast(paths.forecast)
        prev_night = None
    if store is None:
        return None, issues
    if forecast_frame is None:
        issues.critical("FORECAST_MISSING_WEEK", f"no forecast rows for store {store_id}, week_start {week_start}", store_id=store_id)
        return None, issues

    cal = StoreCalendar(store)
    fc = load_store_week_forecast(forecast_frame, cal, week_start, cfg, issues)
    if fc.empty:
        return None, issues
    if cfg.demand_method == "cpch":
        store, fc = _cpch_frame(store, fc, employees, proficiency, cfg, issues, paths, week_start,
                                stored_cpch_target, stored_store_isb, stored_cup_window)
        if issues.has_critical():
            return None, issues
        cal = StoreCalendar(store)
        demand = build_slot_demand(fc, store, cfg, cpch_target=store.cpch_target)
    else:
        demand = build_slot_demand(fc, store, cfg)
    daily = daily_demand(demand, store, issues)
    check_manager_capacity(cal, week_start, employees, busy, cfg, issues)
    check_fixed_labor_vs_band(daily, employees, busy, store, cfg, issues)

    # Returned even with CRITICAL issues (e.g. NO_MANAGER) so demand can still be inspected;
    # the optimizer must refuse to run when issues.has_critical().
    return StoreWeekInput(
        store=store, calendar=cal, week_start=week_start, employees=employees, busy=busy,
        shift_codes=shift_codes, demand=demand, daily=daily, peak_windows=week_peak_windows(demand, cfg, store.min_staff_per_slot),
        employee_source=src_label, availability_week=availability_week, proficiency=proficiency,
        labor_rate=labor_rate, labor_weights=labor_weights, prev_night=prev_night,
    ), issues


def load_prev_night(engine, store_id: str, week_start: date) -> frozenset[str] | None:
    """24h store, H17 across the week boundary: employees whose stored shift on the previous Sunday crosses midnight.
    None when the previous week has no stored roster."""
    from datetime import timedelta

    from sqlalchemy import text

    prev = week_start - timedelta(days=7)
    with engine.connect() as conn:
        if not conn.execute(text("SELECT COUNT(*) FROM sched.ScheduleWeeks WHERE StoreCode = :s AND WeekStart = :w"),
                            {"s": store_id, "w": prev}).scalar():
            return None
        rows = conn.execute(text(
            "SELECT EmployeeId FROM sched.ScheduleRoster WHERE StoreCode = :s AND WeekStart = :w AND WorkDate = :d "
            "AND DayType = N'Làm' AND StartTime IS NOT NULL AND EndTime IS NOT NULL "
            "AND EndTime < StartTime AND EndTime <> '00:00'"), {"s": store_id, "w": prev, "d": week_start - timedelta(days=1)})
        return frozenset(str(r[0]) for r in rows)


def borrowed_employees(secondments, store_id: str, issues: IssueLog) -> list[Employee]:
    """Employees lent to this store: they can work here only on the secondment dates."""
    from .inputs.loaders import classify_position, parse_employment_type, parse_labor_group

    out: list[Employee] = []
    for s in secondments:
        et, lg = parse_employment_type(s.employment_type), parse_labor_group(s.labor_group)
        if et is None or lg is None:
            issues.warning("SECONDMENT_EMPLOYEE_INVALID", f"{s.employee_id} {s.name}: employment_type / labor_group invalid; not added",
                           employee_id=s.employee_id)
            continue
        disp, is_mgr, rank, can_act = classify_position(s.position)
        out.append(Employee(
            employee_id=s.employee_id, store_id=store_id, name=s.name, position=s.position, position_display=disp,
            employment_type=et, labor_group=lg, is_manager=is_mgr, manager_rank=rank, can_act_as_manager=can_act,
            is_fixed=et == "FT" or is_mgr, is_special_pt=et == "PT" and lg in ("Training", "NSO"),
            home_store=s.home_store, borrowed_weekdays=frozenset(d.weekday() for d in s.dates),
        ))
        issues.info("SECONDMENT_IN", f"{s.employee_id} {s.name} (store {s.home_store}) works here on "
                    f"{', '.join(d.strftime('%a %d/%m') for d in s.dates)}", employee_id=s.employee_id)
    return out


def activity_blocks(activities: list[dict], employee_ids: set[str], issues: IssueLog) -> list[BusyBlock]:
    """Off-floor activities (sched.employee_activity) of this store's employees: busy for shifts (whole day or a window),
    paid, never counted as people on the floor [spec 002]."""
    out: list[BusyBlock] = []
    for a in activities:
        eid = str(a["employee_id"])
        if eid not in employee_ids:
            issues.warning("ORPHAN_ACTIVITY_RECORD", f"activity row for unknown / inactive employee {eid}", employee_id=eid)
            continue
        s, e = parse_hhmm(a.get("start_time")), parse_hhmm(a.get("end_time"))
        if (s is None) != (e is None) or (s is not None and e <= s):
            issues.warning("BAD_ACTIVITY_TIME", f"{eid}: activity time {a.get('start_time')!r}-{a.get('end_time')!r} ignored", employee_id=eid)
            continue
        d = a["work_date"]
        out.append(BusyBlock(eid, d.weekday(), s, e, activity=str(a["activity_type"]), activity_hours=float(a["paid_hours"]),
                             activity_note=a.get("note") or None))
    return out


def away_blocks(secondments, employee_ids: set[str], issues: IssueLog) -> list[BusyBlock]:
    """This store's employees lent elsewhere: away the whole day (counts as a working day for H08)."""
    out: list[BusyBlock] = []
    for s in secondments:
        if s.employee_id not in employee_ids:
            continue
        for d in s.dates:
            out.append(BusyBlock(s.employee_id, d.weekday(), None, None, away_to=s.receiving_store))
        issues.info("SECONDMENT_OUT", f"{s.employee_id} {s.name} works at store {s.receiving_store} on "
                    f"{', '.join(d.strftime('%a %d/%m') for d in s.dates)}", employee_id=s.employee_id)
    return out


def run_store_week(store_id: str, week_start: date, cfg: Config, paths: InputPaths | SqlSource = SqlSource(),
                   out_dir: Path | None = None, export_file2: bool = False, write_outputs: bool = True, now=None) -> RunResult:
    swi, issues = prepare_store_week(store_id, week_start, cfg, paths, now=now)
    res = RunResult(store_id=store_id, week_start=week_start, issues=issues, swi=swi)
    if swi is None or issues.has_critical():
        return res

    res.templates = build_templates(swi.calendar, swi.shift_codes, cfg, issues)       # 6.0
    if issues.has_critical():
        return res

    roster = optimise(swi, res.templates, cfg, issues)                                 # 6.4
    evaluate_roster(res, roster, cfg, sql_inputs=isinstance(paths, SqlSource))

    if write_outputs:
        _write_outputs(res, cfg, out_dir, export_file2)
    return res


def evaluate_roster(res: RunResult, roster, cfg: Config, sql_inputs: bool = True) -> RunResult:
    """Validation + outputs + KPI of a roster (engine result or a roster rebuilt from the DB after a manual edit)."""
    swi, issues, store_id = res.swi, res.issues, res.store_id
    validate_roster(roster, swi.shift_codes, cfg, issues)                              # 6.1 / 8
    res.roster = roster
    res.schedule = build_schedule(roster, swi.shift_codes, cfg)                        # 7.1
    res.coverage = build_slot_coverage(swi, roster, cfg)
    res.skills = evaluate_skills(roster, swi.proficiency, issues)                      # Proficiency Chart (check only)
    res.coverage["skill_note"] = [res.skills.notes.get((d, int(h))) for d, h in zip(res.coverage["date"], res.coverage["slot"], strict=True)]
    res.daily_kpi = build_daily_kpi(swi, roster, res.coverage)
    if swi.labor_rate is not None:                                                     # display only, not optimised
        tc = dict(zip(res.daily_kpi["date"], res.daily_kpi["adtc"].fillna(0.0), strict=True)) if "adtc" in res.daily_kpi else {}
        res.labor_cost = estimate_labor_cost(roster, swi.labor_rate, swi.labor_weights, tc)
        for key, col in (("ft", "est_ft_cost"), ("pt", "est_pt_cost"), ("total", "est_labor_cost"), ("revenue", "est_revenue"),
                         ("pct", "est_labor_cost_pct")):
            res.daily_kpi[col] = [res.labor_cost.days.get(d, {}).get(key) for d in res.daily_kpi["date"]]
    elif sql_inputs:
        issues.info("LABOR_COST_RATE_MISSING", f"no labor cost rate for store {store_id} (sched.labor_cost_rate): cost estimate skipped")
    res.grid = roster_grid(roster, cfg)
    res.kpi = compute_kpi(res.coverage, res.schedule, res.daily_kpi, swi.store, issues)
    res.kpi.skill_coverage_pct = res.skills.coverage_pct
    res.validation_issues = build_validation_issues(issues)
    return res


def _write_outputs(res: RunResult, cfg: Config, out_dir: Path | None, export_file2: bool) -> None:
    swi, issues, store_id, week_start = res.swi, res.issues, res.store_id, res.week_start
    out = out_dir or (REPORTS_DIR / f"schedule_{store_id}_{week_start:%Y%m%d}")
    out.mkdir(parents=True, exist_ok=True)
    res.out_dir = out
    for name, df in (("schedule", res.schedule), ("slot_coverage", res.coverage), ("daily_kpi", res.daily_kpi),
                     ("validation_issues", res.validation_issues), ("roster_grid", res.grid)):
        p = out / f"{name}.csv"
        df.to_csv(p, index=False, encoding="utf-8-sig")
        res.files[name] = p
    kpi_path = out / "kpi.json"
    kpi_path.write_text(json.dumps({**res.kpi.as_dict(), "recommendations": res.kpi.recommendations}, default=str, indent=2, ensure_ascii=False),
                        encoding="utf-8")
    res.files["kpi"] = kpi_path
    res.files["review"] = write_review_workbook(out / f"review_{store_id}_{week_start:%Y%m%d}.xlsx", res.grid, res.coverage,
                                               res.daily_kpi, res.validation_issues, res.kpi.as_dict(), res.kpi.recommendations,
                                               res.schedule)
    if export_file2:
        if not can_publish(cfg):
            issues.warning("FILE2_EXPORT_BACKTEST", "File 2 written in back-test mode (allow_past_weeks) for review only; publishing is blocked")
        missing: list[str] = []
        p, errs = write_attendance_file(res.schedule, swi.employees, swi.store, week_start, swi.shift_codes, cfg, out,
                                       away=res.roster.away if res.roster is not None else None, missing=missing)
        for m in missing:
            issues.warning("FILE2_SUPPORT_SHIFT_MISSING", f"File 2 để trống ngày đi hỗ trợ: {m}")
        if p is not None:
            res.files["file2"] = p
        else:
            res.file2_errors = errs
            issues.critical("FILE2_BLOCKED", "File 2 not written: " + format_errors(errs))
        res.validation_issues = build_validation_issues(issues)
        res.validation_issues.to_csv(res.files["validation_issues"], index=False, encoding="utf-8-sig")
