"""Engine inputs from SQL Server (views sched.vw_engine_*, which map the dbo tables of the ASP.NET app).

Returns the same DataFrames as the file loaders (SPEC Section 2 contracts) so validation and the optimizer
do not change. Two extras:

* availability_week (back-test): busy rows of that week are reused for the schedule week by weekday
  (forecast only covers past weeks; busy data is entered for the coming week).
* secondments: employee lent from home store to receiving store on given dates. Always the real dates of the
  schedule week, never shifted by availability_week (a secondment is entered for its own dates; shifting it made a
  real one disappear when a back-test busy week was configured).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta

import pandas as pd
from sqlalchemy import Engine, text
from sqlalchemy.exc import DBAPIError

from ..labor_cost import LaborRate
from ..timeutil import WEEKDAYS

# only Active secondments are in force: Pending = chờ store nhận duyệt, Rejected = store nhận từ chối
INACTIVE_SECONDMENT = {"cancelled", "canceled", "inactive", "rejected", "deleted", "huy", "huỷ", "hủy", "pending"}


@dataclass
class Secondment:
    employee_id: str
    name: str
    position: str
    employment_type: str
    labor_group: str
    home_store: str
    receiving_store: str
    dates: list[date]                     # dates inside the schedule week (already shifted for back-test)


@dataclass
class SqlInputs:
    dim_store: pd.DataFrame
    ops: pd.DataFrame
    employees: pd.DataFrame
    busy: pd.DataFrame
    forecast: pd.DataFrame
    availability_week: date
    secondments_out: list[Secondment] = field(default_factory=list)   # this store's employees lent elsewhere
    secondments_in: list[Secondment] = field(default_factory=list)    # employees borrowed by this store
    proficiency: dict[str, dict[str, int]] = field(default_factory=dict)   # employee_id -> {station: level 1..3}
    labor_rate: LaborRate | None = None                                  # sched.labor_cost_rate (None = not loaded)
    labor_weights: dict[str, float] = field(default_factory=dict)        # position -> weight
    activities: list[dict] = field(default_factory=list)                 # sched.vw_engine_activity rows of the week (spec 002)


def _df(conn, sql: str, **params) -> pd.DataFrame:
    res = conn.execute(text(sql), params)
    return pd.DataFrame(res.fetchall(), columns=list(res.keys()))


def _hhmm(v) -> str:
    if v is None or (isinstance(v, float) and v != v):
        return ""
    s = str(v)[:5]
    return "24:00" if s in ("23:59",) else s


def load_sql_inputs(engine: Engine, store_id: str, week_start: date, availability_week: date | None = None) -> SqlInputs:
    aw = availability_week or week_start
    week_dates = {week_start + timedelta(days=i) for i in range(7)}
    with engine.connect() as conn:
        st = _df(conn, "SELECT * FROM sched.vw_engine_store WHERE store_id = :s", s=store_id)
        dim_store = st[["store_id", "short_name", "opening_time", "closing_time", "is_24h", "closed_sat", "closed_sun"]].astype(str) \
            if len(st) else pd.DataFrame(columns=["store_id"])
        if len(dim_store):
            dim_store["is_24h"] = st["is_24h"].map(lambda b: "1" if b else "0")
            dim_store["closed_sat"] = st["closed_sat"].map(lambda b: "1" if b else "0")
            dim_store["closed_sun"] = st["closed_sun"].map(lambda b: "1" if b else "0")
            for c in ("opening_time", "closing_time"):
                dim_store[c] = st[c].map(lambda v: "" if v is None else str(v))
            if "closed_weekdays" in st.columns:                     # migration 0018: "1,…,7" (1 = Mon, 7 = Sun)
                dim_store["closed_weekdays"] = st["closed_weekdays"].map(lambda v: "" if v is None else str(v))
        ops_cols = ["store_id", "tcph_target", "tcph_ceiling_mult", "open_staff", "close_staff", "min_staff_per_slot"]
        ops_cols += [c for c in ("before_open_min", "after_close_min") if c in st.columns]     # migration 0017
        ops = st[ops_cols].copy() if len(st) else pd.DataFrame(columns=["store_id", "tcph_target"])
        ops = ops.map(lambda v: "" if v is None or (isinstance(v, float) and v != v) else str(v))

        employees = _df(conn, "SELECT employee_id, store_id, name, position, employment_type, labor_group, status "
                              "FROM sched.vw_engine_employee WHERE store_id = :s", s=store_id)

        raw = _df(conn, "SELECT employee_id, work_date, busy_from, busy_to, is_paid_leave FROM sched.vw_engine_busy "
                        "WHERE store_id = :s AND week_start = :w", s=store_id, w=aw)
        rows = []
        for r in raw.itertuples(index=False):
            wd = WEEKDAYS[pd.Timestamp(r.work_date).weekday()]
            if bool(r.is_paid_leave):
                rows.append({"employee_id": r.employee_id, "store_id": store_id, "weekday": wd, "busy_from": "AL", "busy_to": "AL"})
            elif r.busy_from is not None and r.busy_to is not None:
                rows.append({"employee_id": r.employee_id, "store_id": store_id, "weekday": wd,
                             "busy_from": _hhmm(r.busy_from), "busy_to": _hhmm(r.busy_to)})
        busy = pd.DataFrame(rows, columns=["employee_id", "store_id", "weekday", "busy_from", "busy_to"])

        # 30-min forecast for every demand method [DECISION 09-Dec-2026]; the hourly sched.vw_engine_forecast is not read
        forecast = _df(conn, "SELECT * FROM sched.vw_engine_forecast_30min WHERE store_id = :s AND week_start = :w",
                       s=store_id, w=week_start)

        sec = _df(conn, "SELECT * FROM sched.vw_engine_secondment WHERE (home_store = :s OR receiving_store = :s) "
                        "AND end_date >= :d0 AND start_date <= :d1", s=store_id, d0=week_start, d1=week_start + timedelta(days=6))
    out_, in_ = [], []
    for r in sec.itertuples(index=False):
        if str(r.status or "").strip().lower() in INACTIVE_SECONDMENT or str(r.employee_status or "").strip().lower() != "active":
            continue
        d0, d1 = pd.Timestamp(r.start_date).date(), pd.Timestamp(r.end_date).date()
        dates = sorted({d0 + timedelta(days=i) for i in range((d1 - d0).days + 1)} & week_dates)
        if not dates:
            continue
        s = Secondment(str(r.employee_id), r.name, r.position, r.employment_type, r.labor_group, str(r.home_store), str(r.receiving_store), dates)
        (out_ if s.home_store == store_id else in_).append(s)
    rate, weights = load_sql_labor_cost(engine, store_id, week_start)
    return SqlInputs(dim_store, ops, employees, busy, forecast, aw, out_, in_,
                     load_sql_proficiency(engine, store_id, [s.employee_id for s in in_]), rate, weights,
                     load_sql_activities(engine, store_id, week_start))


def load_sql_activities(engine: Engine, store_id: str, week_start: date) -> list[dict]:
    """Off-floor activities (training / business trip / meeting) of the schedule week itself (real dates, never shifted for a
    back-test busy week). Tables come with migration 0032; an older schema gives []."""
    try:
        with engine.connect() as conn:
            df = _df(conn, "SELECT employee_id, work_date, start_time, end_time, activity_type, paid_hours, note FROM sched.vw_engine_activity "
                           "WHERE store_id = :s AND work_date >= :d0 AND work_date < :d1", s=store_id, d0=week_start, d1=week_start + timedelta(days=7))
    except Exception:  # noqa: BLE001 - view missing (older schema)
        return []
    out = []
    for r in df.to_dict("records"):
        r["work_date"] = pd.Timestamp(r["work_date"]).date()
        r["start_time"] = _hhmm(r["start_time"]) or None
        r["end_time"] = _hhmm(r["end_time"]) or None
        out.append(r)
    return out


def load_sql_labor_cost(engine: Engine, store_id: str, week_start: date) -> tuple[LaborRate | None, dict[str, float]]:
    """Rate in force for the week (latest EffectiveFrom <= week end, else the earliest one) + position weights.
    Tables come with migration 0009; an older schema gives (None, {})."""
    try:
        with engine.connect() as conn:
            rates = _df(conn, "SELECT * FROM sched.vw_engine_labor_cost_rate WHERE store_id = :s ORDER BY effective_from", s=store_id)
            w = _df(conn, "SELECT position, weight FROM sched.vw_engine_labor_cost_weight")
    except DBAPIError:
        return None, {}
    weights = {str(p): float(x) for p, x in zip(w["position"], w["weight"], strict=True)}
    if not len(rates):
        return None, weights
    rates["effective_from"] = [pd.Timestamp(v).date() for v in rates["effective_from"]]
    ok = rates[rates["effective_from"] <= week_start + timedelta(days=6)]
    r = (ok if len(ok) else rates.head(1)).iloc[-1]
    ticket = None if r["avg_ticket"] is None or pd.isna(r["avg_ticket"]) else float(r["avg_ticket"])
    meal = r.get("meal_daily_cost")                 # column since migration 0013
    meal = None if meal is None or pd.isna(meal) else float(meal)
    hourly = r.get("hourly_cost")                   # column since migration 0014
    hourly = None if hourly is None or pd.isna(hourly) else float(hourly)
    return LaborRate(store_id, r["effective_from"], float(r["ft_daily_cost"]), float(r["pt_hourly_rate"]), ticket, meal, hourly), weights


def load_sql_proficiency(engine: Engine, store_id: str, extra_employee_ids: list[str]) -> dict[str, dict[str, int]]:
    """Proficiency Chart levels (dbo.employee_proficiency) of the store's employees + borrowed employees."""
    sql = "SELECT employee_id, station, level FROM sched.vw_engine_proficiency WHERE store_id = :s"
    params: dict = {"s": store_id}
    if extra_employee_ids:
        names = [f"e{i}" for i in range(len(extra_employee_ids))]
        sql += f" OR employee_id IN ({', '.join(':' + n for n in names)})"
        params.update(dict(zip(names, extra_employee_ids, strict=True)))
    out: dict[str, dict[str, int]] = {}
    with engine.connect() as conn:
        for r in conn.execute(text(sql), params):
            out.setdefault(str(r.employee_id), {})[str(r.station)] = int(r.level)
    return out


def load_sql_shift_codes(engine: Engine) -> pd.DataFrame:
    """dbo.dim_shift_code (active codes) in the old CSV layout: shift_code, start, end, duration_hours; ordered by sort_order
    so that, for duplicated (start, end) pairs, the first code wins as before."""
    with engine.connect() as conn:
        df = _df(conn, "SELECT shift_code, start, [end], duration_hours FROM sched.vw_engine_shift_code ORDER BY sort_order, shift_code")
    return df.reset_index(drop=True)
