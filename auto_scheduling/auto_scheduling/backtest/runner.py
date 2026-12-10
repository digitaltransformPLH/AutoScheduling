"""Back-test of one store-week: four scenarios scored on the same demand.

A  SM plan     - File 2 the SM uploaded (sched.actual_roster Source = SM_PLAN)
A2 Attendance  - clock in / out (Source = ATTENDANCE), the reference of what really happened
B  Engine      - engine on the forecast, exactly as in the pilot
C  Engine (TC) - engine on the actual TC: upper bound; B far below C = forecast error, not scheduling

Nothing is written to the Schedule* tables: the engine runs in memory (write_outputs=False).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta

import pandas as pd
from sqlalchemy import Engine, text

from ..config import Config
from ..models import Employee
from ..pipeline import SqlSource, run_store_week
from ..timeutil import WEEKDAYS
from . import actuals as act
from .evaluate import ScoreCard, build_roster, demand_from_tc, score_roster

SCENARIOS = {"A": "A · SM xếp (File 2)", "A2": "A2 · Chấm công thực tế", "B": "B · Engine + forecast", "C": "C · Engine + TC thực tế"}


@dataclass
class FileInputs:
    """Optional files used instead of sched.actual_* (dry runs without loading the DB)."""
    tc: pd.DataFrame | None = None
    rosters: dict[str, pd.DataFrame] = field(default_factory=dict)      # source -> frame (actuals.ROSTER_COLS)


@dataclass
class StoreWeekBacktest:
    store_id: str
    week_start: date
    availability_week: date | None
    cards: dict[str, ScoreCard] = field(default_factory=dict)
    forecast_days: list[dict] = field(default_factory=list)
    forecast_week: dict | None = None
    notes: list[str] = field(default_factory=list)


def _week_slice(df: pd.DataFrame, store: str, week: date) -> pd.DataFrame:
    if df is None or df.empty:
        return df
    return df[(df["store_id"] == store) & (df["date"] >= week) & (df["date"] <= week + timedelta(days=6))]


def _extra_employees(engine: Engine | None, ids: set[str], store: str) -> dict[str, Employee]:
    """Employees of the actual roster that are not on the store's current list (left, other store): master data."""
    if not ids or engine is None:
        return {}
    from ..inputs.loaders import classify_position, parse_employment_type, parse_labor_group
    names = [f"e{i}" for i in range(len(ids))]
    with engine.connect() as conn:
        res = conn.execute(text(f"SELECT employee_id, store_id, name, position, employment_type, labor_group FROM sched.vw_engine_employee "
                                f"WHERE employee_id IN ({', '.join(':' + n for n in names)})"), dict(zip(names, sorted(ids), strict=True)))
        rows = list(res)
    out = {}
    for r in rows:
        et, lg = parse_employment_type(r.employment_type) or "PT", parse_labor_group(r.labor_group) or "Regular"
        disp, is_mgr, rank, can_act = classify_position(r.position)
        out[str(r.employee_id)] = Employee(
            employee_id=str(r.employee_id), store_id=store, name=r.name, position=r.position, position_display=disp,
            employment_type=et, labor_group=lg, is_manager=is_mgr, manager_rank=rank, can_act_as_manager=can_act,
            is_fixed=et == "FT" or is_mgr, is_special_pt=et == "PT" and lg in ("Training", "NSO"),
            home_store=None if str(r.store_id) == store else str(r.store_id))
    return out


def _shifts(df: pd.DataFrame) -> list[tuple[str, date, int, int]]:
    w = df[(df["day_type"] == act.DAY_WORK) & df["start_min"].notna() & df["end_min"].notna()]
    return [(str(r.employee_id), r.date, int(r.start_min), int(r.end_min)) for r in w.itertuples(index=False)]


def forecast_accuracy(swi, tc: dict[tuple[date, int], float]) -> tuple[list[dict], dict]:
    """WAPE = sum |forecast - actual| / sum actual (per day on hours, and for the week); bias = (F - A) / A.
    Actual TC is hourly: the 30-min forecast is summed per hour first."""
    d = swi.demand.groupby(["date", "hour"], as_index=False)["forecast_tc"].sum()
    rows, F, A, E = [], 0.0, 0.0, 0.0
    for day, g in d.groupby("date"):
        f = [float(v) for v in g["forecast_tc"]]
        a = [float(tc.get((day, int(h)), 0.0)) for h in g["hour"]]
        fa, aa = sum(f), sum(a)
        err = sum(abs(x - y) for x, y in zip(f, a, strict=True))
        F, A, E = F + fa, A + aa, E + err
        rows.append({"Ngày": day, "Thứ": WEEKDAYS[day.weekday()], "TC forecast": round(fa, 1), "TC thực tế": round(aa, 1),
                     "Lệch ngày %": round(100 * (fa - aa) / aa, 1) if aa else None,
                     "WAPE theo giờ %": round(100 * err / aa, 1) if aa else None})
    week = {"forecast": round(F, 1), "actual": round(A, 1), "bias_pct": round(100 * (F - A) / A, 1) if A else None,
            "wape_hour_pct": round(100 * E / A, 1) if A else None}
    return rows, week


def run_backtest(store: str, week: date, cfg: Config, availability_week: date | None = None,
                 engine: Engine | None = None, files: FileInputs | None = None) -> StoreWeekBacktest:
    cfg = cfg.with_overrides(allow_past_weeks=True)
    files = files or FileInputs()
    out = StoreWeekBacktest(store, week, availability_week)

    # actual TC
    tc_df = _week_slice(files.tc, store, week) if files.tc is not None else (act.fetch_actual_tc(engine, store, week) if engine else None)
    tc = None if tc_df is None or tc_df.empty else {(r.date, int(r.hour)): float(r.tc) for r in tc_df.itertuples(index=False)}

    # B: engine on the forecast (also gives the week's inputs: employees, busy, calendar, demand)
    res_b = run_store_week(store, week, cfg, SqlSource(availability_week=availability_week), write_outputs=False)
    swi = res_b.swi
    if swi is None:
        out.notes.append("Không tải được input của store-tuần: " + "; ".join(i.message for i in res_b.issues if i.severity == "CRITICAL"))
        return out
    aw = swi.availability_week
    if aw and aw != week:
        out.notes.append(f"Lịch bận dùng lại tuần {aw:%d/%m/%Y} theo thứ (chưa có lịch bận đúng tuần): không chấm vi phạm 'Trùng lịch bận'")
    missing_days = [d for d in swi.calendar.open_dates(week) if tc is not None and not any(k[0] == d for k in tc)]
    if tc is None:
        out.notes.append("CHƯA CÓ TC THỰC TẾ: các lịch được chấm theo forecast, chưa chứng minh được hiệu quả")
    elif missing_days:
        out.notes.append(f"TC thực tế thiếu ngày {', '.join(f'{d:%d/%m}' for d in missing_days)} (tính TC = 0)")
    basis = "TC thực tế" if tc is not None else "Forecast (chưa có TC thực tế)"
    dem = demand_from_tc(swi, tc, cfg)
    same_busy_week = not aw or aw == week

    def card(key: str, shifts, extra=None) -> None:
        r, unknown = build_roster(swi, shifts, extra or {}, cfg)
        sc = score_roster(SCENARIOS[key], swi, r, dem, basis, cfg, unknown, check_busy=same_busy_week)
        if unknown:
            sc.note = f"{unknown} nhân viên không có trong danh sách nhân viên (tính là PT/FT theo độ dài ca)"
        out.cards[key] = sc

    # A / A2: actual rosters
    for key, source in (("A", "SM_PLAN"), ("A2", "ATTENDANCE")):
        df = _week_slice(files.rosters.get(source), store, week) if source in files.rosters else \
            (act.fetch_actual_roster(engine, store, week, source) if engine else None)
        if df is None or df.empty:
            out.notes.append(f"Chưa có {SCENARIOS[key]}")
            continue
        shifts = _shifts(df)
        known = {e.employee_id for e in swi.employees}
        extra = _extra_employees(engine, {s[0] for s in shifts} - known, store)
        card(key, shifts, extra)

    if res_b.roster is not None:
        card("B", [(s.employee_id, s.date, s.start_min, s.end_min) for s in res_b.roster.all_shifts()])
    else:
        out.notes.append("Engine không xếp được lịch (B): " + "; ".join(i.message for i in res_b.issues if i.severity == "CRITICAL")[:300])

    # C: engine on the actual TC
    if tc is not None:
        res_c = run_store_week(store, week, cfg, SqlSource(availability_week=availability_week, tc_override=tc), write_outputs=False)
        if res_c.roster is not None:
            card("C", [(s.employee_id, s.date, s.start_min, s.end_min) for s in res_c.roster.all_shifts()])
        out.forecast_days, out.forecast_week = forecast_accuracy(swi, tc)
    return out
