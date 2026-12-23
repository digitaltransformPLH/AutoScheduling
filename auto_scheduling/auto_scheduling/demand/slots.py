"""Required headcount per 30-min slot (SPEC 5.2, spec 001 R-07) + daily budget, feasibility, peak windows.

One slot grid for every demand method [DECISION 09-Dec-2026]: slot key = start minute, SLOT_H = 0.5 h.
TCPH: labor_hours = tc_q / tcph_target (person-hours the slot needs); labor_people = labor_hours / SLOT_H;
required_staff = max(min_staff, round_half_up(labor_people)). MOD is inside required_staff.
CPCH: labor_hours = cups / CPCH target, same people rule. A frame without cups or cup-per-TC columns
still raises DemandMethodNotReady: the run gate stays on TCPH until the pipeline loads the cup table.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import pandas as pd

from ..config import SLOT_H, SLOT_MINUTES, Config
from ..issues import IssueLog
from ..models import StoreParams
from ..timeutil import WEEKDAYS


def round_half_up(x: float) -> int:
    """Demo rounding: floor if frac < 0.5 else ceil (2.5 -> 3). Never use round() (banker's).
    A tiny epsilon absorbs float noise (0.75 / 0.5 = 1.4999999 must give 2)."""
    f = math.floor(x + 1e-9)
    return f if x - f < 0.5 - 1e-9 else f + 1


class DemandMethodNotReady(RuntimeError):
    """The requested demand method is not implemented in this engine build."""


def build_slot_demand(fc_slots: pd.DataFrame, store: StoreParams, cfg: Config, cpch_target: float | None = None) -> pd.DataFrame:
    """Add labor_hours / labor_people / required_staff / required_manager / is_peak_candidate (AC-09).

    labor_hours = person-hours needed in the 30-min slot; labor_people = labor_hours / SLOT_H.
    MOD is INSIDE required_staff (3 = 1 MOD + 2 staff).
    CPCH uses a `cups` column, or builds it from tc_dine_in, tc_delivery, cpt_instore, cpt_delivery
    (optional uplift_* , tc_p50 and forecast_tc for the quantile scale).
    """
    df = fc_slots.copy()
    if cfg.demand_method == "cpch":
        df = _with_cpch_cups(df)
        if cpch_target is None or cpch_target <= 0:
            raise DemandMethodNotReady("CPCH chưa sẵn sàng (thiếu CPCH target của store)")
        df["labor_hours"] = df["cups"].astype(float) / cpch_target
    elif cfg.demand_method == "tcph":
        df["labor_hours"] = df["forecast_tc"].astype(float) / store.tcph_target
    else:
        raise DemandMethodNotReady(f"CPCH chưa sẵn sàng (cách tính {cfg.demand_method!r} chưa có trong bản engine này)")
    if getattr(cfg, "demand_window_min", 30) == 60:
        # hourly coverage (experiment): the hour's person-hours / 1h = people for BOTH slots of that hour
        hour_hours = df.groupby(["date", df["slot"] // 60])["labor_hours"].transform("sum")
        df["labor_people"] = hour_hours / 1.0
    else:
        df["labor_people"] = df["labor_hours"] / SLOT_H
    df["required_staff"] = df["labor_people"].map(round_half_up).clip(lower=store.min_staff_per_slot).astype(int)
    df["required_manager"] = cfg.required_manager_per_slot
    df["is_peak_candidate"] = df["labor_people"] > store.min_staff_per_slot
    return df


def _with_cpch_cups(df: pd.DataFrame) -> pd.DataFrame:
    """Ensure a cups column. Channel TC is scaled to the slot quantile when tc_p50 and forecast_tc are present."""
    from .cpch import scale_channels, slot_cups

    if "cups" in df.columns:
        return df
    needed = {"tc_dine_in", "tc_delivery", "cpt_instore", "cpt_delivery"}
    if not needed <= set(df.columns):
        raise DemandMethodNotReady("CPCH chưa sẵn sàng (chưa có số ly hoặc cup per TC của slot)")
    have_q = "tc_p50" in df.columns and "forecast_tc" in df.columns
    day_in = day_del = {}
    if have_q and "date" in df.columns:
        day_in = df.groupby("date")["tc_dine_in"].sum().to_dict()
        day_del = df.groupby("date")["tc_delivery"].sum().to_dict()
    cups = []
    for row in df.itertuples(index=False):
        tc_in, tc_del = float(row.tc_dine_in), float(row.tc_delivery)
        if have_q:
            tc_in, tc_del, _note = scale_channels(
                tc_in, tc_del, float(row.tc_p50 or 0), float(row.forecast_tc or 0),
                day_in.get(row.date, 0.0) if "date" in df.columns else 0.0,
                day_del.get(row.date, 0.0) if "date" in df.columns else 0.0)
        up_in = float(getattr(row, "uplift_instore", 1.0) or 1.0)
        up_del = float(getattr(row, "uplift_delivery", 1.0) or 1.0)
        cups.append(slot_cups(tc_in, tc_del, float(row.cpt_instore), float(row.cpt_delivery), up_in, up_del))
    df["cups"] = cups
    return df


def daily_demand(demand: pd.DataFrame, store: StoreParams, issues: IssueLog) -> pd.DataFrame:
    """Per date: ADTC, labor budget, TCPH band in hours, max achievable TCPH (2-person floor).

    Band: TCPH in [floor, ceiling] = target x [1 - pct, 1 + pct]  <=>  hours in [TC/ceiling, TC/floor].
    required_staff per slot still uses the target itself.
    max_achievable_tcph = TC_day / (min_staff * n_slots * SLOT_H): if target > it -> TCPH_TARGET_INFEASIBLE.
    """
    named = dict(
        adtc=("forecast_tc", "sum"),
        n_slots=("slot", "size"),
        labor_hours_raw=("labor_hours", "sum"),
        required_staff_hours=("required_staff", "sum"),
        peak_required=("required_staff", "max"),
        day_type=("day_type", "first"),
    )
    if "cups" in demand.columns:
        named["cups"] = ("cups", "sum")
    g = demand.groupby("date").agg(**named).reset_index()
    cpch = store.uses_cpch and "cups" in g.columns
    g["volume"] = g["cups"] if cpch else g["adtc"]
    g["required_staff_hours"] = g["required_staff_hours"] * SLOT_H
    g["band_min_hours"] = g["volume"] / store.prod_ceiling
    g["band_max_hours"] = g["volume"] / store.prod_floor
    if store.tcph_target > 0:
        g["tcph_band_min_hours"] = g["adtc"] / store.tcph_ceiling
        g["tcph_band_max_hours"] = g["adtc"] / store.tcph_floor
    g["floor_hours"] = store.min_staff_per_slot * g["n_slots"] * SLOT_H
    g["max_achievable_tcph"] = g["adtc"] / g["floor_hours"]
    achievable = g["volume"] / g["floor_hours"]
    g["target_feasible"] = store.report_floor <= achievable + 1e-9
    code = "CPCH_TARGET_INFEASIBLE" if cpch else "TCPH_TARGET_INFEASIBLE"
    unit = "cups" if cpch else "TC"
    for r in g[~g["target_feasible"]].itertuples():
        issues.warning(
            code,
            f"{r.date} ({WEEKDAYS[r.date.weekday()]}): band floor {store.report_floor:.2f} > max achievable {r.volume / r.floor_hours:.2f} "
            f"({unit} {r.volume:.0f} / floor {store.min_staff_per_slot} people x {r.floor_hours:g}h); band cannot be met even with a perfect roster",
            date=r.date,
        )
    return g


@dataclass(frozen=True)
class PeakWindow:
    date: object
    start_min: int           # start of the first slot in the window
    end_min: int             # exclusive (end of the last slot)
    source_slots: tuple[int, ...]
    max_rounded_gap: int     # max(required_staff - min_staff) over source slots

    @property
    def hours(self) -> float:
        return (self.end_min - self.start_min) / 60


def peak_windows(day: pd.DataFrame, cfg: Config, min_staff: int | None = None) -> list[PeakWindow]:
    """Demo PeakWindowEngine (scoring only) on 30-min slots (AC-25): adjacent slots with labor_people > min_staff form
    a cluster; merge clusters if the gap is <= 60 min and the merged window is <= pt_max_hours; extend each window to
    >= pt_min_hours (earlier first, then later)."""
    min_staff = cfg.min_staff_per_slot if min_staff is None else min_staff
    day = day.sort_values("slot").reset_index(drop=True)
    if day.empty:
        return []
    people = day["labor_people"] if "labor_people" in day.columns else day["labor_hours"] / SLOT_H
    slots = [int(s) for s in day["slot"]]
    peaks = day.index[people > min_staff].tolist()
    clusters: list[list[int]] = []
    for i in peaks:
        if clusters and i == clusters[-1][-1] + 1:
            clusters[-1].append(i)
        else:
            clusters.append([i])
    max_len = cfg.pt_max_hours * 60
    merged: list[list[int]] = []
    for c in clusters:
        if merged:
            gap = slots[c[0]] - (slots[merged[-1][-1]] + SLOT_MINUTES)
            length = slots[c[-1]] + SLOT_MINUTES - slots[merged[-1][0]]
            if gap <= 60 and length <= max_len:
                merged[-1] = merged[-1] + c
                continue
        merged.append(list(c))
    out = []
    last = len(day) - 1
    min_len = cfg.pt_min_hours * 60
    for c in merged:
        s, e = c[0], c[-1]
        while slots[e] + SLOT_MINUTES - slots[s] < min_len:
            if s > 0:
                s -= 1
            elif e < last:
                e += 1
            else:
                break
        out.append(PeakWindow(
            date=day["date"].iloc[0], start_min=slots[s], end_min=slots[e] + SLOT_MINUTES,
            source_slots=tuple(slots[i] for i in c),
            max_rounded_gap=int(max(day.loc[i, "required_staff"] - min_staff for i in c)),
        ))
    return out


def week_peak_windows(demand: pd.DataFrame, cfg: Config, min_staff: int | None = None) -> list[PeakWindow]:
    return [w for _, day in demand.groupby("date") for w in peak_windows(day, cfg, min_staff)]


def split_hourly(frame: pd.DataFrame, tc: dict, value_col: str, date_col: str = "date", hour_col: str = "hour") -> list[float]:
    """Hourly values {(date, hour): TC} (sched.actual_tc_hourly) spread over the 30-min rows of `frame` in proportion to
    the rows' own `value_col` inside the hour (the forecast shape); equal halves when the hour's forecast is 0.
    -> one value per row of `frame`. Used by the back-test (scenario C and scoring on actual TC)."""
    key = [frame[date_col], frame[hour_col]]
    tot = frame.groupby(key)[value_col].transform("sum").astype(float)
    n = frame.groupby(key)[value_col].transform("size").astype(float)
    share = (frame[value_col].astype(float) / tot).where(tot > 0, 1.0 / n)
    return [float(tc.get((d, int(h)), 0.0)) * float(s) for d, h, s in zip(frame[date_col], frame[hour_col], share, strict=True)]
