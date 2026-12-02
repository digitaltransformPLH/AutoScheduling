"""Payroll attendance (bảng chấm công HR, one row per employee per day) -> sched.actual_attendance [DECISION 01-Dec-2026].

Used for the full COL (cost of labor): SAP 641170* split into PT (1170 / PT paid hours), meals (1210 / meal days) and
FT / managers (the rest / FT paid days), plus the actual daily COL (sched.vw_actual_labor_cost_daily).

Expected headers (HR export, any order): Mã nhân viên, Tên Nhân viên, Phòng Ban ("PLH | 2184 | ..." or "PLH | 2184_3P | ...",
_3P = PT hired through a 3rd party), Cost Center, Vị trí, Ngày, Ngày lễ, Mã ca, Số giờ trong ca, Giờ bắt đầu / kết thúc thực tế 1..3,
Giờ công thực tế, Công hưởng lương, Giờ công hưởng lương, Nghỉ hưởng lương (Giờ), Giờ công đêm, Ngày công ăn ca, OT1..OT6.
The actual in / out times also go to sched.actual_roster (source ATTENDANCE) for the back-test.
"""
from __future__ import annotations

import re
from datetime import date
from pathlib import Path

import pandas as pd
from sqlalchemy import Engine, text

from ..inputs.loaders import norm_id
from ..timeutil import DAY_MINUTES
from .actuals import DAY_OFF, DAY_WORK, ROSTER_COLS, LoadReport, _bump, _date, _minutes, _now_vn, _read_any, _time, _with_header

PAY_ALIASES = {
    "emp": ("ma nhan vien", "ma nv"),
    "name": ("ten nhan vien",),
    "dept": ("phong ban",),
    "cost_center": ("cost center",),
    "position": ("vi tri",),
    "date": ("ngay",),
    "holiday": ("ngay le",),
    "shift_code": ("ma ca",),
    "shift_hours": ("so gio trong ca",),
    "in1": ("gio bat dau thuc te 1",), "out1": ("gio ket thuc thuc te 1",),
    "in2": ("gio bat dau thuc te 2",), "out2": ("gio ket thuc thuc te 2",),
    "in3": ("gio bat dau thuc te 3",), "out3": ("gio ket thuc thuc te 3",),
    "actual_hours": ("gio cong thuc te",),
    "paid_days": ("cong huong luong",),
    "paid_hours": ("gio cong huong luong",),
    "leave_hours": ("nghi huong luong gio",),
    "night_hours": ("gio cong dem",),
    "meal_days": ("ngay cong an ca",),
    **{f"ot{i}": (f"ot{i}",) for i in range(1, 7)},
}
REQUIRED = ("emp", "date", "dept", "paid_days", "paid_hours", "meal_days")
ATT_COLS = ["store_id", "date", "employee_id", "name", "position", "department", "is_pt", "shift_code", "shift_hours",
            "start_min", "end_min", "actual_hours", "paid_days", "paid_hours", "leave_hours", "night_hours", "ot_hours",
            "meal_days", "is_holiday"]


def _num(v) -> float:
    if v is None or (isinstance(v, float) and v != v) or str(v).strip() == "":
        return 0.0
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def store_of(dept, cost_center) -> str:
    """'PLH | 2184_3P | HCM - Celadon' -> 2184; else cost center 0002184001 -> 2184."""
    m = re.search(r"\|\s*(\d{3,5})(?:_\w+)?\s*\|", str(dept or ""))
    if m:
        return m.group(1)
    cc = norm_id(cost_center).lstrip("0")
    return cc[:-3] if len(cc) > 3 else ""


def is_pt_dept(dept) -> bool:
    return "_3P" in str(dept or "").upper()


def read_attendance_pay(path: str | Path) -> tuple[pd.DataFrame, pd.DataFrame, LoadReport]:
    """-> (attendance frame ATT_COLS, roster frame ROSTER_COLS for sched.actual_roster, report)."""
    rep = LoadReport(str(path))
    df = _with_header(_read_any(path), PAY_ALIASES, REQUIRED)
    rows, roster = [], []
    for r in df.itertuples(index=False):
        g = r._asdict()
        e, d = norm_id(g.get("emp")), _date(g.get("date"))
        if not e or d is None:
            continue
        s = store_of(g.get("dept"), g.get("cost_center"))
        if not s:
            rep.warnings.append(f"{e} {d:%d/%m}: không đọc được mã store từ Phòng Ban / Cost Center")
            continue
        segs = [(_minutes(g.get(f"in{i}")), _minutes(g.get(f"out{i}"))) for i in (1, 2, 3)]
        segs = [(a, b if b > a else b + DAY_MINUTES) for a, b in segs if a is not None and b is not None]
        start = min(a for a, _ in segs) if segs else None
        end = max(b for _, b in segs) if segs else None
        code = None if g.get("shift_code") is None or str(g.get("shift_code")).strip() in ("", "nan") else str(g["shift_code"]).strip()
        actual = _num(g.get("actual_hours"))
        name = None if g.get("name") is None else str(g["name"]).strip()
        rows.append((s, d, e, name, None if g.get("position") is None else str(g["position"]).strip(),
                     None if g.get("dept") is None else str(g["dept"]).strip(), is_pt_dept(g.get("dept")), code,
                     _num(g.get("shift_hours")), start, end, actual, _num(g.get("paid_days")), _num(g.get("paid_hours")),
                     _num(g.get("leave_hours")), _num(g.get("night_hours")), sum(_num(g.get(f"ot{i}")) for i in range(1, 7)),
                     _num(g.get("meal_days")), str(g.get("holiday") or "").strip().upper() == "X"))
        if start is not None and end is not None and actual > 0:
            roster.append(("ATTENDANCE", s, d, e, name, DAY_WORK, start, end, code or ""))
        elif code and code.upper() == "OFF":
            roster.append(("ATTENDANCE", s, d, e, name, DAY_OFF, None, None, "OFF"))
    out = pd.DataFrame(rows, columns=ATT_COLS).drop_duplicates(["store_id", "date", "employee_id"], keep="last")
    ros = pd.DataFrame(roster, columns=ROSTER_COLS).drop_duplicates(["source", "store_id", "date", "employee_id"], keep="last")
    rep.rows, rep.stores, rep.dates = len(out), set(out["store_id"]), set(out["date"])
    return out, ros, rep


def is_adjustment(file_name: str) -> bool:
    """'..._10.2026_ADJ.xlsx' = corrections of some employee-days only."""
    return bool(re.search(r"(?i)[_\s-]adj\b", Path(file_name).stem))


def save_attendance(engine: Engine, df: pd.DataFrame, file_name: str, user: str, keys_only: bool | None = None) -> int:
    """Write sched.actual_attendance: a monthly file replaces every (store, date range) it covers; an adjustment file
    (keys_only, default: '_ADJ' in the name) replaces only its own (store, date, employee) rows."""
    if df.empty:
        return 0
    keys_only = is_adjustment(file_name) if keys_only is None else keys_only
    now = _now_vn()
    with engine.begin() as conn:
        if keys_only:
            conn.execute(text("DELETE FROM sched.actual_attendance WHERE StoreCode = :s AND WorkDate = :d AND EmployeeId = :e"),
                         [{"s": r.store_id, "d": r.date, "e": r.employee_id} for r in df.itertuples(index=False)])
        for s, g in ([] if keys_only else df.groupby("store_id")):
            conn.execute(text("DELETE FROM sched.actual_attendance WHERE StoreCode = :s AND WorkDate BETWEEN :d0 AND :d1"),
                         {"s": s, "d0": g["date"].min(), "d1": g["date"].max()})
        conn.execute(text(
            "INSERT INTO sched.actual_attendance (StoreCode, WorkDate, EmployeeId, EmployeeName, Position, Department, IsPt, ShiftCode, "
            "ShiftHours, ActualStart, ActualEnd, ActualHours, PaidDays, PaidHours, PaidLeaveHours, NightHours, OtHours, MealDays, IsHoliday, "
            "SourceFile, LoadedAt, LoadedBy) VALUES (:s, :d, :e, :n, :p, :dp, :pt, :c, :sh, :st, :en, :ah, :pd, :ph, :lh, :nh, :ot, :md, "
            ":hol, :f, :at, :u)"),
            [{"s": r.store_id, "d": r.date, "e": r.employee_id, "n": r.name, "p": (r.position or "")[:100] or None,
              "dp": (r.department or "")[:200] or None, "pt": bool(r.is_pt), "c": (r.shift_code or "")[:10] or None,
              "sh": round(r.shift_hours, 2), "st": _time(r.start_min), "en": _time(r.end_min), "ah": round(r.actual_hours, 2),
              "pd": round(r.paid_days, 3), "ph": round(r.paid_hours, 2), "lh": round(r.leave_hours, 2), "nh": round(r.night_hours, 2),
              "ot": round(r.ot_hours, 2), "md": round(r.meal_days, 2), "hol": bool(r.is_holiday), "f": file_name[:260], "at": now,
              "u": user} for r in df.itertuples(index=False)])
        _bump(conn, user, f"actual_attendance {len(df)} rows")
    return len(df)


def payroll_period(month: str) -> tuple[date, date]:
    """'2026-11' -> kỳ lương 26/10/2026 - 25/11/2026."""
    y, m = (int(x) for x in month.split("-"))
    end = date(y, m, 25)
    start = date(y - 1, 12, 26) if m == 1 else date(y, m - 1, 26)
    return start, end


def period_of(d: date) -> str:
    """Payroll period (YYYY-MM of its 25th) holding date d."""
    y, m = (d.year, d.month) if d.day <= 25 else ((d.year + 1, 1) if d.month == 12 else (d.year, d.month + 1))
    return f"{y:04d}-{m:02d}"


def attendance_totals(engine: Engine, stores: list[str], month: str | None) -> dict[str, dict]:
    """store -> paid FT days / PT hours / meal days of a payroll period (given, else the latest period of the store)."""
    out: dict[str, dict] = {}
    with engine.connect() as conn:
        for s in stores:
            if month:
                per = month
            else:
                last = conn.execute(text("SELECT MAX(WorkDate) FROM sched.actual_attendance WHERE StoreCode = :s"), {"s": s}).scalar()
                if last is None:
                    continue
                per = period_of(pd.Timestamp(last).date())
            d0, d1 = payroll_period(per)
            r = conn.execute(text(
                "SELECT SUM(CASE WHEN IsPt = 0 THEN PaidDays ELSE 0 END), SUM(CASE WHEN IsPt = 1 THEN PaidHours ELSE 0 END), "
                "SUM(MealDays), COUNT(DISTINCT WorkDate), COUNT(DISTINCT CASE WHEN IsPt = 0 THEN EmployeeId END), "
                "COUNT(DISTINCT CASE WHEN IsPt = 1 THEN EmployeeId END), SUM(PaidHours) "
                "FROM sched.actual_attendance WHERE StoreCode = :s AND WorkDate BETWEEN :d0 AND :d1"), {"s": s, "d0": d0, "d1": d1}).one()
            if not r[3]:
                continue
            out[s] = {"period": per, "start": d0, "end": d1, "ft_days": float(r[0] or 0), "pt_hours": float(r[1] or 0),
                      "meal_days": float(r[2] or 0), "days": int(r[3]), "ft_n": int(r[4] or 0), "pt_n": int(r[5] or 0),
                      "paid_hours": float(r[6] or 0)}
    return out
