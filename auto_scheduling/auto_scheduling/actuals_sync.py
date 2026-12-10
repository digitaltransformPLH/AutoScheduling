"""Actual TC per hour + sales per day straight from Databricks [DECISION 07-Dec-2026, Thanh]: no CSV in between, and
a daily run keeps D-1 (yesterday, Vietnam time) loaded.

Source: `udp_sharing_data.wcm_to_plh_fin.plh_bill_detail_vw` (one row per bill line), same rules as before:
* TC = distinct sales bills ('Đơn bán hàng', returns excluded), every channel, hour = first 2 digits of CALTIME;
* sales = net_sale_amount of sales + return bills (VAT included) and net_sale_amount_excl_vat.
Written to sched.actual_tc_hourly / sched.actual_sales_daily with the existing savers (replace per store-day).

Window: from the last loaded day minus `overlap_days` (late bills are picked up again) to D-1; today is never loaded
(partial day). Stores: every active store of sched.vw_engine_store unless a list is given.

Auth: databricks-sdk default chain -> SCHED_DATABRICKS_PROFILE (a ~/.databrickscfg profile) or DATABRICKS_HOST +
DATABRICKS_TOKEN; warehouse SCHED_DATABRICKS_WAREHOUSE_ID or DATABRICKS_WAREHOUSE_ID (else the first warehouse).
"""
from __future__ import annotations

import os
import time
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import pandas as pd
from sqlalchemy import Engine, text

from .backtest.actuals import save_actual_tc
from .backtest.sales import save_sales

SOURCE = "udp_sharing_data.wcm_to_plh_fin.plh_bill_detail_vw"
FILE_LABEL = "databricks:plh_bill_detail_vw"
DEFAULT_START = date(2026, 10, 1)          # first day of the back-test data when a store was never loaded

# drink cups = uom LY except sub_category 'PC - Extra' (same rule as cup_sync); food = category "Bánh (bánh kẹo, BTT, bánh tươi, sữa chua)"
# (cakes, yogurt, pasta, flan ...) + bánh mì que (no category) [DECISION 10-Dec-2026, Thanh]. Sales bills only, like TC.
CUPS_FOOD = """
       SUM(CASE WHEN TRANSACTION_TYPE = 'Đơn bán hàng' AND UPPER(TRIM(uom)) = 'LY'
                 AND COALESCE(LOWER(TRIM(sub_category)), '') <> 'pc - extra' THEN quantity ELSE 0 END) AS cups,
       SUM(CASE WHEN TRANSACTION_TYPE = 'Đơn bán hàng' AND (LOWER(category) LIKE 'bánh (bánh kẹo%'
                 OR (category IS NULL AND LOWER(product_name) LIKE 'bánh mì%')) THEN quantity ELSE 0 END) AS food"""

TC_SQL = f"""
SELECT store_id,
       CAST(calday AS STRING) AS calday,
       CAST(substr(lpad(CAST(CALTIME AS STRING), 6, '0'), 1, 2) AS INT) AS hour,
       COUNT(DISTINCT transaction_id) AS bills,{CUPS_FOOD}
FROM {SOURCE}
WHERE TRANSACTION_TYPE = 'Đơn bán hàng' AND calday BETWEEN :d0 AND :d1 {{stores}}
GROUP BY store_id, calday, CAST(substr(lpad(CAST(CALTIME AS STRING), 6, '0'), 1, 2) AS INT)
""".strip()

SALES_SQL = f"""
SELECT store_id,
       CAST(calday AS STRING) AS calday,
       COUNT(DISTINCT CASE WHEN TRANSACTION_TYPE = 'Đơn bán hàng' THEN transaction_id END) AS bills,
       ROUND(SUM(net_sale_amount))          AS net_sales,
       ROUND(SUM(net_sale_amount_excl_vat)) AS net_sales_excl_vat,{CUPS_FOOD}
FROM {SOURCE}
WHERE calday BETWEEN :d0 AND :d1 {{stores}}
GROUP BY store_id, calday
""".strip()


def vn_today(now: datetime | None = None) -> date:
    return (now or datetime.now(ZoneInfo("Asia/Ho_Chi_Minh"))).date()


def _store_filter(stores: list[str] | None) -> str:
    if not stores:
        return ""
    if not all(s.isdigit() for s in stores):
        raise ValueError("store codes must be digits, e.g. 2189,2030")
    return "AND store_id IN (" + ", ".join(f"'{s}'" for s in stores) + ")"


# ---------------------------------------------------------------- Databricks
def workspace_client():
    from databricks.sdk import WorkspaceClient

    from .settings import get_settings
    profile = get_settings().databricks_profile
    return WorkspaceClient(profile=profile) if profile else WorkspaceClient()


def warehouse_id(client) -> str:
    from .settings import get_settings
    wid = get_settings().databricks_warehouse_id or os.environ.get("DATABRICKS_WAREHOUSE_ID")
    if wid:
        return wid
    whs = list(client.warehouses.list())
    if not whs:
        raise RuntimeError("no Databricks SQL warehouse: set SCHED_DATABRICKS_WAREHOUSE_ID")
    return whs[0].id


def run_sql(client, wh: str, sql: str, params: dict[str, str], timeout_s: int = 600) -> pd.DataFrame:
    """Statement Execution API, inline JSON rows (all chunks) -> DataFrame (strings, cast by the caller)."""
    from databricks.sdk.service.sql import Disposition, Format, StatementParameterListItem, StatementState

    resp = client.statement_execution.execute_statement(
        warehouse_id=wh, statement=sql, wait_timeout="50s", disposition=Disposition.INLINE, format=Format.JSON_ARRAY,
        parameters=[StatementParameterListItem(name=k, value=v) for k, v in params.items()])
    t0 = time.monotonic()
    while resp.status and resp.status.state in (StatementState.PENDING, StatementState.RUNNING):
        if time.monotonic() - t0 > timeout_s:
            client.statement_execution.cancel_execution(resp.statement_id)
            raise TimeoutError(f"Databricks query still running after {timeout_s}s")
        time.sleep(3)
        resp = client.statement_execution.get_statement(resp.statement_id)
    if not resp.status or resp.status.state != StatementState.SUCCEEDED:
        err = resp.status.error.message if resp.status and resp.status.error else resp.status
        raise RuntimeError(f"Databricks query failed: {err}")
    cols = [c.name for c in resp.manifest.schema.columns]
    rows = list(resp.result.data_array or []) if resp.result else []
    for i in range(1, resp.manifest.total_chunk_count or 1):
        chunk = client.statement_execution.get_statement_result_chunk_n(resp.statement_id, i)
        rows.extend(chunk.data_array or [])
    return pd.DataFrame(rows, columns=cols)


# ---------------------------------------------------------------- frames
def _num(raw: pd.DataFrame, col: str) -> pd.Series:
    return pd.to_numeric(raw[col], errors="coerce") if col in raw else pd.Series(float("nan"), index=raw.index)


def to_tc_frame(raw: pd.DataFrame) -> pd.DataFrame:
    """store_id, calday, hour, bills -> store_id, date, hour, tc (save_actual_tc layout)."""
    if raw.empty:
        return pd.DataFrame(columns=["store_id", "date", "hour", "tc", "cups", "food"])
    out = pd.DataFrame({"store_id": raw["store_id"].astype(str).str.strip(), "date": pd.to_datetime(raw["calday"]).dt.date,
                        "hour": raw["hour"].astype(int), "tc": raw["bills"].astype(float),
                        "cups": _num(raw, "cups"), "food": _num(raw, "food")})
    return out.groupby(["store_id", "date", "hour"], as_index=False)[["tc", "cups", "food"]].sum(min_count=1)


def to_sales_frame(raw: pd.DataFrame) -> pd.DataFrame:
    """Databricks columns -> save_sales layout (bills, net_sales, net_sales_excl_vat per store-day)."""
    cols = ["store_id", "date", "bills", "net_sales", "net_sales_excl_vat", "cups", "food"]
    if raw.empty:
        return pd.DataFrame(columns=cols)
    return pd.DataFrame({"store_id": raw["store_id"].astype(str).str.strip(), "date": pd.to_datetime(raw["calday"]).dt.date,
                         "bills": pd.to_numeric(raw["bills"]).fillna(0).astype(int),
                         "net_sales": pd.to_numeric(raw["net_sales"]).fillna(0.0),
                         "net_sales_excl_vat": pd.to_numeric(raw["net_sales_excl_vat"]),
                         "cups": _num(raw, "cups"), "food": _num(raw, "food")})


# ---------------------------------------------------------------- sync
@dataclass
class SyncResult:
    date_from: date
    date_to: date
    stores: int
    tc_rows: int = 0
    sales_rows: int = 0
    missing_last_day: list[str] = field(default_factory=list)   # stores without any bill on date_to (closed or late data)
    dry_run: bool = False


def active_stores(engine: Engine) -> list[str]:
    with engine.connect() as c:
        return sorted(str(r[0]) for r in c.execute(text("SELECT store_id FROM sched.vw_engine_store WHERE is_active = 1")))


def last_loaded(engine: Engine) -> date | None:
    with engine.connect() as c:
        d = c.execute(text("SELECT MIN(d) FROM (SELECT MAX(BusinessDate) AS d FROM sched.actual_tc_hourly UNION ALL "
                           "SELECT MAX(BusinessDate) FROM sched.actual_sales_daily) x")).scalar()
    return d


def sync_window(last: date | None, today: date, overlap_days: int, date_from: date | None, date_to: date | None) -> tuple[date, date]:
    d1 = date_to or (today - timedelta(days=1))
    if d1 >= today:
        d1 = today - timedelta(days=1)                       # never the current (partial) day
    if date_from:
        d0 = date_from
    elif last:
        d0 = min(last, d1) - timedelta(days=overlap_days)
    else:
        d0 = DEFAULT_START
    return min(d0, d1), d1


def sync_actuals(engine: Engine, user: str, stores: list[str] | None = None, date_from: date | None = None,
                 date_to: date | None = None, overlap_days: int = 3, dry_run: bool = False, client=None,
                 today: date | None = None) -> SyncResult:
    today = today or vn_today()
    scope = stores or active_stores(engine)
    d0, d1 = sync_window(last_loaded(engine), today, overlap_days, date_from, date_to)
    client = client or workspace_client()
    wh = warehouse_id(client)
    flt = _store_filter(scope)
    params = {"d0": d0.isoformat(), "d1": d1.isoformat()}
    tc = to_tc_frame(run_sql(client, wh, TC_SQL.format(stores=flt), params))
    sales = to_sales_frame(run_sql(client, wh, SALES_SQL.format(stores=flt), params))
    keep = set(scope)
    tc, sales = tc[tc["store_id"].isin(keep)], sales[sales["store_id"].isin(keep)]
    res = SyncResult(d0, d1, len(scope), len(tc), len(sales), dry_run=dry_run)
    have_last = set(sales.loc[sales["date"] == d1, "store_id"])
    res.missing_last_day = sorted(s for s in scope if s not in have_last)
    if not dry_run:
        save_actual_tc(engine, tc, FILE_LABEL, user)
        save_sales(engine, sales, FILE_LABEL, user)
    return res
