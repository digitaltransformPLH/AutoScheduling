"""Store baseline before the engine [DECISION 10-Dec-2026, Thanh]: CPCH = total drink cups sold / total attendance hours of the
latest 3 payroll periods (26th -> 25th) that end before the schedule week. Only days that have both cups and attendance count.
Shown beside the week CPCH and labor hours on the roster page (ScheduleWeeks.Baseline*)."""
from __future__ import annotations

from datetime import date

from sqlalchemy import Engine, text
from sqlalchemy.exc import DBAPIError

PERIODS = 3


def payroll_periods(week_start: date, n: int = PERIODS) -> list[tuple[date, date]]:
    """The n latest periods (start 26th of the previous month, end 25th) whose end is before week_start. Newest first."""
    y, m = week_start.year, week_start.month
    end = date(y, m, 25)
    if end >= week_start:                       # 25th of this month not finished yet
        m -= 1
        if m == 0:
            y, m = y - 1, 12
        end = date(y, m, 25)
    out: list[tuple[date, date]] = []
    for _ in range(n):
        py, pm = (end.year, end.month - 1) if end.month > 1 else (end.year - 1, 12)
        out.append((date(py, pm, 26), end))
        end = date(py, pm, 25)
    return out


_SQL = text("""
WITH a AS (SELECT WorkDate AS d, SUM(ActualHours) AS h FROM sched.actual_attendance
           WHERE StoreCode = :s AND WorkDate BETWEEN :d0 AND :d1 GROUP BY WorkDate),
     c AS (SELECT BusinessDate AS d, SUM(Cups) AS cups FROM sched.actual_cups_30min
           WHERE StoreCode = :s AND BusinessDate BETWEEN :d0 AND :d1 GROUP BY BusinessDate)
SELECT SUM(a.h), SUM(c.cups), COUNT(*), MIN(a.d), MAX(a.d) FROM a JOIN c ON c.d = a.d""")


def store_baseline(engine: Engine, store: str, week_start: date) -> dict:
    """-> {"BaselineCpch", "BaselineWeeklyHours", "BaselinePeriods"}; all None when there is nothing to compare."""
    none = {"BaselineCpch": None, "BaselineWeeklyHours": None, "BaselinePeriods": None}
    periods = payroll_periods(week_start)
    try:
        with engine.connect() as conn:
            row = conn.execute(_SQL, {"s": store, "d0": periods[-1][0], "d1": periods[0][1]}).first()
    except DBAPIError:
        return none
    if not row or not row[2] or not row[0] or float(row[0]) <= 0:
        return none
    hours, cups, days, d0, d1 = float(row[0]), float(row[1] or 0), int(row[2]), row[3], row[4]
    return {"BaselineCpch": round(cups / hours, 2), "BaselineWeeklyHours": round(hours / (days / 7.0), 1),
            "BaselinePeriods": f"{d0:%d/%m}–{d1:%d/%m} ({days} ngày)"}


__all__ = ["payroll_periods", "store_baseline"]
