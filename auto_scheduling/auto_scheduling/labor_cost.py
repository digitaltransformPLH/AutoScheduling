"""Estimated labor cost of a roster [DECISION 30-Nov-2026, Thanh] - display / tracking only, the optimizer ignores it.

Rates are monthly averages from SAP (ACDOCA, GL 641170*, see `labor-rates` in cli.py):
- FT / manager: fixed monthly cost spread over working days -> cost per day worked here (or paid leave), split between
  positions by `sched.labor_cost_position_weight` (total unchanged; all 1 = store average).
- PT (outsourced, Adecco): hours x hourly rate.
Estimated revenue = forecast TC x average ticket; cost % = cost / revenue.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

import pandas as pd

WORK_DAYS_PER_MONTH = 26
WEEKS_PER_MONTH = 52 / 12


@dataclass(frozen=True)
class LaborRate:
    store_id: str
    effective_from: date
    ft_daily_cost: float
    pt_hourly_rate: float
    avg_ticket: float | None = None


@dataclass
class LaborCost:
    days: dict[date, dict] = field(default_factory=dict)    # date -> ft, pt, total, revenue, pct
    week: dict = field(default_factory=dict)


def _pct(cost: float, revenue: float | None) -> float | None:
    return round(100.0 * cost / revenue, 1) if revenue else None


def estimate_labor_cost(r, rate: LaborRate, weights: dict[str, float] | None, tc_by_date: dict[date, float]) -> LaborCost:
    """Cost per date of roster `r` (optimizer.roster.Roster). Borrowed employees cost the receiving store (this roster)."""
    weights = weights or {}
    own_fixed = [e for e in r.emps.values() if e.is_fixed and not e.is_borrowed]
    mean_w = (sum(weights.get(e.position_display, 1.0) for e in own_fixed) / len(own_fixed)) if own_fixed else 1.0
    out = LaborCost()
    for d in r.dates:
        ft = pt = 0.0
        if d in r.open_dates:
            for eid, emp in r.emps.items():
                sh = r.shift_of(eid, d)
                on_leave = d in r.al.get(eid, ())
                if emp.is_fixed:
                    if sh is not None or on_leave:
                        ft += rate.ft_daily_cost * weights.get(emp.position_display, 1.0) / mean_w
                elif sh is not None:
                    pt += sh.hours * rate.pt_hourly_rate
                elif on_leave:
                    pt += r.cfg.al_paid_hours * rate.pt_hourly_rate
        revenue = tc_by_date.get(d, 0.0) * rate.avg_ticket if rate.avg_ticket else None
        out.days[d] = {"ft": round(ft), "pt": round(pt), "total": round(ft + pt), "revenue": None if revenue is None else round(revenue),
                       "pct": _pct(ft + pt, revenue)}
    tot = {k: sum(v[k] for v in out.days.values()) for k in ("ft", "pt", "total")}
    rev = None if not rate.avg_ticket else sum(v["revenue"] or 0 for v in out.days.values())
    out.week = {**tot, "revenue": rev, "pct": _pct(tot["total"], rev)}
    return out


# ----------------------------------------------------------------------------- rates from SAP monthly totals
SAP_COLUMNS = {                                    # canonical -> header prefixes (lower case) of the SAP export
    "store_id": ("mã ch", "store"),
    "month": ("tháng", "thang", "month"),
    "revenue": ("doanh thu", "doanh_thu", "revenue"),
    "pt_cost": ("thời vụ", "thoi_vu", "pt_cost"),
    "total_cost": ("tổng cp", "tong_cp", "total_cost"),
}


def read_sap_monthly(path) -> pd.DataFrame:
    """SAP monthly labor cost per store (sheet 'Theo tháng' of the export, or any sheet with these headers)
    -> store_id, month (int), revenue, pt_cost, total_cost (VND)."""
    xl = pd.ExcelFile(path)
    sheet = "Theo tháng" if "Theo tháng" in xl.sheet_names else xl.sheet_names[0]
    df = pd.read_excel(path, sheet_name=sheet)
    cols = {}
    for key, prefixes in SAP_COLUMNS.items():
        hit = next((c for c in df.columns if str(c).strip().lower().startswith(prefixes)), None)
        if hit is None:
            raise ValueError(f"{path}: no column for {key} (expected a header starting with {', '.join(prefixes)})")
        cols[hit] = key
    out = df[list(cols)].rename(columns=cols)
    out["store_id"] = out["store_id"].astype(str).str.strip().str.replace(r"\.0$", "", regex=True)
    out["month"] = out["month"].astype(int)
    for c in ("revenue", "pt_cost", "total_cost"):
        out[c] = pd.to_numeric(out[c], errors="coerce").fillna(0.0)
    return out


def compute_rates(sap: pd.DataFrame, headcount: dict[str, tuple[int, int]], pt_hours_per_week: float,
                  pt_rate_override: dict[str, float] | None = None, ft_scope: str = "chain") -> pd.DataFrame:
    """Average monthly cost per store -> FtDailyCost (in-house cost / FT+manager headcount / 26) and PtHourlyRate.

    ft_scope "chain" (default): one FT rate = sum of in-house cost / sum of FT+manager headcount, because the employee
    list of a store rarely matches its payroll; "store": per store. Without actual PT hours the PT rate is chain-wide:
    sum of PT cost / sum(PT headcount x pt_hours_per_week x 52/12), unless overridden per store.
    headcount: store -> (FT + manager, PT) active own employees."""
    g = sap.groupby("store_id").agg(months=("month", "nunique"), revenue=("revenue", "sum"), pt_cost=("pt_cost", "sum"),
                                    total_cost=("total_cost", "sum")).reset_index()
    g["pt_monthly"] = g["pt_cost"] / g["months"]
    g["ft_monthly"] = (g["total_cost"] - g["pt_cost"]) / g["months"]
    g["ft_n"] = [headcount.get(s, (0, 0))[0] for s in g["store_id"]]
    g["pt_n"] = [headcount.get(s, (0, 0))[1] for s in g["store_id"]]
    pt_hours = (g["pt_n"] * pt_hours_per_week * WEEKS_PER_MONTH).sum()
    chain_rate = g["pt_monthly"].sum() / pt_hours if pt_hours else 0.0
    g["ft_daily_store"] = [m / n / WORK_DAYS_PER_MONTH if n else 0.0 for m, n in zip(g["ft_monthly"], g["ft_n"], strict=True)]
    ft_n = g["ft_n"].sum()
    chain_ft = g["ft_monthly"].sum() / ft_n / WORK_DAYS_PER_MONTH if ft_n else 0.0
    g["ft_daily"] = g["ft_daily_store"] if ft_scope == "store" else chain_ft
    over = pt_rate_override or {}
    g["pt_rate"] = [over.get(s, chain_rate) for s in g["store_id"]]
    g["pt_rate_source"] = ["nhập tay" if s in over else "bình quân chuỗi" for s in g["store_id"]]
    g.attrs["chain_pt_rate"] = chain_rate
    g.attrs["chain_ft_daily"] = chain_ft
    return g
