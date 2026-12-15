"""Score one roster of a store-week on a demand (actual TC; forecast when no actual is loaded).

Every scenario (SM plan, attendance, engine) is scored by this one function, so the numbers are comparable:
required staff per 30-min slot = TC / tcph_target / 0.5 (rounded half up, at least min_staff) - the same rule the engine
plans with (spec 001: one 30-min grid). Actual TC is hourly (sched.actual_tc_hourly): it is spread over the two half
hours in proportion to the forecast (demand.slots.split_hourly). Every per-slot sum is multiplied by SLOT_H (hours).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

import pandas as pd

from ..config import SLOT_H, Config
from ..demand.slots import build_slot_demand, split_hourly
from ..issues import IssueLog
from ..models import Employee
from ..optimizer.preflight import build_templates
from ..optimizer.roster import Roster
from ..timeutil import DAY_MINUTES, WEEKDAYS, fmt_hhmm
from ..validation.skills import evaluate_skills

# (key, Vietnamese label, better = "low" / "high" / None) - order of the report columns
METRICS = [
    ("labor_hours", "Giờ công (Reg + Train)", "low"),
    ("nso_hours", "Giờ NSO", None),
    ("tc", "TC (nhu cầu dùng để chấm)", None),
    ("tcph", "TCPH tuần", None),
    ("tcph_in_band", "TCPH tuần trong khoảng target ±5%", "high"),
    ("days_in_band", "Số ngày TCPH trong khoảng", "high"),
    ("coverage_pct", "% giờ-người đủ người", "high"),
    ("gap_hours", "Giờ-người thiếu", "low"),
    ("peak_gap_hours", "Giờ-người thiếu giờ cao điểm", "low"),
    ("over_hours", "Giờ-người dư", "low"),
    ("no_mod_hours", "Giờ không có quản lý", "low"),
    ("open_close_short_days", "Ngày thiếu người mở/đóng cửa", "low"),
    ("violations", "Vi phạm quy định", "low"),
    ("skill_pct", "% giờ quầy bắt buộc có level 3", "high"),
    ("pt_spread_hours", "Chênh lệch giờ PT (max - min)", "low"),
    ("ft_hours", "Giờ FT/quản lý", None),
    ("pt_hours", "Giờ PT", None),
    ("unknown_employees", "Nhân viên không có trong danh sách", None),
]


@dataclass
class ScoreCard:
    scenario: str
    store_id: str
    week_start: date
    demand_basis: str                       # "TC thực tế" / "Forecast (chưa có TC thực tế)"
    week: dict = field(default_factory=dict)
    days: list[dict] = field(default_factory=list)
    violations: list[dict] = field(default_factory=list)
    gaps: list[dict] = field(default_factory=list)   # per hour with a staff gap or no MOD
    note: str = ""


def demand_from_tc(swi, tc: dict[tuple[date, int], float] | None, cfg: Config) -> pd.DataFrame:
    """Slot demand on `tc` {(date, hour): bills} (None = the week's forecast as planned)."""
    base = swi.demand.copy()
    if tc is not None:
        base["forecast_tc"] = split_hourly(base, tc, "forecast_tc")
    dem = build_slot_demand(base.drop(columns=["labor_hours", "labor_people", "required_staff", "required_manager", "is_peak_candidate"],
                                      errors="ignore"), swi.store, cfg)
    return dem


def build_roster(swi, shifts: list[tuple[str, date, int, int]], extra: dict[str, Employee], cfg: Config) -> tuple[Roster, int]:
    """Roster of `shifts` [(employee_id, date, start_min, end_min)] with the week's busy blocks; employees not in
    swi.employees come from `extra` (or a PT placeholder). -> (roster, number of unknown employees)."""
    emps = {e.employee_id: e for e in swi.employees}
    unknown = 0
    for eid, _, s, e in shifts:
        if eid in emps:
            continue
        if eid in extra:
            emps[eid] = extra[eid]
            continue
        unknown += 1
        emps[eid] = Employee(employee_id=eid, store_id=swi.store.store_id, name=f"{eid} (không có trong danh sách)",
                             position="Crew member", position_display="Crew Member",
                             employment_type="FT" if (e - s) >= cfg.ft_shift_hours * 60 else "PT", labor_group="Regular",
                             is_manager=False, manager_rank=None, can_act_as_manager=False,
                             is_fixed=(e - s) >= cfg.ft_shift_hours * 60, is_special_pt=False)
    r = Roster(list(emps.values()), swi.busy, swi.calendar, swi.week_start,
               build_templates(swi.calendar, swi.shift_codes, cfg, IssueLog()), cfg)
    for eid, d, s, e in sorted(shifts, key=lambda x: (x[1], x[2], x[0])):
        if (eid, d) not in r.shifts and d in r.dates:
            r.add(eid, d, s, e)
    r.invalidate()
    return r, unknown


def score_roster(scenario: str, swi, r: Roster, dem: pd.DataFrame, basis: str, cfg: Config,
                 unknown: int = 0, check_busy: bool = True) -> ScoreCard:
    store, cal = swi.store, swi.calendar
    sc = ScoreCard(scenario, store.store_id, swi.week_start, basis)
    req = {(d, int(h)): int(v) for d, h, v in zip(dem["date"], dem["slot"], dem["required_staff"], strict=True)}
    tcs = {(d, int(h)): float(v) for d, h, v in zip(dem["date"], dem["slot"], dem["forecast_tc"], strict=True)}
    ops = cal.operating_slots
    tot = dict.fromkeys(("tc", "labor_hours", "nso_hours", "req", "cov", "gap_hours", "peak_gap_hours", "over_hours",
                         "no_mod_hours", "open_close_short_days", "days_in_band"), 0.0)
    for d in r.open_dates:
        st = r.day_state(d)
        tc_d = sum(tcs.get((d, h), 0.0) for h in ops)
        lab = st.hours_tcph
        rq = cov = gap = pgap = over = nomod = 0
        for h in ops:
            need, have = req.get((d, h), 0), st.staff.get(h, 0)
            rq += need
            cov += min(need, have)
            g = max(0, need - have)
            gap += g
            if need > store.min_staff_per_slot:
                pgap += g
            over += max(0, have - need)
            mod = st.scheduled_manager(h) >= 1
            nomod += 0 if mod else 1
            if g or not mod:
                sc.gaps.append({"Ngày": d, "Thứ": WEEKDAYS[d.weekday()], "Giờ": fmt_hhmm(h), "TC": round(tcs.get((d, h), 0.0), 1),
                                "Cần": need, "Có": have, "Thiếu": g, "Có quản lý": "Có" if mod else "KHÔNG"})
        rq, cov, gap, pgap, over, nomod = (x * SLOT_H for x in (rq, cov, gap, pgap, over, nomod))      # slots -> hours
        short = (not store.is_24h) and (st.openers < store.open_staff or st.closers < store.close_staff)
        tcph = tc_d / lab if lab else None
        in_band = tcph is not None and store.tcph_floor - 1e-9 <= tcph <= store.tcph_ceiling + 1e-9
        sc.days.append({"Ngày": d, "Thứ": WEEKDAYS[d.weekday()], "TC": round(tc_d, 1), "Giờ công": lab, "Giờ NSO": st.hours_nso + st.hours_train,
                        "TCPH": None if tcph is None else round(tcph, 2), "Trong khoảng": "Có" if in_band else "Không",
                        "Cần (giờ-người)": rq, "Thiếu": gap, "Thiếu cao điểm": pgap, "Dư": over, "Giờ không quản lý": nomod,
                        "Mở cửa": st.openers, "Đóng cửa": st.closers})
        for k, v in (("tc", tc_d), ("labor_hours", lab), ("nso_hours", st.hours_nso + st.hours_train), ("req", rq), ("cov", cov), ("gap_hours", gap),
                     ("peak_gap_hours", pgap), ("over_hours", over), ("no_mod_hours", nomod),
                     ("open_close_short_days", int(short)), ("days_in_band", int(in_band))):
            tot[k] += v

    sc.violations = find_violations(r, cfg, check_busy)
    skills = evaluate_skills(r, swi.proficiency, IssueLog())
    pts = [e for e in r.emps.values() if not e.is_fixed and not e.is_special_pt and not e.is_borrowed]
    pt_hours = [r.weekly_hours(e.employee_id) for e in pts]
    worked = [s for s in r.all_shifts() if not s.is_paid_leave]
    wk_tcph = tot["tc"] / tot["labor_hours"] if tot["labor_hours"] else None
    sc.week = {
        "labor_hours": round(tot["labor_hours"], 1), "nso_hours": round(tot["nso_hours"], 1), "tc": round(tot["tc"], 1),
        "tcph": None if wk_tcph is None else round(wk_tcph, 2),
        "tcph_in_band": wk_tcph is not None and store.tcph_floor - 1e-9 <= wk_tcph <= store.tcph_ceiling + 1e-9,
        "days_in_band": int(tot["days_in_band"]),
        "coverage_pct": round(100.0 * tot["cov"] / tot["req"], 1) if tot["req"] else None,
        "gap_hours": round(tot["gap_hours"], 1), "peak_gap_hours": round(tot["peak_gap_hours"], 1), "over_hours": round(tot["over_hours"], 1),
        "no_mod_hours": round(tot["no_mod_hours"], 1), "open_close_short_days": int(tot["open_close_short_days"]),
        "violations": len(sc.violations),
        "skill_pct": None if skills.coverage_pct is None else round(skills.coverage_pct, 1),
        "pt_spread_hours": (max(pt_hours) - min(pt_hours)) if pt_hours else None,
        "ft_hours": round(sum(s.hours for s in worked if r.emps[s.employee_id].is_fixed), 1),
        "pt_hours": round(sum(s.hours for s in worked if not r.emps[s.employee_id].is_fixed), 1),
        "unknown_employees": unknown,
        "req_hours": round(tot["req"], 1),
    }
    return sc


def find_violations(r: Roster, cfg: Config, check_busy: bool = True) -> list[dict]:
    """Rules the engine enforces, checked on any roster: 48h / 6 days (FT, manager), PT 4-8h, busy, opening window."""
    out: list[dict] = []
    cal = r.cal

    def add(emp: Employee, d, rule: str, detail: str) -> None:
        out.append({"Nhân viên": emp.name, "Mã NV": emp.employee_id, "Ngày": d, "Quy định": rule, "Chi tiết": detail})

    for eid, emp in r.emps.items():
        shifts = [s for (e, _), s in r.shifts.items() if e == eid and not s.is_paid_leave]
        if not shifts or emp.is_borrowed:
            continue
        if emp.is_fixed:
            h = r.weekly_hours(eid)
            if h > cfg.ft_max_weekly_hours + 1e-9:
                add(emp, None, "Quá 48 giờ/tuần", f"{h:g} giờ")
            days = r.days_worked(eid) + len(r.al.get(eid, ())) + len(r.away.get(eid, {})) + sum(r.activity_all_day(eid, d) is not None for d in r.dates)
            if days > cfg.ft_work_days_per_week:
                add(emp, None, "Quá 6 ngày/tuần", f"{days} ngày")
        for s in shifts:
            # 15' tolerance: clock-in / clock-out times are never exactly on the hour
            if not emp.is_fixed and not emp.is_special_pt and not (cfg.pt_min_hours - 0.25 <= s.hours <= cfg.pt_max_hours + 0.25):
                add(emp, s.date, "Ca PT ngoài 4–8 giờ", f"{fmt_hhmm(s.start_min)}–{fmt_hhmm(s.end_min)} ({s.hours:g}h)")
            if check_busy and r.busy_conflict(eid, s.date, s.start_min, s.end_min):
                add(emp, s.date, "Trùng lịch bận", f"{fmt_hhmm(s.start_min)}–{fmt_hhmm(s.end_min)}")
            if not cal.store.is_24h and (s.start_min < cal.setup_start - 15 or min(s.end_min, 2 * DAY_MINUTES) > cal.clean_end + 15):
                add(emp, s.date, "Ngoài giờ mở cửa (kể cả setup/dọn)", f"{fmt_hhmm(s.start_min)}–{fmt_hhmm(s.end_min)}")
    return out
