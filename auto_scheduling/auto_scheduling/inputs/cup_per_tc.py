"""Cup per TC lookup for a CPCH run (spec 001 R-06, R-10, R-12, AC-16).

The engine uses the latest snapshot with WindowEnd < week_start, unless an edit / update passes the window stored
on the schedule. A special forecast day multiplies the normal ratio by the store uplift when that channel has at
least 100 event bills, otherwise the chain row (StoreCode '*'). No history for a channel whose forecast TC is
above 0 is CUP_PER_TC_MISSING: the store-week is not scheduled.
"""
from __future__ import annotations

from datetime import date

import pandas as pd
from sqlalchemy import Engine, text

from ..demand.cpch import scale_channels, slot_cups
from ..issues import IssueLog

_MIN_EVENT_BILLS = 100


def latest_window(engine: Engine, store_id: str, week_start: date) -> date | None:
    with engine.connect() as conn:
        return conn.execute(text(
            "SELECT MAX(WindowEnd) FROM sched.vw_engine_cup_per_tc WHERE StoreCode = :s AND WindowEnd < :w"),
            {"s": store_id, "w": week_start}).scalar()


def load_rates(engine: Engine, store_id: str, window_end: date) -> pd.DataFrame:
    with engine.connect() as conn:
        rows = conn.execute(text(
            "SELECT Channel, Weekday, Hour, CupPerTc, FallbackLevel, Bills FROM sched.vw_engine_cup_per_tc "
            "WHERE StoreCode = :s AND WindowEnd = :e"), {"s": store_id, "e": window_end}).mappings().all()
    return pd.DataFrame(rows)


def load_uplifts(engine: Engine, store_id: str, events: set[tuple[str, str]]) -> dict[tuple[str, str, str], tuple[float, str]]:
    """(event_type, event_key, channel) -> (uplift, STORE|CHAIN). Latest ComputedAt. Store row only if EventBills >= 100."""
    if not events:
        return {}
    with engine.connect() as conn:
        rows = conn.execute(text(
            "SELECT StoreCode, EventType, EventKey, Channel, EventBills, Uplift, ComputedAt FROM sched.vw_engine_cup_uplift "
            "WHERE StoreCode = :s OR StoreCode = '*'"), {"s": store_id}).mappings().all()
    best: dict[tuple[str, str, str, str], tuple] = {}
    for r in rows:
        key = (str(r["StoreCode"]), str(r["EventType"]), str(r["EventKey"]), str(r["Channel"]))
        prev = best.get(key)
        if prev is None or r["ComputedAt"] >= prev[0]:
            best[key] = (r["ComputedAt"], int(r["EventBills"]), float(r["Uplift"]))
    out: dict[tuple[str, str, str], tuple[float, str]] = {}
    for event_type, event_key in events:
        for channel in ("INSTORE", "DELIVERY"):
            store = best.get((store_id, event_type, event_key, channel))
            chain = best.get(("*", event_type, event_key, channel))
            if store is not None and store[1] >= _MIN_EVENT_BILLS:
                out[(event_type, event_key, channel)] = (store[2], "STORE")
            elif chain is not None:
                out[(event_type, event_key, channel)] = (chain[2], "CHAIN")
    return out


def annotate_cups(fc: pd.DataFrame, rates: pd.DataFrame, uplifts: dict, issues: IssueLog, store_id: str) -> pd.DataFrame:
    """Add cpt_* / uplift_* / cups. A channel with forecast TC > 0 and no ratio is CUP_PER_TC_MISSING."""
    lookup = {(str(r.Channel), int(r.Weekday), int(r.Hour)): r for r in rates.itertuples(index=False)} if len(rates) else {}
    day_in = fc.groupby("date")["tc_dine_in"].sum().to_dict() if "tc_dine_in" in fc.columns else {}
    day_del = fc.groupby("date")["tc_delivery"].sum().to_dict() if "tc_delivery" in fc.columns else {}
    missing: list[str] = []
    low: list[str] = []
    mismatch = 0
    no_uplift: set[str] = set()
    cups, cpt_in, cpt_del, up_in, up_del = [], [], [], [], []
    for r in fc.itertuples(index=False):
        wd = r.date.isoweekday()
        hour = int(r.hour)
        raw_in = float(getattr(r, "tc_dine_in", 0) or 0)
        raw_del = float(getattr(r, "tc_delivery", 0) or 0)
        a = lookup.get(("INSTORE", wd, hour))
        b = lookup.get(("DELIVERY", wd, hour))
        if raw_in > 0 and a is None:
            missing.append(f"{r.date} {hour:02d}h In-store")
        if raw_del > 0 and b is None:
            missing.append(f"{r.date} {hour:02d}h Delivery")
        if a is not None and int(a.FallbackLevel) == 3:
            low.append(f"{r.date} {hour:02d}h In-store")
        if b is not None and int(b.FallbackLevel) == 3:
            low.append(f"{r.date} {hour:02d}h Delivery")
        cin = float(a.CupPerTc) if a is not None else 0.0
        cdel = float(b.CupPerTc) if b is not None else 0.0
        day_type = str(getattr(r, "day_type", "") or "NORMAL")
        event_key = str(getattr(r, "event_key", "") or day_type)
        uin = udel = 1.0
        if day_type in ("MEGA", "SOCIAL"):
            for channel, bucket in (("INSTORE", "in"), ("DELIVERY", "del")):
                got = uplifts.get((day_type, event_key, channel))
                if got is None:
                    no_uplift.add(f"{r.date} {day_type} {event_key} {channel}")
                    value = 1.0
                else:
                    value = got[0]
                if bucket == "in":
                    uin = value
                else:
                    udel = value
        tc_in, tc_del, note = scale_channels(
            raw_in, raw_del, float(getattr(r, "tc_p50", 0) or 0), float(getattr(r, "forecast_tc", 0) or 0),
            float(day_in.get(r.date, 0) or 0), float(day_del.get(r.date, 0) or 0))
        if note:
            mismatch += 1
        cpt_in.append(cin)
        cpt_del.append(cdel)
        up_in.append(uin)
        up_del.append(udel)
        cups.append(slot_cups(tc_in, tc_del, cin, cdel, uin, udel))
    out = fc.copy()
    out["cpt_instore"] = cpt_in
    out["cpt_delivery"] = cpt_del
    out["uplift_instore"] = up_in
    out["uplift_delivery"] = up_del
    out["cups"] = cups
    if missing:
        sample = ", ".join(missing[:6])
        issues.critical("CUP_PER_TC_MISSING",
                        f"store {store_id}: thiếu cup per TC cho {len(missing)} ô có forecast > 0 ({sample}). Không xếp lịch store-tuần này.",
                        store_id=store_id)
    if low:
        issues.warning("LOW_BILLS", f"store {store_id}: {len(set(low))} ô dùng cả ngày (FallbackLevel 3), ví dụ {low[0]}",
                       store_id=store_id)
    if mismatch:
        issues.info("FORECAST_CHANNEL_MISMATCH",
                    f"store {store_id}: {mismatch} slot có tc_dine_in + tc_delivery lệch tc_p50 > 1%, đã scale về tc_p50",
                    store_id=store_id)
    for item in sorted(no_uplift):
        issues.info("CUP_UPLIFT_MISSING", f"store {store_id}: không có uplift cho {item}, dùng 1", store_id=store_id)
    return out
