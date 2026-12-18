"""Actual labor cost + revenue per store x calendar month from SAP S/4 on Databricks [DECISION 18-Dec-2026, Thanh]:
the page "Báo cáo" shows COL % of past months on the booked cost (as FIN), not on rate x attendance hours.

Source `udp_plh_pro.udp_staging_silver.saps4plh_acdoca`, ledger 0L, company 1100, profit center 00000<store>:
* labor cost = every GL 641170* ("CP NVBH": salary, OT, KPI, 3P, meals, insurance, welfare, bonus; full COL as FIN);
* revenue = GL 511* (negated). Silver tables hold repeated snapshots -> DISTINCT (rbukrs, gjahr, belnr, docln);
  VND = hsl x 100. Months stay open until closed (accruals / reversals), so a run replaces every store-month it reads.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta

import pandas as pd
from sqlalchemy import Engine, text

from .actuals_sync import run_sql, vn_today, warehouse_id, workspace_client

SOURCE = "udp_plh_pro.udp_staging_silver.saps4plh_acdoca"

SAP_SQL = f"""
WITH d AS (
  SELECT DISTINCT rbukrs, gjahr, belnr, docln, racct, prctr, poper, hsl
  FROM {SOURCE}
  WHERE rldnr = '0L' AND rbukrs = '1100' AND gjahr BETWEEN :y0 AND :y1 {{stores}}
    AND (racct RLIKE '^0*641170' OR racct RLIKE '^0*511')
)
SELECT substr(prctr, -4) AS store_id, CAST(gjahr AS INT) AS year, CAST(poper AS INT) AS month,
       SUM(CASE WHEN racct RLIKE '^0*641170' THEN hsl ELSE 0 END) * 100 AS labor_cost,
       -SUM(CASE WHEN racct RLIKE '^0*511' THEN hsl ELSE 0 END) * 100 AS revenue
FROM d GROUP BY 1, 2, 3
""".strip()


@dataclass
class SapSyncResult:
    year_from: int
    year_to: int
    rows: int
    dry_run: bool = False


def _store_filter(stores: list[str] | None) -> str:
    if not stores:
        return ""
    if not all(s.isdigit() for s in stores):
        raise ValueError("store codes must be digits, e.g. 2189,2030")
    return "AND prctr IN (" + ", ".join(f"'{s.zfill(10)}'" for s in stores) + ")"


def to_frame(raw: pd.DataFrame, today: date) -> pd.DataFrame:
    """store_id, year, month (posting period 1-12; 13-16 = year-end, folded into 12), labor_cost, revenue -> one row per
    store-month up to the current month (later periods are not real months)."""
    cols = ["store_id", "month_start", "labor_cost", "revenue"]
    if raw.empty:
        return pd.DataFrame(columns=cols)
    df = pd.DataFrame({
        "store_id": raw["store_id"].astype(str).str.strip(),
        "year": pd.to_numeric(raw["year"]).astype(int),
        "month": pd.to_numeric(raw["month"]).astype(int).clip(upper=12),
        "labor_cost": pd.to_numeric(raw["labor_cost"], errors="coerce").fillna(0.0),
        "revenue": pd.to_numeric(raw["revenue"], errors="coerce"),
    })
    df["month_start"] = [date(y, m, 1) for y, m in zip(df["year"], df["month"], strict=True)]
    df = df[df["month_start"] <= today.replace(day=1)]
    out = df.groupby(["store_id", "month_start"], as_index=False)[["labor_cost", "revenue"]].sum(min_count=1)
    out["labor_cost"] = out["labor_cost"].round(0)
    out["revenue"] = out["revenue"].round(0)
    return out[cols]


def save(engine: Engine, df: pd.DataFrame, user: str) -> int:
    if df.empty:
        return 0
    now = datetime.now().replace(microsecond=0)
    rows = [{"s": r.store_id, "m": r.month_start, "c": float(r.labor_cost),
             "v": None if pd.isna(r.revenue) else float(r.revenue), "t": now, "u": user} for r in df.itertuples()]
    with engine.begin() as c:
        c.execute(text("DELETE FROM sched.sap_labor_cost_monthly WHERE StoreCode = :s AND MonthStart = :m"), rows)
        c.execute(text("INSERT INTO sched.sap_labor_cost_monthly (StoreCode, MonthStart, LaborCost, Revenue, LoadedAt, LoadedBy) "
                       "VALUES (:s, :m, :c, :v, :t, :u)"), rows)
    return len(rows)


def sync_sap_cost(engine: Engine, user: str, stores: list[str] | None = None, year_from: int | None = None,
                  year_to: int | None = None, dry_run: bool = False, client=None, today: date | None = None) -> SapSyncResult:
    today = today or vn_today()
    y1 = year_to or today.year
    # default: the year of last month too (January re-reads December, which closes late)
    y0 = year_from or min(y1, (today.replace(day=1) - timedelta(days=1)).year)
    client = client or workspace_client()
    raw = run_sql(client, warehouse_id(client), SAP_SQL.format(stores=_store_filter(stores)), {"y0": str(y0), "y1": str(y1)})
    df = to_frame(raw, today)
    n = len(df) if dry_run else save(engine, df, user)
    return SapSyncResult(y0, y1, n, dry_run)
