"""Doanh thu thực tế theo ngày (store x ngày) -> sched.actual_sales_daily (migration 0016).

Source: Databricks `udp_sharing_data.wcm_to_plh_fin.plh_bill_detail_vw` (one row per bill line). Run `QUERY` there
(Databricks SQL / MCP, profile databricks-cong-ty), save the result as CSV, then
`python -m auto_scheduling load-sales --file sales.csv`. Same bill rules as the actual TC: Bills = distinct sales bills
('Đơn bán hàng'); NetSales = net_sale_amount (after discount, VAT included) of sales + return bills (returns are negative).
"""
from __future__ import annotations

from datetime import date
from pathlib import Path

import pandas as pd
from sqlalchemy import Engine, text

from .actuals import _bump, _now_vn, _opt

QUERY = """
SELECT store_id,
       calday,
       COUNT(DISTINCT CASE WHEN TRANSACTION_TYPE = 'Đơn bán hàng' THEN transaction_id END) AS bills,
       ROUND(SUM(net_sale_amount))          AS net_sales,
       ROUND(SUM(net_sale_amount_excl_vat)) AS net_sales_excl_vat
FROM udp_sharing_data.wcm_to_plh_fin.plh_bill_detail_vw
WHERE store_id IN ({stores}) AND calday BETWEEN '{date_from}' AND '{date_to}'
GROUP BY store_id, calday
ORDER BY store_id, calday
""".strip()

COLUMNS = ("store_id", "calday", "bills", "net_sales", "net_sales_excl_vat")


def query(stores: list[str], date_from: date, date_to: date) -> str:
    """Databricks SQL for these stores / dates (store codes are digits only)."""
    if not stores or not all(s.isdigit() for s in stores):
        raise ValueError("store codes must be digits, e.g. 2189,2030")
    return QUERY.format(stores=", ".join(f"'{s}'" for s in stores), date_from=date_from.isoformat(), date_to=date_to.isoformat())


def read_sales(path: Path) -> pd.DataFrame:
    """CSV exported from QUERY -> store_id, date, bills, net_sales, net_sales_excl_vat (one row per store-day)."""
    df = pd.read_csv(path, dtype={"store_id": str})
    df.columns = [c.strip().lower() for c in df.columns]
    missing = [c for c in COLUMNS if c not in df.columns]
    if missing:
        raise ValueError(f"{path.name}: thiếu cột {', '.join(missing)} (cần {', '.join(COLUMNS)})")
    out = pd.DataFrame({
        "store_id": df["store_id"].astype(str).str.strip(),
        "date": pd.to_datetime(df["calday"]).dt.date,
        "bills": pd.to_numeric(df["bills"], errors="coerce").fillna(0).astype(int),
        "net_sales": pd.to_numeric(df["net_sales"], errors="coerce"),
        "net_sales_excl_vat": pd.to_numeric(df["net_sales_excl_vat"], errors="coerce"),
    }).dropna(subset=["net_sales"])
    if out.duplicated(["store_id", "date"]).any():
        raise ValueError(f"{path.name}: trùng store-ngày, cần 1 dòng / store / ngày")
    return out


def save_sales(engine: Engine, df: pd.DataFrame, file_name: str, user: str) -> int:
    """Replace sched.actual_sales_daily for every (store, date) in df."""
    if df.empty:
        return 0
    now = _now_vn()
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM sched.actual_sales_daily WHERE StoreCode = :s AND BusinessDate = :d"),
                     [{"s": r.store_id, "d": r.date} for r in df.itertuples(index=False)])
        conn.execute(text("INSERT INTO sched.actual_sales_daily (StoreCode, BusinessDate, Bills, NetSales, NetSalesExclVat, Cups, Food, FileName, "
                          "LoadedAt, LoadedBy) VALUES (:s, :d, :b, :n, :x, :c, :fo, :f, :at, :u)"),
                     [{"s": r.store_id, "d": r.date, "b": int(r.bills), "n": round(float(r.net_sales)),
                       "x": None if pd.isna(r.net_sales_excl_vat) else round(float(r.net_sales_excl_vat)),
                       "c": _opt(getattr(r, "cups", None)), "fo": _opt(getattr(r, "food", None)),
                       "f": file_name[:260], "at": now, "u": user} for r in df.itertuples(index=False)])
        _bump(conn, user, f"actual_sales {len(df)} rows")
    return len(df)
