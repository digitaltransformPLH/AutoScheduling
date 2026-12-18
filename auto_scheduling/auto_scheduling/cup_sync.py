"""Cup per TC inputs for CPCH demand [DECISION 09-Dec-2026, Thanh] (spec 001-cpch-demand, P1).

* Drink cups (R-08): bill lines with uom 'LY' except sub_category 'PC - Extra' (NULL sub_category counts),
  cups = SUM(quantity), sales bills only ('Đơn bán hàng'). Every sales bill of the channel is in the denominator.
* Channel L3 (R-11): LOWER(TRIM(sale_type)) -> sched.cup_sale_type_channel; Zalo / PL Rewards split per bill by AHM lines.
  Unknown sale types are not classified but reported (`UnmappedSaleTypes`, CLI exit 4).
* Normal-day ratio (R-08, R-09): store x channel x weekday x hour, Σcups / Σbills over the 8 most recent same-weekday
  days <= D-1, skipping special days (sched.special_day) and going back one more week per skipped day.
  Cell < 30 bills -> L1 (Mon–Fri / Sat–Sun x hour) -> L2 (whole week x hour) -> L3 (whole day, store x channel);
  same store only. L3 with 1–29 bills -> LOW_BILLS, 0 bills -> CUP_PER_TC_MISSING (no row; Q-05 interim).
* Special-day uplift (R-10): (Σcups/Σbills on event days) / (Σcups/Σbills on 4 previous same-weekday normal days
  of each event day), whole days, per store and for the chain ('*'). MEGA = 4 most recent double days before today;
  SOCIAL = same event_key in earlier years (Delivery from 2025 only).
* Special days (R-26): sched.special_day, rows FORECAST added from forecast day_type <> 'NORMAL' on every sync.

Writes sched.actual_cups_30min, sched.cup_per_tc, sched.cup_uplift, sched.special_day, log sched.cup_per_tc_run,
bump sched.meta_build. Databricks access = actuals_sync (read-only Statement Execution).
"""
from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, timedelta

import pandas as pd
from sqlalchemy import Engine, text

from .actuals_sync import SOURCE, _store_filter, active_stores, run_sql, vn_today, warehouse_id, workspace_client

SALES_BILL = "Đơn bán hàng"
CHANNELS = ("INSTORE", "DELIVERY")

MIN_BILLS = 30                    # R-09: cell with fewer bills falls back one level
WINDOW_DAYS = 8                   # R-08: same-weekday days in the normal-day window
BASELINE_DAYS = 4                 # R-10: normal same-weekday days before each event day
MEGA_EVENTS = 4                   # R-10: most recent double days used for the MEGA uplift
UPLIFT_MIN_STORE_BILLS = 100      # R-10: store uplift when the store has >= 100 channel bills on the event days
BIG_ORDER_MULT = 3.0              # [DECISION 15-Dec-2026, Thanh] a 30-min slot may not exceed MULT x the channel median cups/bill ...
BIG_ORDER_MIN_CAP = 6.0           # ... and never less than this many cups per bill (small slots with a group order stay as they are)
SOCIAL_DELIVERY_FROM = date(2025, 1, 1)   # R-10: no Zalo delivery before 05/2025
CHAIN = "*"
KEEP_SNAPSHOTS = 26               # cup_per_tc snapshots kept per store (plan)
WEEKDAY_GROUP = {1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 2, 7: 2}   # Mon–Fri / Sat–Sun

# LOWER(TRIM(sale_type)) -> channel; same rows as the seed of sched.cup_sale_type_channel (migration 0023).
# AHM_SPLIT becomes INSTORE or DELIVERY per bill (is_ahm). NULL / blank sale_type is EXCLUDED (R-11).
SALE_TYPE_CHANNEL: dict[str, str] = {
    "to have in": "INSTORE",
    "zalo mini app": "AHM_SPLIT",
    "pl rewards": "AHM_SPLIT",
    "delivery - grab": "DELIVERY",
    "delivery - now": "DELIVERY",
    "befood": "DELIVERY",
    "xanh ngon": "DELIVERY",
    "delivery - gojek": "DELIVERY",
    "delivery - baemin": "DELIVERY",
    "call center": "DELIVERY",
    "website": "DELIVERY",
    "delivery - phuc long": "DELIVERY",
    "đào tạo": "EXCLUDED",
    "qa": "EXCLUDED",
    "r&d": "EXCLUDED",
}

# One row per bill line -> one row per bill (slot from the bill's first CALTIME, so a bill is never split) -> grain.
# sub_category NULL still counts (COALESCE): SQL `<>` would drop those lines.
_LINES = f"""
WITH lines AS (
    SELECT store_id,
           CAST(calday AS STRING) AS calday,
           lpad(CAST(CALTIME AS STRING), 6, '0') AS caltime,
           transaction_id,
           LOWER(TRIM(sale_type)) AS sale_type,
           CASE WHEN LOWER(product_name) LIKE '%ahm%'
                  OR LOWER(product_name) LIKE '%ahamove%'
                  OR LOWER(category) LIKE '%vận chuyển%'
                  OR LOWER(category) LIKE '%van chuyen%'
                THEN 1 ELSE 0 END AS line_ahm,
           CASE WHEN UPPER(TRIM(uom)) = 'LY'
                 AND COALESCE(LOWER(TRIM(sub_category)), '') <> 'pc - extra'
                THEN quantity ELSE 0 END AS drink_qty
    FROM {SOURCE}
    WHERE TRANSACTION_TYPE = 'Đơn bán hàng' AND {{days}} {{stores}}
),
bills AS (
    SELECT store_id, calday, transaction_id,
           MIN(caltime) AS caltime,
           MAX(sale_type) AS sale_type,
           MAX(line_ahm) AS is_ahm,
           SUM(drink_qty) AS cups
    FROM lines
    GROUP BY store_id, calday, transaction_id
)"""

# store x day x 30-min slot x sale_type x is_ahm (channel mapping in Python)
CUP_SQL = (_LINES + """
SELECT store_id, calday,
       CAST(substr(caltime, 1, 2) AS INT) * 60 + CASE WHEN CAST(substr(caltime, 3, 2) AS INT) >= 30 THEN 30 ELSE 0 END
         AS slot_start_min,
       sale_type, is_ahm, COUNT(*) AS bills, SUM(cups) AS cups
FROM bills
GROUP BY store_id, calday,
         CAST(substr(caltime, 1, 2) AS INT) * 60 + CASE WHEN CAST(substr(caltime, 3, 2) AS INT) >= 30 THEN 30 ELSE 0 END,
         sale_type, is_ahm
""").strip()

# store x day x sale_type x is_ahm, only the event + baseline days of the uplift (R-10)
DAY_SQL = (_LINES + """
SELECT store_id, calday, sale_type, is_ahm, COUNT(*) AS bills, SUM(cups) AS cups
FROM bills
GROUP BY store_id, calday, sale_type, is_ahm
""").strip()


# days per Databricks query: an INLINE result is capped at 25 MB, ~340 stores x 8 weeks of 30-min slots is over it
# (sync-cup-per-tc 14-Dec-2026 exit 3 "Inline byte limit exceeded")
CHUNK_DAYS = 7


def date_chunks(d0: date, d1: date, days: int = CHUNK_DAYS) -> list[tuple[date, date]]:
    out, a = [], d0
    while a <= d1:
        b = min(d1, a + timedelta(days=days - 1))
        out.append((a, b))
        a = b + timedelta(days=1)
    return out


def fetch_cups(client, wh: str, d0: date, d1: date, stores: list[str] | None,
               mapping: dict[str, str] | None) -> tuple[pd.DataFrame, dict[str, int]]:
    """CUP_SQL one week at a time (dates do not overlap, so the frames just stack)."""
    frames, unmapped = [], {}
    for a, b in date_chunks(d0, d1):
        sql, params = cup_sql(a, b, stores)
        df, um = assign_channels(run_sql(client, wh, sql, params), mapping)
        frames.append(df)
        for k, n in um.items():
            unmapped[k] = unmapped.get(k, 0) + n
    frames = [f for f in frames if not f.empty]
    return (pd.concat(frames, ignore_index=True) if frames else assign_channels(pd.DataFrame(), mapping)[0]), unmapped


def cup_sql(d0: date, d1: date, stores: list[str] | None) -> tuple[str, dict[str, str]]:
    sql = CUP_SQL.format(days="calday BETWEEN :d0 AND :d1", stores=_store_filter(stores))
    return sql, {"d0": d0.isoformat(), "d1": d1.isoformat()}


def day_sql(days: Iterable[date], stores: list[str] | None = None) -> str:
    lst = ", ".join(f"'{d.isoformat()}'" for d in sorted(set(days)))      # dates only, no user text
    return DAY_SQL.format(days=f"calday IN ({lst})", stores=_store_filter(stores))


# ---------------------------------------------------------------- bill lines -> channel (R-08, R-11)
def sale_type_key(sale_type: str | None) -> str | None:
    if sale_type is None:
        return None
    key = str(sale_type).strip().casefold()
    return key or None


def classify_sale_type(sale_type: str | None, is_ahm: bool, mapping: dict[str, str] | None = None) -> str:
    """INSTORE, DELIVERY, EXCLUDED, or UNMAPPED. Comparison is after lower + trim (R-11)."""
    key = sale_type_key(sale_type)
    if key is None:
        return "EXCLUDED"
    channel = (mapping or SALE_TYPE_CHANNEL).get(key)
    if channel is None:
        return "UNMAPPED"
    if channel == "AHM_SPLIT":
        return "DELIVERY" if is_ahm else "INSTORE"
    return channel


def is_ahm_line(product_name: str | None, category: str | None) -> bool:
    name = (product_name or "").casefold()
    cat = (category or "").casefold()
    return "ahm" in name or "ahamove" in name or "vận chuyển" in cat or "van chuyen" in cat


def is_drink_line(uom: str | None, sub_category: str | None) -> bool:
    """uom LY, except sub_category 'PC - Extra'. NULL sub_category still counts (Q-01)."""
    if (uom or "").strip().upper() != "LY":
        return False
    return (sub_category or "").strip().casefold() != "pc - extra"


def drink_quantity(uom: str | None, sub_category: str | None, quantity: float | None) -> float:
    if not is_drink_line(uom, sub_category):
        return 0.0
    return float(quantity or 0)


def slot_start_min_from_caltime(caltime: int | str) -> int:
    """CALTIME HHMMSS (73000 or '073000') -> minute the 30-minute slot starts (450 = 07:30)."""
    digits = str(caltime).strip().zfill(6)
    hour, minute = int(digits[:2]), int(digits[2:4])
    return hour * 60 + (30 if minute >= 30 else 0)


def format_unmapped(counts: dict[str, int]) -> str:
    parts = [f"{name}: {n}" for name, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])) if n]
    return ", ".join(parts)


def _as_bool(value) -> bool:
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes"}
    return bool(int(value)) if value is not None and not isinstance(value, bool) else bool(value)


def aggregate_bill_lines(lines: list[dict], mapping: dict[str, str] | None = None) -> tuple[pd.DataFrame, dict[str, int]]:
    """Bill lines -> (store, date, slot, channel, bills, cups) plus unmapped sale_type -> bill count (same rules as CUP_SQL).

    A food-only sales bill still counts in the denominator (AC-10). Returns and excluded / unmapped
    sale types do not. is_ahm is true when any line of the bill is an AHM line, and then the whole bill
    takes that channel (AC-15).
    """
    bills: dict[str, dict] = {}
    for line in lines:
        if line.get("transaction_type") != SALES_BILL:
            continue
        tid = str(line["transaction_id"])
        bill = bills.get(tid)
        if bill is None:
            bill = bills[tid] = {
                "store_id": str(line["store_id"]).strip(),
                "business_date": line["business_date"],
                "slot_start_min": int(line["slot_start_min"]),
                "sale_type": line.get("sale_type"),
                "is_ahm": False,
                "cups": 0.0,
            }
        bill["slot_start_min"] = min(bill["slot_start_min"], int(line["slot_start_min"]))
        bill["is_ahm"] = bill["is_ahm"] or is_ahm_line(line.get("product_name"), line.get("category"))
        bill["cups"] += drink_quantity(line.get("uom"), line.get("sub_category"), line.get("quantity"))

    totals: dict[tuple, list] = defaultdict(lambda: [0, 0.0])
    unmapped: dict[str, int] = defaultdict(int)
    for bill in bills.values():
        channel = classify_sale_type(bill["sale_type"], bill["is_ahm"], mapping)
        if channel == "UNMAPPED":
            unmapped[sale_type_key(bill["sale_type"]) or ""] += 1
            continue
        if channel == "EXCLUDED":
            continue
        key = (bill["store_id"], bill["business_date"], bill["slot_start_min"], channel)
        cell = totals[key]
        cell[0] += 1
        cell[1] += bill["cups"]
    return _frame(totals), dict(unmapped)


def assign_channels(raw: pd.DataFrame, mapping: dict[str, str] | None = None) -> tuple[pd.DataFrame, dict[str, int]]:
    """SQL grain (sale_type, is_ahm, bills, cups [, slot_start_min]) -> channel grain + unmapped bill counts.

    Without slot_start_min (DAY_SQL) the slot column is -1 (whole day)."""
    totals: dict[tuple, list] = defaultdict(lambda: [0, 0.0])
    unmapped: dict[str, int] = defaultdict(int)
    if raw.empty:
        return _frame(totals), {}
    has_slot = "slot_start_min" in raw.columns
    for row in raw.itertuples(index=False):
        sale_type = None if pd.isna(row.sale_type) else row.sale_type
        channel = classify_sale_type(sale_type, _as_bool(row.is_ahm), mapping)
        bills = int(row.bills)
        if channel == "UNMAPPED":
            unmapped[sale_type_key(sale_type) or ""] += bills
            continue
        if channel == "EXCLUDED":
            continue
        day = row.calday if isinstance(row.calday, date) else pd.to_datetime(row.calday).date()
        slot = int(row.slot_start_min) if has_slot else -1
        key = (str(row.store_id).strip(), day, slot, channel)
        cell = totals[key]
        cell[0] += bills
        cell[1] += float(row.cups or 0)
    return _frame(totals), dict(unmapped)


def _frame(totals: dict[tuple, list]) -> pd.DataFrame:
    cols = ["store_id", "business_date", "slot_start_min", "channel", "bills", "cups"]
    rows = [
        # a slot whose lines net out below zero (returns / corrections in a late bill) counts as 0, never negative:
        # sched.actual_cups_30min requires Bills >= 0 and Cups >= 0 (store 2171, 14/12/2026: 3 bills, -1 cup)
        {"store_id": k[0], "business_date": k[1], "slot_start_min": k[2], "channel": k[3], "bills": max(0, v[0]),
         "cups": max(0.0, v[1])}
        for k, v in sorted(totals.items())
    ]
    return pd.DataFrame(rows, columns=cols)


# ---------------------------------------------------------------- windows (R-08, R-26)
def iso_weekday(d: date) -> int:
    return d.isoweekday()                     # 1 = Mon (T2) .. 7 = Sun (CN)


def same_weekday_window(weekday: int, as_of: date, special: set[date], n: int = WINDOW_DAYS) -> list[date]:
    """The n most recent days with this weekday, <= D-1 (as_of - 1), skipping special days (one more week each)."""
    d = as_of - timedelta(days=1)
    d -= timedelta(days=(iso_weekday(d) - weekday) % 7)
    out: list[date] = []
    while len(out) < n:
        if d not in special:
            out.append(d)
        d -= timedelta(days=7)
    return out


def baseline_days(event_day: date, special: set[date], n: int = BASELINE_DAYS) -> list[date]:
    """n normal same-weekday days before the event day (R-10)."""
    out: list[date] = []
    d = event_day - timedelta(days=7)
    while len(out) < n:
        if d not in special:
            out.append(d)
        d -= timedelta(days=7)
    return out


def windows(as_of: date, special: set[date]) -> dict[int, list[date]]:
    return {w: same_weekday_window(w, as_of, special) for w in range(1, 8)}


def window_start(as_of: date, special: set[date]) -> date:
    """First day any normal-day window needs (start of the actual_cups_30min load)."""
    return min(min(days) for days in windows(as_of, special).values())


# ---------------------------------------------------------------- normal-day cup per TC (R-08, R-09)
@dataclass(frozen=True)
class Issue:
    code: str          # LOW_BILLS / CUP_PER_TC_MISSING / ...
    store: str
    message: str


def _ratio(bills: float, cups: float) -> float:
    return round(cups / bills, 3)


def cap_big_orders(df: pd.DataFrame) -> pd.DataFrame:
    """Big-order rule: one huge order (e.g. 622 cups in 12 bills) must not lift the cup per TC of a whole weekday x hour cell.
    Per channel, a 30-min slot-day keeps at most bills x cap cups, cap = max(BIG_ORDER_MIN_CAP, BIG_ORDER_MULT x the channel's
    median cups per bill over the window). Bills are untouched; only the excess cups are dropped. Adds `cups_raw`."""
    df = df.copy()
    df["cups_raw"] = df["cups"]
    ok = df["bills"] > 0
    if not ok.any():
        return df
    ratio = (df["cups"] / df["bills"]).where(ok)
    median = ratio.groupby(df["channel"]).transform("median")
    cap = (median * BIG_ORDER_MULT).clip(lower=BIG_ORDER_MIN_CAP).fillna(BIG_ORDER_MIN_CAP)
    df["cups"] = df["cups"].where(~ok, df["cups"].clip(upper=df["bills"] * cap))
    return df


def compute_cup_per_tc(actual: pd.DataFrame, store: str, as_of: date, special: set[date],
                       min_bills: int = MIN_BILLS) -> tuple[list[dict], list[Issue]]:
    """actual (business_date, slot_start_min, channel, bills, cups) of one store -> cup_per_tc rows + issues.

    One row per channel x weekday (1..7) x hour (0..23). Bills / Cups = totals of the level used, CupPerTc = Cups / Bills,
    CellBills = bills of the weekday x hour cell (L0). WindowEnd = D-1, WindowStart = first day of the level's window.
    """
    win = windows(as_of, special)
    member = {d: w for w, days in win.items() for d in days}
    window_end = as_of - timedelta(days=1)
    issues: list[Issue] = []
    rows: list[dict] = []

    df = actual.copy() if not actual.empty else pd.DataFrame(columns=["business_date", "slot_start_min", "channel", "bills", "cups"])
    if "store_id" in df.columns:                      # same store only, never another store's bills (R-09)
        df = df[df["store_id"].astype(str).str.strip() == store]
    if not df.empty:
        df["business_date"] = pd.to_datetime(df["business_date"]).dt.date
        df = df[df["business_date"].map(member.__contains__)]
    if not df.empty:
        df["weekday"] = df["business_date"].map(member)
        df["group"] = df["weekday"].map(WEEKDAY_GROUP)
        df["hour"] = df["slot_start_min"].astype(int) // 60
        df["bills"] = df["bills"].astype(float)
        df["cups"] = df["cups"].astype(float)
        df = cap_big_orders(df)

    def sums(keys: list[str]) -> dict:
        if df.empty:
            return {}
        g = df.groupby(["channel", *keys])[["bills", "cups"]].sum()
        return {(k if isinstance(k, tuple) else (k,)): (float(v.bills), float(v.cups)) for k, v in g.iterrows()}

    l0, l1, l2, l3 = sums(["weekday", "hour"]), sums(["group", "hour"]), sums(["hour"]), sums([])
    start = {
        0: {w: min(days) for w, days in win.items()},
        1: {g: min(min(win[w]) for w in win if WEEKDAY_GROUP[w] == g) for g in (1, 2)},
        2: min(min(days) for days in win.values()),
    }
    for ch in CHANNELS:
        b3, c3 = l3.get((ch,), (0.0, 0.0))
        if b3 <= 0:
            issues.append(Issue("CUP_PER_TC_MISSING", store,
                                f"Store {store} kênh {ch}: không có bill nào trong cửa sổ 8 tuần đến {window_end:%d/%m/%Y}"))
            continue
        if b3 < min_bills:
            issues.append(Issue("LOW_BILLS", store,
                                f"Store {store} kênh {ch}: chỉ {int(b3)} bill cả cửa sổ (< {min_bills}), vẫn dùng L3"))
        for w in range(1, 8):
            g = WEEKDAY_GROUP[w]
            for h in range(24):
                cell = l0.get((ch, w, h), (0.0, 0.0))
                levels = ((0, cell, start[0][w]), (1, l1.get((ch, g, h), (0.0, 0.0)), start[1][g]),
                          (2, l2.get((ch, h), (0.0, 0.0)), start[2]))
                level, (bills, cups), first = next(((lv, bc, s) for lv, bc, s in levels if bc[0] >= min_bills),
                                                   (3, (b3, c3), start[2]))
                rows.append({"StoreCode": store, "WindowStart": first, "WindowEnd": window_end, "Channel": ch,
                             "Weekday": w, "Hour": h, "Bills": int(round(bills)), "Cups": round(cups, 3),
                             "CupPerTc": _ratio(bills, cups), "FallbackLevel": level, "CellBills": int(round(cell[0]))})
    return rows, issues


# ---------------------------------------------------------------- special-day uplift (R-10)
@dataclass(frozen=True)
class UpliftEvent:
    event_type: str                       # MEGA / SOCIAL
    event_key: str
    channel: str
    event_days: tuple[date, ...]
    baseline: dict                        # event day -> tuple of baseline days


def uplift_events(special_days: pd.DataFrame, as_of: date) -> list[UpliftEvent]:
    """special_days (Date, EventKey, DayType) -> one event per type x key x channel, days < as_of only."""
    if special_days.empty:
        return []
    sd = special_days.copy()
    sd["Date"] = pd.to_datetime(sd["Date"]).dt.date
    special = set(sd["Date"])
    past = sd[sd["Date"] < as_of]
    out: list[UpliftEvent] = []
    mega = sorted(set(past.loc[past["DayType"] == "MEGA", "Date"]), reverse=True)[:MEGA_EVENTS]
    if mega:
        base = {d: tuple(baseline_days(d, special)) for d in mega}
        for ch in CHANNELS:
            out.append(UpliftEvent("MEGA", "MEGA", ch, tuple(sorted(mega)), base))
    social = past[past["DayType"] == "SOCIAL"]
    for key in sorted(set(social["EventKey"])):
        days = sorted(set(social.loc[social["EventKey"] == key, "Date"]))
        for ch in CHANNELS:
            use = [d for d in days if ch == "INSTORE" or d >= SOCIAL_DELIVERY_FROM]
            if use:
                out.append(UpliftEvent("SOCIAL", key, ch, tuple(use), {d: tuple(baseline_days(d, special)) for d in use}))
    return out


def uplift_days(events: list[UpliftEvent]) -> set[date]:
    days: set[date] = set()
    for ev in events:
        days.update(ev.event_days)
        for b in ev.baseline.values():
            days.update(b)
    return days


def compute_uplift(daily: pd.DataFrame, events: list[UpliftEvent], stores: Iterable[str] | None = None) -> list[dict]:
    """daily (store_id, business_date, channel, bills, cups) of all stores -> cup_uplift rows (stores + chain '*').

    Per store, an event day counts only when the store has bills of the channel that day; its 4 baseline days count with it.
    Chain = the per-store totals pooled over every store of `daily`. Rows need event and baseline bills > 0 and cups > 0.
    """
    if daily.empty or not events:
        return []
    d = daily.copy()
    d["business_date"] = pd.to_datetime(d["business_date"]).dt.date
    agg = d.groupby(["store_id", "channel", "business_date"])[["bills", "cups"]].sum()
    by: dict[tuple, tuple[float, float]] = {k: (float(v.bills), float(v.cups)) for k, v in agg.iterrows()}
    all_stores = sorted(set(d["store_id"]))
    want = set(stores) if stores is not None else set(all_stores)
    rows: list[dict] = []
    for ev in events:
        chain = [0.0, 0.0, 0.0, 0.0]
        chain_days: set[date] = set()
        for s in all_stores:
            eb = ec = bb = bc = 0.0
            used: list[date] = []
            for day in ev.event_days:
                b, c = by.get((s, ev.channel, day), (0.0, 0.0))
                if b <= 0:
                    continue
                used.append(day)
                eb, ec = eb + b, ec + c
                for base in ev.baseline[day]:
                    b2, c2 = by.get((s, ev.channel, base), (0.0, 0.0))
                    bb, bc = bb + b2, bc + c2
            if not used:
                continue
            chain = [chain[0] + eb, chain[1] + ec, chain[2] + bb, chain[3] + bc]
            chain_days.update(used)
            if s in want:
                row = _uplift_row(s, ev, used, eb, ec, bb, bc)
                if row:
                    rows.append(row)
        row = _uplift_row(CHAIN, ev, sorted(chain_days), *chain)
        if row:
            rows.append(row)
    return rows


def _uplift_row(store: str, ev: UpliftEvent, used: list[date], eb: float, ec: float, bb: float, bc: float) -> dict | None:
    if eb <= 0 or bb <= 0 or bc <= 0:
        return None
    return {"StoreCode": store, "EventType": ev.event_type, "EventKey": ev.event_key, "Channel": ev.channel,
            "EventDates": ",".join(x.isoformat() for x in used), "EventBills": int(round(eb)), "EventCups": round(ec, 3),
            "BaseBills": int(round(bb)), "BaseCups": round(bc, 3), "Uplift": round((ec / eb) / (bc / bb), 3)}


def pick_uplift(rows: list[dict], store: str, event_type: str, event_key: str, channel: str) -> tuple[float, str]:
    """(uplift, UpliftSource) for a special day: store row when EventBills >= 100, else chain; none -> (1.0, 'NONE')."""
    match = [r for r in rows if r["EventType"] == event_type and r["EventKey"] == event_key and r["Channel"] == channel]
    own = next((r for r in match if r["StoreCode"] == store), None)
    if own and own["EventBills"] >= UPLIFT_MIN_STORE_BILLS:
        return float(own["Uplift"]), "STORE"
    chain = next((r for r in match if r["StoreCode"] == CHAIN), None)
    if chain:
        return float(chain["Uplift"]), "CHAIN"
    return 1.0, "NONE"


def special_day_cup_per_tc(normal: float, uplift: float) -> float:
    return round(normal * uplift, 3)


# ---------------------------------------------------------------- DB
def load_sale_type_map(engine: Engine) -> dict[str, str]:
    with engine.connect() as c:
        rows = c.execute(text("SELECT SaleType, Channel FROM sched.cup_sale_type_channel")).fetchall()
    return {str(r[0]).strip().casefold(): str(r[1]) for r in rows} or dict(SALE_TYPE_CHANNEL)


def add_forecast_special_days(engine: Engine) -> int:
    """R-26: forecast day_type MEGA / SOCIAL -> sched.special_day (Source FORECAST); existing (Date, EventKey) kept."""
    with engine.begin() as c:
        return int(c.execute(text("""
            INSERT INTO sched.special_day ([Date], EventKey, DayType, Source, Note)
            SELECT f.d, f.k, f.t, N'FORECAST', NULL
            FROM (SELECT DISTINCT forecast_date AS d, day_type AS t,
                         COALESCE(NULLIF(LTRIM(RTRIM(event_key)), N''), day_type) AS k
                  FROM sched.vw_engine_forecast_30min WHERE day_type IN (N'MEGA', N'SOCIAL')) f
            WHERE NOT EXISTS (SELECT 1 FROM sched.special_day s WHERE s.[Date] = f.d AND s.EventKey = f.k)
        """)).rowcount or 0)


def load_special_days(engine: Engine) -> pd.DataFrame:
    with engine.connect() as c:
        rows = c.execute(text("SELECT [Date], EventKey, DayType FROM sched.special_day")).fetchall()
    return pd.DataFrame([tuple(r) for r in rows], columns=["Date", "EventKey", "DayType"])


def loaded_range(engine: Engine, stores: list[str]) -> dict[str, tuple[date, date]]:
    """store -> (first, last) BusinessDate in sched.actual_cups_30min."""
    out: dict[str, tuple[date, date]] = {}
    with engine.connect() as c:
        for i in range(0, len(stores), 500):
            part = stores[i:i + 500]
            names = {f"s{j}": s for j, s in enumerate(part)}
            res = c.execute(text("SELECT StoreCode, MIN(BusinessDate), MAX(BusinessDate) FROM sched.actual_cups_30min "
                                 f"WHERE StoreCode IN ({', '.join(':' + k for k in names)}) GROUP BY StoreCode"), names)
            out.update({str(r[0]): (r[1], r[2]) for r in res})
    return out


def load_window(ranges: dict[str, tuple[date, date]], stores: list[str], need_start: date, today: date,
                overlap_days: int, date_from: date | None, date_to: date | None, window_end: date) -> tuple[date, date]:
    """Databricks load range: up to D-1 (never today); from need_start when a store lacks data back to it,
    else from the last loaded day minus the overlap (late bills)."""
    d1 = min(date_to or window_end, today - timedelta(days=1))
    if date_from:
        d0 = date_from
    elif any(s not in ranges or ranges[s][0] > need_start for s in stores):
        d0 = need_start
    else:
        d0 = min(ranges[s][1] for s in stores) - timedelta(days=overlap_days)
    return min(d0, d1), d1


def read_actual_cups(engine: Engine, store: str, d0: date, d1: date) -> pd.DataFrame:
    with engine.connect() as c:
        res = c.execute(text("SELECT BusinessDate, SlotStartMin, Channel, Bills, Cups FROM sched.actual_cups_30min "
                             "WHERE StoreCode = :s AND BusinessDate BETWEEN :d0 AND :d1"), {"s": store, "d0": d0, "d1": d1})
        rows = [(r[0], int(r[1]), r[2], int(r[3]), float(r[4])) for r in res]
    return pd.DataFrame(rows, columns=["business_date", "slot_start_min", "channel", "bills", "cups"])


# ---------------------------------------------------------------- sync
@dataclass
class CupSyncResult:
    as_of: date
    window_end: date
    date_from: date
    date_to: date
    stores: int
    actual_rows: int = 0
    cup_rows: int = 0
    uplift_rows: int = 0
    special_added: int = 0
    unmapped: dict[str, int] = field(default_factory=dict)
    issues: list[Issue] = field(default_factory=list)
    run_id: int | None = None
    dry_run: bool = False
    cup_frame: pd.DataFrame | None = None
    uplift: list[dict] = field(default_factory=list)


def _now_vn():
    from .backtest.actuals import _now_vn as now
    return now()


def _start_run(engine: Engine, user: str, d0: date, d1: date) -> int:
    with engine.begin() as c:
        return int(c.execute(text(
            "INSERT INTO sched.cup_per_tc_run (StartedAt, WindowStart, WindowEnd, Status, RunBy) OUTPUT INSERTED.RunId "
            "VALUES (:t, :d0, :d1, N'running', :u)"), {"t": _now_vn(), "d0": d0, "d1": d1, "u": user}).scalar())


def _finish_run(engine: Engine, run_id: int, status: str, message: str | None, stores: int | None = None,
                rows: int | None = None, unmapped: str | None = None) -> None:
    with engine.begin() as c:
        c.execute(text("UPDATE sched.cup_per_tc_run SET FinishedAt = :t, Status = :st, Message = :m, StoreCount = :n, "
                       "[RowCount] = :r, UnmappedSaleTypes = :un WHERE RunId = :id"),
                  {"t": _now_vn(), "st": status, "m": (message or None) and message[:2000], "n": stores, "r": rows,
                   "un": unmapped or None, "id": run_id})


def _save_store(engine: Engine, store: str, actual: pd.DataFrame, d0: date, d1: date, cups: list[dict],
                window_end: date, user: str, now) -> None:
    """One transaction per store: replace actual cups of [d0, d1] and the cup_per_tc snapshot of window_end."""
    with engine.begin() as c:
        c.execute(text("DELETE FROM sched.actual_cups_30min WHERE StoreCode = :s AND BusinessDate BETWEEN :d0 AND :d1"),
                  {"s": store, "d0": d0, "d1": d1})
        if not actual.empty:
            c.execute(text("INSERT INTO sched.actual_cups_30min (StoreCode, BusinessDate, SlotStartMin, Channel, Bills, Cups, "
                           "LoadedAt, LoadedBy) VALUES (:s, :d, :m, :ch, :b, :c, :t, :u)"),
                      [{"s": store, "d": r.business_date, "m": int(r.slot_start_min), "ch": r.channel, "b": int(r.bills),
                        "c": round(float(r.cups), 3), "t": now, "u": user} for r in actual.itertuples(index=False)])
        c.execute(text("DELETE FROM sched.cup_per_tc WHERE StoreCode = :s AND WindowEnd = :we"), {"s": store, "we": window_end})
        if cups:
            c.execute(text("INSERT INTO sched.cup_per_tc (StoreCode, WindowStart, WindowEnd, Channel, Weekday, Hour, Bills, Cups, "
                           "CupPerTc, FallbackLevel, CellBills, ComputedAt, ComputedBy) VALUES (:StoreCode, :WindowStart, "
                           ":WindowEnd, :Channel, :Weekday, :Hour, :Bills, :Cups, :CupPerTc, :FallbackLevel, :CellBills, :t, :u)"),
                      [{**r, "t": now, "u": user} for r in cups])
        c.execute(text(f"""DELETE FROM sched.cup_per_tc WHERE StoreCode = :s AND WindowEnd NOT IN (
                           SELECT TOP {KEEP_SNAPSHOTS} WindowEnd FROM sched.cup_per_tc WHERE StoreCode = :s
                           GROUP BY WindowEnd ORDER BY WindowEnd DESC)"""), {"s": store})


def _save_uplift(engine: Engine, rows: list[dict], now) -> None:
    if not rows:
        return
    with engine.begin() as c:
        c.execute(text("INSERT INTO sched.cup_uplift (StoreCode, EventType, EventKey, Channel, EventDates, EventBills, EventCups, "
                       "BaseBills, BaseCups, Uplift, ComputedAt) VALUES (:StoreCode, :EventType, :EventKey, :Channel, :EventDates, "
                       ":EventBills, :EventCups, :BaseBills, :BaseCups, :Uplift, :t)"), [{**r, "t": now} for r in rows])


def sync_cup_per_tc(engine: Engine, user: str, stores: list[str] | None = None, date_from: date | None = None,
                    date_to: date | None = None, as_of: date | None = None, overlap_days: int = 3, uplift: bool = True,
                    dry_run: bool = False, client=None, today: date | None = None) -> CupSyncResult:
    """Databricks -> actual_cups_30min -> cup_per_tc (snapshot WindowEnd = as_of - 1) + cup_uplift.

    Both Databricks queries run before any write, so a Databricks error leaves the DB untouched (exit 3)."""
    today = today or vn_today()
    as_of = as_of or today
    window_end = as_of - timedelta(days=1)
    scope = sorted(stores or active_stores(engine))
    mapping = load_sale_type_map(engine)
    special_added = 0 if dry_run else add_forecast_special_days(engine)
    special_df = load_special_days(engine)
    special = set(pd.to_datetime(special_df["Date"]).dt.date) if not special_df.empty else set()
    need_start = window_start(as_of, special)
    d0, d1 = load_window(loaded_range(engine, scope), scope, need_start, today, overlap_days, date_from, date_to, window_end)
    res = CupSyncResult(as_of, window_end, d0, d1, len(scope), special_added=special_added, dry_run=dry_run)

    client = client or workspace_client()
    wh = warehouse_id(client)
    fresh, unmapped = fetch_cups(client, wh, d0, d1, scope, mapping)
    fresh = fresh[fresh["store_id"].isin(set(scope))]
    res.unmapped = unmapped
    events = uplift_events(special_df, as_of) if uplift else []
    daily = pd.DataFrame()
    if events:
        daily, _ = assign_channels(run_sql(client, wh, day_sql(uplift_days(events)), {}), mapping)

    run_id = None if dry_run else _start_run(engine, user, need_start, window_end)
    res.run_id = run_id
    try:
        now = _now_vn()
        frames: list[pd.DataFrame] = []
        for store in scope:
            new = fresh[fresh["store_id"] == store].drop(columns=["store_id"])
            old = read_actual_cups(engine, store, need_start, window_end)
            old = old[(old["business_date"] < d0) | (old["business_date"] > d1)]
            rows, issues = compute_cup_per_tc(pd.concat([old, new], ignore_index=True), store, as_of, special)
            res.issues.extend(issues)
            res.actual_rows += len(new)
            res.cup_rows += len(rows)
            frames.append(pd.DataFrame(rows))
            if not dry_run:
                _save_store(engine, store, new, d0, d1, rows, window_end, user, now)
        res.cup_frame = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
        res.uplift = compute_uplift(daily, events, scope)
        res.uplift_rows = len(res.uplift)
        if not dry_run:
            _save_uplift(engine, res.uplift, now)
            from .backtest.actuals import _bump
            with engine.begin() as c:
                _bump(c, user, f"cup_per_tc {res.cup_rows} rows, cup_uplift {res.uplift_rows} rows")
            warn = "; ".join(f"{i.code}: {i.message}" for i in res.issues)
            _finish_run(engine, run_id, "done", warn or None, len(scope), res.cup_rows, format_unmapped(unmapped))
    except Exception as e:
        if run_id is not None:
            _finish_run(engine, run_id, "failed", str(e))
        raise
    return res
