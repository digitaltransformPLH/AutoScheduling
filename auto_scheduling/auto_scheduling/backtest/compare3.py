"""Back-test "so sánh 3 cách xếp" of one store-week: Palexy roster (Excel the admin uploads by hand) / engine by target
(band first) / engine by coverage (coverage first), all scored on the ACTUAL cups of that week.

Demand per 30-min slot = max(2, round_half_up(actual cups / CPCH target / 0.5)) (same rule as the CPCH engine, but on actuals).
Result is a JSON payload stored in sched.backtest_compare (migration 0034) and shown by the .NET Backtest tab (Administrator only).
Nothing here writes Schedule* tables or feeds the engine.

    python -m auto_scheduling compare3 --store 2030 --week 2026-12-07 --palexy "Schedule_W50.xlsx" --user thanh
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
from sqlalchemy import text
from sqlalchemy.engine import Engine

from ..config import DEFAULT_CONFIG
from ..edit import StoredDay, rebuild_roster
from ..output.db_writer import DAYTYPE_OFF, DAYTYPE_WORK
from ..pipeline import SqlSource, evaluate_roster, run_store_week

PLANS = (("palexy", "Palexy"), ("target", "Theo target"), ("coverage", "Đủ người"))
PRIORITY = {"target": "band_first", "coverage": "coverage_first"}
WEEKDAYS = ("Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật")
SLOT_H = 0.5
FIRST_HOUR, LAST_HOUR = 6, 22          # hour rows shown (06:00 .. 22:00)
OPEN_FROM_MIN = 420                    # demand exists from 07:00 (grid of the engine); before that only the staff is shown


@dataclass
class Compare3Result:
    store: str
    week: date
    cpch_target: float
    payload: dict
    notes: list[str] = field(default_factory=list)


def _norm_id(v) -> str:
    return str(v).strip().lstrip("0")


def _hhmm(v) -> int:
    if hasattr(v, "hour"):
        return v.hour * 60 + v.minute
    h, m = str(v).split(":")[:2]
    return int(h) * 60 + int(m)


def read_palexy(path: str | Path) -> pd.DataFrame:
    """Palexy file -> columns eid, name, date, code. Columns by position: Mã CH, Mã NV, Tên, Template, Ngày bắt đầu, Ngày kết thúc, Mã ca."""
    raw = pd.read_excel(path, dtype=str)
    if raw.shape[1] < 7:
        raise ValueError("File Palexy cần ít nhất 7 cột: Mã CH, Mã nhân viên, Tên, Template, Ngày bắt đầu, Ngày kết thúc, Mã ca")
    df = raw.iloc[:, :7].copy()
    df.columns = ["store", "eid", "name", "tpl", "d0", "d1", "code"]
    df = df.dropna(subset=["eid", "d0", "code"])
    df["date"] = pd.to_datetime(df["d0"].str.strip(), format="%d.%m.%Y", errors="coerce").dt.date
    if df["date"].isna().any():
        raise ValueError("Cột 'Ngày bắt đầu' phải có dạng dd.MM.yyyy")
    df["code"] = df["code"].str.strip()
    df["name"] = df["name"].fillna("").str.replace("·", "", regex=False).str.replace(r"\s+", " ", regex=True).str.strip()
    return df[["eid", "name", "date", "code"]]


def _shift_times(engine: Engine) -> dict[str, tuple[int, int]]:
    df = pd.read_sql(text("SELECT shift_code, [start], [end] FROM sched.vw_engine_shift_code"), engine)
    return {str(r.shift_code): (_hhmm(r.start), _hhmm(r.end)) for r in df.itertuples()}


def _actual_cups(engine: Engine, store: str, week: date) -> pd.DataFrame:
    q = text("""SELECT BusinessDate AS d, SlotStartMin AS slot, SUM(Cups) AS cups, SUM(Bills) AS bills FROM sched.actual_cups_30min
                WHERE StoreCode = :s AND BusinessDate BETWEEN :a AND :b GROUP BY BusinessDate, SlotStartMin""")
    df = pd.read_sql(q, engine, params={"s": store, "a": week, "b": week + timedelta(days=6)})
    df["d"] = pd.to_datetime(df["d"]).dt.date
    return df


def _staff_slots(schedule: pd.DataFrame, extra: list[tuple[date, int, int, str]]) -> tuple[dict, dict]:
    """Schedule frame (+ shifts of people unknown to the engine) -> {(date, slot_start_min): people}, {date: distinct people}."""
    rows: list[tuple[date, int, int, str]] = []
    sch = schedule[~schedule["is_paid_leave"].astype(bool)]
    for r in sch.itertuples():
        s, e = _hhmm(r.start), _hhmm(r.end)
        rows.append((pd.Timestamp(r.date).date(), s, e if e > s else e + 1440, str(r.employee_id)))
    rows += extra
    slots: dict[tuple[date, int], int] = {}
    people: dict[date, set[str]] = {}
    for d, s, e, who in rows:
        people.setdefault(d, set()).add(who)
        for sl in range(s // 30 * 30, e, 30):
            slots[(d, sl)] = slots.get((d, sl), 0) + 1
    return slots, {d: len(v) for d, v in people.items()}


def _need(cups: float, target: float) -> int:
    return int(max(2, np.floor(cups / target / SLOT_H + 0.5)))


def compare3(store: str, week: date, palexy_file: str | Path, engine: Engine) -> Compare3Result:
    """Run both engine variants in memory, rebuild the Palexy roster and score the three on the actual cups of the week."""
    store = str(store)
    cfg = DEFAULT_CONFIG.with_overrides(allow_past_weeks=True, demand_method="cpch")
    src = SqlSource(availability_week=week)
    results = {}
    for code in ("target", "coverage"):
        res = run_store_week(store, week, cfg.with_overrides(cpch_priority=PRIORITY[code]), src, write_outputs=False)
        if res.kpi is None or res.blocked:
            crit = "; ".join(i.message for i in res.issues if i.severity == "CRITICAL")[:400]
            raise ValueError(f"Không xếp được lịch engine ({code}): {crit or 'thiếu dữ liệu đầu vào'}")
        results[code] = res
    target = float(results["coverage"].swi.store.cpch_target or 0)
    if target <= 0:
        raise ValueError(f"Store {store}: chưa có target CPCH (ISB), không chấm được")

    # Palexy -> StoredDay (known employees) + extra shifts (people the engine does not know: they still count as staff)
    times = _shift_times(engine)
    pal = read_palexy(palexy_file)
    pal = pal[(pal["date"] >= week) & (pal["date"] <= week + timedelta(days=6))]
    if pal.empty:
        raise ValueError(f"File Palexy không có ngày nào trong tuần {week:%d/%m/%Y}")
    ids = {_norm_id(e.employee_id): e.employee_id for e in results["coverage"].swi.employees}
    stored: dict[tuple[str, date], StoredDay] = {}
    extra: list[tuple[date, int, int, str]] = []
    unknown: dict[str, str] = {}
    unknown_code: set[str] = set()
    for r in pal.itertuples():
        eid = ids.get(_norm_id(r.eid))
        if r.code.upper() != "OFF" and r.code not in times:
            unknown_code.add(r.code)
            continue
        if eid is None:
            unknown[r.eid] = r.name
            if r.code.upper() != "OFF":
                s, e = times[r.code]
                extra.append((r.date, s, e if e > s else e + 1440, f"palexy:{r.eid}"))
            continue
        if r.code.upper() == "OFF":
            stored[(eid, r.date)] = StoredDay(DAYTYPE_OFF, None, None, None, None, None, False, None, None, r.name)
        else:
            s, e = times[r.code]
            stored[(eid, r.date)] = StoredDay(DAYTYPE_WORK, s, e, None, None, None, False, None, None, r.name)
    notes: list[str] = []
    if unknown_code:
        notes.append("Mã ca Palexy không có trong dim_shift_code, bỏ qua: " + ", ".join(sorted(unknown_code)))
    base = run_store_week(store, week, cfg.with_overrides(cpch_priority="coverage_first"), src, write_outputs=False)
    roster, _ = rebuild_roster(base, stored, cfg)
    results["palexy"] = evaluate_roster(base, roster, cfg)

    actual = _actual_cups(engine, store, week)
    if actual.empty:
        raise ValueError(f"Chưa có số ly thực tế của store {store} tuần {week:%d/%m/%Y} (sched.actual_cups_30min)")
    have = sorted(actual["d"].unique())
    if len(have) < 7:
        raise ValueError(f"Số ly thực tế mới có {len(have)}/7 ngày của tuần {week:%d/%m/%Y} (đến {have[-1]:%d/%m}): chờ đủ tuần rồi chạy lại")
    grids = {}
    for code, _ in PLANS:
        grids[code] = _staff_slots(results[code].schedule, extra if code == "palexy" else [])

    days = []
    for i in range(7):
        d = week + timedelta(days=i)
        sub = actual[actual["d"] == d]
        cups_by_slot = dict(zip(sub["slot"], sub["cups"], strict=True))
        bills_by_slot = dict(zip(sub["slot"], sub["bills"], strict=True))
        tot = {c: dict(wh=0.0, gap=0.0, over=0.0, need=0.0) for c, _ in PLANS}
        hours = []
        day_tc = int(sum(bills_by_slot.values()))
        day_cup = float(sum(cups_by_slot.values()))
        for h in range(FIRST_HOUR, LAST_HOUR + 1):
            sl = (h * 60, h * 60 + 30)
            tc = int(sum(bills_by_slot.get(s, 0) for s in sl))
            cup = float(sum(cups_by_slot.get(s, 0.0) for s in sl))
            demand = h * 60 >= OPEN_FROM_MIN and h < LAST_HOUR
            needs = [_need(float(cups_by_slot.get(s, 0.0)), target) for s in sl] if demand else None
            row = {"h": h, "tc": tc, "cup": round(cup), "p": {}}
            for code, _ in PLANS:
                slots = grids[code][0]
                xs = [slots.get((d, s), 0) for s in sl]
                wh = sum(xs) * SLOT_H
                row["p"][code] = [max(xs), max(needs) if needs else None, wh,
                                  round(cup / wh, 2) if wh > 0 and cup > 0 else None, round(tc / wh, 2) if wh > 0 and tc > 0 else None]
                tot[code]["wh"] += wh
                if needs:
                    for x, n in zip(xs, needs, strict=True):
                        tot[code]["gap"] += max(0, n - x) * SLOT_H
                        tot[code]["over"] += max(0, x - n) * SLOT_H
                        tot[code]["need"] += n * SLOT_H
            hours.append(row)
        half = []                      # the same rows per 30-minute slot (the tab's "30 phút" view)
        for m in range(FIRST_HOUR * 60, LAST_HOUR * 60 + 30, 30):
            tc, cup = int(bills_by_slot.get(m, 0)), float(cups_by_slot.get(m, 0.0))
            n = _need(cup, target) if OPEN_FROM_MIN <= m < LAST_HOUR * 60 else None
            row = {"m": m, "tc": tc, "cup": round(cup), "p": {}}
            for code, _ in PLANS:
                x = grids[code][0].get((d, m), 0)
                wh = x * SLOT_H
                row["p"][code] = [x, n, wh, round(cup / wh, 2) if wh > 0 and cup > 0 else None, round(tc / wh, 2) if wh > 0 and tc > 0 else None]
            half.append(row)
        out_tot = {}
        for code, _ in PLANS:
            t = tot[code]
            out_tot[code] = dict(wh=t["wh"], cpch=round(day_cup / t["wh"], 2) if t["wh"] else None,
                                 tcph=round(day_tc / t["wh"], 2) if t["wh"] else None, gap=t["gap"], over=t["over"],
                                 cover=round(100 * (1 - t["gap"] / t["need"]), 1) if t["need"] else None,
                                 people=grids[code][1].get(d, 0), need=t["need"])
        days.append({"name": f"{WEEKDAYS[i]}, {d:%d/%m}", "tc": day_tc, "cup": round(day_cup), "hours": hours, "slots": half, "tot": out_tot})

    week_sum = {}
    tc_all, cup_all = sum(x["tc"] for x in days), sum(x["cup"] for x in days)
    for code, _ in PLANS:
        wh = sum(x["tot"][code]["wh"] for x in days)
        gap = sum(x["tot"][code]["gap"] for x in days)
        need = sum(x["tot"][code]["need"] for x in days)
        week_sum[code] = dict(wh=wh, gap=gap, over=sum(x["tot"][code]["over"] for x in days),
                              cpch=round(cup_all / wh, 2) if wh else None, tcph=round(tc_all / wh, 2) if wh else None,
                              cover=round(100 * (1 - gap / need), 1) if need else None)
    payload = {"store": store, "week": week.isoformat(), "target": target, "plans": [{"code": c, "name": n} for c, n in PLANS],
               "week_sum": week_sum, "days": days, "notes": notes}
    return Compare3Result(store, week, target, payload, notes)


def save_compare3(engine: Engine, res: Compare3Result, user: str | None, source_file: str | None) -> None:
    """One row per store-week (a new run replaces the old one)."""
    with engine.begin() as c:
        c.execute(text("DELETE FROM sched.backtest_compare WHERE StoreCode = :s AND WeekStart = :w"), {"s": res.store, "w": res.week})
        c.execute(text("""INSERT INTO sched.backtest_compare (StoreCode, WeekStart, CpchTarget, SourceFile, Payload, CreatedAt, CreatedBy)
                          VALUES (:s, :w, :t, :f, :p, :now, :u)"""),
                  {"s": res.store, "w": res.week, "t": res.cpch_target, "f": (source_file or "")[:260] or None,
                   "p": json.dumps(res.payload, ensure_ascii=False, default=float), "now": datetime.now().replace(microsecond=0), "u": user})
