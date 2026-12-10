"""Actual data for the back-test [DECISION 30-Nov-2026].

Files accepted (xlsx / csv, header row found automatically; Vietnamese or English headers, any order):

* Actual TC per hour  - columns: store (Mã CH / store_id, "PL2184" ok), date (Ngày / business_date), hour (Giờ / hour:
  7, "07:00", "07:00-08:00"), TC (TC / bills / Số bill). Several rows for the same store-date-hour (e.g. one per
  channel) are summed.
* SM plan = File 2 "Upload Phân Công" exactly as uploaded to HR (Mã CH, Mã nhân viên, Tên, Template, Ngày bắt đầu,
  Ngày kết thúc, Mã ca / OFF, Giờ vào, Giờ ra). A code without times takes them from dbo.dim_shift_code.
  A non-numeric code other than OFF (leave / business trip) = "Nghỉ".
* Attendance (chấm công) - columns: Mã NV, Ngày, Giờ vào, Giờ ra (optional Mã CH, Tên). Rows without both times
  are skipped (absent).

All are normalised to frames; `save_*` replaces the rows of the same keys in sched.actual_*.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from pathlib import Path

import pandas as pd
from sqlalchemy import Engine, text

from ..inputs.loaders import norm_id
from ..timeutil import DAY_MINUTES, parse_hhmm

ROSTER_COLS = ["source", "store_id", "date", "employee_id", "name", "day_type", "start_min", "end_min", "shift_code"]
TC_COLS = ["store_id", "date", "hour", "tc"]
DAY_WORK, DAY_OFF, DAY_LEAVE = "Làm", "OFF", "Nghỉ"
SOURCES = ("SM_PLAN", "ATTENDANCE")


@dataclass
class LoadReport:
    file: str
    rows: int = 0
    stores: set[str] = field(default_factory=set)
    dates: set[date] = field(default_factory=set)
    warnings: list[str] = field(default_factory=list)

    def line(self) -> str:
        span = f"{min(self.dates):%d/%m}–{max(self.dates):%d/%m/%Y}" if self.dates else "—"
        w = f" · {len(self.warnings)} cảnh báo" if self.warnings else ""
        return f"{Path(self.file).name}: {self.rows} dòng · store {', '.join(sorted(self.stores)) or '—'} · {span}{w}"


# ----------------------------------------------------------------------------- generic helpers
def _norm(s) -> str:
    s = unicodedata.normalize("NFD", str(s).replace("đ", "d").replace("Đ", "D"))
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def _read_any(path: str | Path) -> pd.DataFrame:
    p = Path(path)
    if p.suffix.lower() == ".csv":
        return pd.read_csv(p, header=None, dtype=object, encoding="utf-8-sig")
    return pd.read_excel(p, header=None, dtype=object)


def _with_header(raw: pd.DataFrame, aliases: dict[str, tuple[str, ...]], required: tuple[str, ...]) -> pd.DataFrame:
    """First row (of 30) whose cells match all `required` keys becomes the header; -> frame with columns = keys."""
    for i in range(min(30, len(raw))):
        cols: dict[str, int] = {}
        heads = [None if v is None or (isinstance(v, float) and v != v) else _norm(v) for v in raw.iloc[i].tolist()]
        # exact header names first ("TC" beats "TC forecast (tham khảo)"), then "name + more words"
        for exact in (True, False):
            for j, h in enumerate(heads):
                if h is None or j in cols.values():
                    continue
                for key, names in aliases.items():
                    if key not in cols and any(h == n if exact else h.startswith(n + " ") for n in names):
                        cols[key] = j
                        break
        if all(k in cols for k in required):
            body = raw.iloc[i + 1:]
            return pd.DataFrame({k: body.iloc[:, j].tolist() for k, j in cols.items()})
    raise ValueError(f"không tìm thấy dòng tiêu đề có các cột {', '.join(required)}")


def _store(v) -> str:
    s = norm_id(v)
    m = re.fullmatch(r"(?i)pl\s*(\d+)", s)
    return m.group(1) if m else s


def _date(v) -> date | None:
    if v is None or (isinstance(v, float) and v != v) or v is pd.NaT:          # NaT: total rows of HR exports
        return None
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    if isinstance(v, (int, float)) and 20000 < v < 80000:                        # Excel serial
        return date(1899, 12, 30) + timedelta(days=int(v))
    s = str(v).strip()
    for fmt in ("%d.%m.%Y", "%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%Y-%m-%d %H:%M:%S", "%d/%m/%Y %H:%M"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            pass
    return None


def _minutes(v) -> int | None:
    if v is None or (isinstance(v, float) and v != v) or str(v).strip() == "":
        return None
    if isinstance(v, datetime):
        return v.hour * 60 + v.minute
    if isinstance(v, time):
        return v.hour * 60 + v.minute
    m = parse_hhmm(v)
    if m is None:
        mm = re.match(r"\s*(\d{1,2})[:h.](\d{2})", str(v))
        m = int(mm.group(1)) * 60 + int(mm.group(2)) if mm else None
    return m


def _hour(v) -> int | None:
    if v is None or (isinstance(v, float) and v != v):
        return None
    if isinstance(v, (int, float)):
        return int(v) if 0 <= v < 24 and float(v).is_integer() else (_minutes(v) or 0) // 60
    if isinstance(v, (time, datetime)):
        return v.hour
    m = re.match(r"\s*(\d{1,2})", str(v))
    return int(m.group(1)) if m and int(m.group(1)) < 24 else None


def _num(v) -> float | None:
    if v is None or (isinstance(v, float) and v != v):
        return None
    try:
        return float(str(v).replace(",", "").strip())
    except ValueError:
        return None


# ----------------------------------------------------------------------------- readers
TC_ALIASES = {
    "store": ("store id", "store", "ma ch", "ma cua hang", "store code", "plant", "cua hang", "storecode"),
    "date": ("business date", "businessdate", "date", "ngay", "forecast date", "ngay ban hang"),
    "hour": ("hour", "gio", "slot", "khung gio"),
    "tc": ("tc", "actual tc", "bills", "bill", "so bill", "tc thuc te", "transactions", "transaction count"),
}


def read_actual_tc(path: str | Path) -> tuple[pd.DataFrame, LoadReport]:
    rep = LoadReport(str(path))
    df = _with_header(_read_any(path), TC_ALIASES, ("store", "date", "hour", "tc"))
    rows, bad = [], 0
    for r in df.itertuples(index=False):
        s, d, h, tc = _store(r.store), _date(r.date), _hour(r.hour), _num(r.tc)
        if not s and d is None and h is None:
            continue
        if not s or d is None or h is None or tc is None or tc < 0:
            bad += 1
            continue
        rows.append((s, d, h, tc))
    out = pd.DataFrame(rows, columns=TC_COLS)
    n0 = len(out)
    out = out.groupby(["store_id", "date", "hour"], as_index=False)["tc"].sum()
    if bad:
        rep.warnings.append(f"bỏ {bad} dòng thiếu / sai store, ngày, giờ hoặc TC")
    if n0 != len(out):
        rep.warnings.append(f"gộp {n0 - len(out)} dòng trùng store-ngày-giờ (cộng TC, vd. nhiều kênh bán)")
    rep.rows, rep.stores, rep.dates = len(out), set(out["store_id"]), set(out["date"])
    return out, rep


FILE2_ALIASES = {
    "store": ("ma ch",),
    "emp": ("ma nhan vien", "ma nv"),
    "name": ("ten nhan vien", "ho va ten"),
    "start_date": ("ngay bat dau",),
    "end_date": ("ngay ket thuc",),
    "code": ("ma ca lam viec", "ma ca"),
    "time_in": ("gio vao",),
    "time_out": ("gio ra",),
}


def _shift_times(code_frame: pd.DataFrame | None) -> dict[str, tuple[int, int]]:
    if code_frame is None or code_frame.empty:
        return {}
    return {str(r.shift_code): (int(r.start_min), int(r.end_min)) for r in code_frame.itertuples(index=False)}


def read_file2(path: str | Path, code_frame: pd.DataFrame | None = None, source: str = "SM_PLAN") -> tuple[pd.DataFrame, LoadReport]:
    """File 2 "Upload Phân Công" -> roster rows (one per employee-day). `code_frame` = ShiftCodeTable.frame."""
    rep = LoadReport(str(path))
    codes = _shift_times(code_frame)
    df = _with_header(_read_any(path), FILE2_ALIASES, ("store", "emp", "start_date", "code"))
    rows = []
    for r in df.itertuples(index=False):
        s, e = _store(r.store), norm_id(r.emp)
        d0 = _date(r.start_date)
        if not s and not e:
            continue
        if not s or not e or d0 is None:
            rep.warnings.append(f"bỏ dòng thiếu Mã CH / Mã NV / ngày: {s} {e} {r.start_date}")
            continue
        d1 = _date(getattr(r, "end_date", None)) or d0
        code_raw = r.code
        code = "" if code_raw is None or (isinstance(code_raw, float) and code_raw != code_raw) else norm_id(code_raw)
        name = None if getattr(r, "name", None) is None else str(r.name).strip()
        tin, tout = _minutes(getattr(r, "time_in", None)), _minutes(getattr(r, "time_out", None))
        day = d0
        while day <= d1:
            if code.upper() == "OFF" or code == "":
                rows.append((source, s, day, e, name, DAY_OFF, None, None, None))
            elif not code.isdigit() and code not in codes:
                rows.append((source, s, day, e, name, DAY_LEAVE, None, None, code))
            else:
                st, en = (tin, tout) if tin is not None and tout is not None else codes.get(code, (None, None))
                if st is None:
                    rep.warnings.append(f"{e} {day:%d/%m}: mã ca {code} không có giờ vào/ra và không có trong dim_shift_code")
                    rows.append((source, s, day, e, name, DAY_OFF, None, None, code))
                else:
                    en = en if en > st else en + DAY_MINUTES
                    rows.append((source, s, day, e, name, DAY_WORK, st, en, code))
            day += timedelta(days=1)
    out = pd.DataFrame(rows, columns=ROSTER_COLS).drop_duplicates(["source", "store_id", "date", "employee_id"], keep="last")
    rep.rows, rep.stores, rep.dates = len(out), set(out["store_id"]), set(out["date"])
    return out, rep


ATT_ALIASES = {
    "store": ("ma ch", "store", "store id", "ma cua hang"),
    "emp": ("ma nv", "ma nhan vien", "employee id", "msnv", "ma so nhan vien"),
    "name": ("ten nhan vien", "ho va ten", "ho ten", "employee name"),
    "date": ("ngay", "date", "work date", "ngay lam viec"),
    "time_in": ("gio vao", "time in", "check in", "checkin", "in"),
    "time_out": ("gio ra", "time out", "check out", "checkout", "out"),
}


def read_attendance(path: str | Path, default_store: str | None = None) -> tuple[pd.DataFrame, LoadReport]:
    rep = LoadReport(str(path))
    df = _with_header(_read_any(path), ATT_ALIASES, ("emp", "date", "time_in", "time_out"))
    rows, absent = [], 0
    for r in df.itertuples(index=False):
        e, d = norm_id(r.emp), _date(r.date)
        if not e or d is None:
            continue
        s = _store(getattr(r, "store", None)) or (default_store or "")
        if not s:
            rep.warnings.append(f"{e} {d:%d/%m}: thiếu Mã CH (dùng --store)")
            continue
        tin, tout = _minutes(r.time_in), _minutes(r.time_out)
        if tin is None or tout is None:
            absent += 1
            continue
        tout = tout if tout > tin else tout + DAY_MINUTES
        name = None if getattr(r, "name", None) is None else str(r.name).strip()
        rows.append(("ATTENDANCE", s, d, e, name, DAY_WORK, tin, tout, None))
    if absent:
        rep.warnings.append(f"{absent} dòng không đủ giờ vào/ra (coi như không đi làm)")
    out = pd.DataFrame(rows, columns=ROSTER_COLS).drop_duplicates(["source", "store_id", "date", "employee_id"], keep="last")
    rep.rows, rep.stores, rep.dates = len(out), set(out["store_id"]), set(out["date"])
    return out, rep


# ----------------------------------------------------------------------------- DB
def _now_vn() -> datetime:
    from zoneinfo import ZoneInfo
    return datetime.now(ZoneInfo("Asia/Ho_Chi_Minh")).replace(tzinfo=None, microsecond=0)


def _time(m) -> time | None:
    if m is None or (isinstance(m, float) and m != m):
        return None
    m = int(m) % DAY_MINUTES
    return time(m // 60, m % 60)


def _opt(v) -> float | None:
    """Optional measure (cups / food): NaN or missing -> NULL, else one decimal."""
    return None if v is None or pd.isna(v) else round(float(v), 1)


def save_actual_tc(engine: Engine, df: pd.DataFrame, file_name: str, user: str) -> int:
    """Replace sched.actual_tc_hourly for every (store, date) in df."""
    if df.empty:
        return 0
    now = _now_vn()
    with engine.begin() as conn:
        for (s, d), _ in df.groupby(["store_id", "date"]):
            conn.execute(text("DELETE FROM sched.actual_tc_hourly WHERE StoreCode = :s AND BusinessDate = :d"), {"s": s, "d": d})
        conn.execute(text("INSERT INTO sched.actual_tc_hourly (StoreCode, BusinessDate, Hour, Tc, Cups, Food, FileName, LoadedAt, LoadedBy) "
                          "VALUES (:s, :d, :h, :t, :c, :fo, :f, :at, :u)"),
                     [{"s": r.store_id, "d": r.date, "h": int(r.hour), "t": round(float(r.tc), 1), "c": _opt(getattr(r, "cups", None)), "fo": _opt(getattr(r, "food", None)), "f": file_name[:260], "at": now, "u": user}
                      for r in df.itertuples(index=False)])
        _bump(conn, user, f"actual_tc {len(df)} rows")
    return len(df)


def save_actual_roster(engine: Engine, df: pd.DataFrame, file_name: str, user: str) -> int:
    """Replace sched.actual_roster for every (source, store, date) in df."""
    if df.empty:
        return 0
    now = _now_vn()
    with engine.begin() as conn:
        for (src, s, d), _ in df.groupby(["source", "store_id", "date"]):
            conn.execute(text("DELETE FROM sched.actual_roster WHERE Source = :src AND StoreCode = :s AND WorkDate = :d"),
                         {"src": src, "s": s, "d": d})
        conn.execute(text("INSERT INTO sched.actual_roster (Source, StoreCode, WorkDate, EmployeeId, EmployeeName, DayType, StartTime, "
                          "EndTime, ShiftCode, FileName, LoadedAt, LoadedBy) VALUES (:src, :s, :d, :e, :n, :dt, :st, :en, :c, :f, :at, :u)"),
                     [{"src": r.source, "s": r.store_id, "d": r.date, "e": r.employee_id, "n": (r.name or None),
                       "dt": r.day_type, "st": _time(r.start_min), "en": _time(r.end_min), "c": r.shift_code,
                       "f": file_name[:260], "at": now, "u": user} for r in df.itertuples(index=False)])
        _bump(conn, user, f"actual_roster {len(df)} rows")
    return len(df)


def _bump(conn, user: str, detail: str) -> None:
    v = int(conn.execute(text("SELECT ISNULL(MAX(DataVersion), 0) + 1 FROM sched.meta_build")).scalar())
    conn.execute(text("INSERT INTO sched.meta_build (Component, DataVersion, BuiltAt, BuiltBy, Detail) VALUES ('inputs', :v, :t, :u, :d)"),
                 {"v": v, "t": _now_vn(), "u": user, "d": detail})


def fetch_actual_tc(engine: Engine, store: str, week_start: date) -> pd.DataFrame:
    with engine.connect() as conn:
        res = conn.execute(text("SELECT StoreCode, BusinessDate, Hour, Tc FROM sched.vw_actual_tc_hourly "
                                "WHERE StoreCode = :s AND BusinessDate BETWEEN :d0 AND :d1"),
                           {"s": store, "d0": week_start, "d1": week_start + timedelta(days=6)})
        rows = [(r[0], r[1], int(r[2]), float(r[3])) for r in res]
    return pd.DataFrame(rows, columns=TC_COLS)


def fetch_actual_roster(engine: Engine, store: str, week_start: date, source: str) -> pd.DataFrame:
    with engine.connect() as conn:
        res = conn.execute(text("SELECT Source, StoreCode, WorkDate, EmployeeId, EmployeeName, DayType, StartTime, EndTime, ShiftCode "
                                "FROM sched.vw_actual_roster WHERE Source = :src AND StoreCode = :s AND WorkDate BETWEEN :d0 AND :d1"),
                           {"src": source, "s": store, "d0": week_start, "d1": week_start + timedelta(days=6)})
        rows = []
        for r in res:
            st = None if r[6] is None else r[6].hour * 60 + r[6].minute
            en = None if r[7] is None else r[7].hour * 60 + r[7].minute
            if st is not None and en is not None and en <= st:
                en += DAY_MINUTES
            rows.append((r[0], r[1], r[2], r[3], r[4], r[5], st, en, r[8]))
    return pd.DataFrame(rows, columns=ROSTER_COLS)
