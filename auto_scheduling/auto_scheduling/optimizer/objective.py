"""Objective (SPEC 6.3), band-first by default [DECISION 12-Nov-2026].

score = 1e8*tcph_out_of_band**2 + 1e6*manager_gap**2 + 1e5*skill_gap_lv1 + 3e4*skill_gap_lv2
      + 1e4*close_gap + 1e4*dist_to_band_center**2 + 1e3*staff_gap**2 + 1e3*overtime**2
      + 250*evening_gap + 25*overstaff + 25*daypart_imbalance
      + 10*unused_available + 2*short_pt_shifts

skill_gap_lv1 / lv2 = mandatory station-hours without a level-3 person (optimizer.skill) [DECISION 03-Dec-2026]:
below the band and MOD, and `delta` drops a skill gain bought with a worse band or with more people than required.

Daily terms are computed per date from a `DayState`; weekly terms (overtime, unused
available staff) are added once by `week_score`.

Coverage first + CPCH range [DECISION 18-Dec-2026, Thanh]: with CPCH, 1e10*cpch_out_of_range**2 keeps the daily CPCH inside
Config [cpch_min, cpch_max] (8-10, every store) above every coverage term; the store band (target +-5%) is off in coverage first
(weight 0 since 18-Dec-2026: it kept stores with target 10 short at lunch, e.g. 2030 Monday 12:00 9/5).

30-min grid [DECISION 09-Dec-2026, spec 001 R-17]: every per-slot sum is multiplied by SLOT_H, so the terms are in
people-hours / hours as before (1 person missing for 1 hour = 1, not 2) and the weights keep their meaning.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import date

from ..config import SLOT_H
from .roster import DayDemand, DayState, Roster
from .skill import SkillScorer

# trainee_gap [DECISION 24-Dec-2026, Thanh]: per hour of a Training employee in a slot that stays short of people. Below gap_lin, so
# a trainee still fills a gap nobody else can, but an experienced employee is worth more there.
BAND_FIRST = {"band": 1e8, "manager_gap": 1e6, "skill_lv1": 1e5, "skill_lv2": 3e4, "close_gap": 1e4, "center": 1e4,
              "staff_gap": 1e3, "overtime": 1e3, "evening_gap": 250, "overstaff": 25, "imbalance": 25, "unused": 10,
              "short_pt": 2, "trainee_gap": 250}
# Coverage first [DECISION 18-Dec-2026, Thanh]: one flat rule for every slot, no peak / off-peak, no squares:
# 1 person missing costs as much as 3 spare people (gap_lin = 3 x over_lin, per people-hour vs the required headcount;
# 1:3 chosen over 1:2 on the 9 pilot stores, week 21-Dec-2026: -22 gap hours, +23 spare hours).
# The older coverage terms (staff_gap^2, peak_gap, evening_gap, imbalance, overstaff, excess_sq) are 0 here, kept in BAND_FIRST.
COVERAGE_FIRST = {"band": 0, "manager_gap": 1e8, "skill_lv1": 1e5, "skill_lv2": 3e4, "close_gap": 1e6, "center": 0,
                  "staff_gap": 0, "overtime": 1e3, "evening_gap": 0, "overstaff": 0, "imbalance": 0, "unused": 10,
                  "short_pt": 2, "peak_gap": 0, "range": 1e10, "gap_lin": 3e4, "over_lin": 1e4, "trainee_gap": 1e4}


def weights(priority: str) -> dict[str, float]:
    w = dict(COVERAGE_FIRST if priority == "coverage_first" else BAND_FIRST)
    # [DECISION 14-Dec-2026, Thanh] per-slot squared excess over the required headcount, so 6 spare people in one slot cost more
    # than 1 spare in six slots. Default 10 (back-test 26 store-weeks: spread of spare people -19%, no extra gap); env 0 = off
    w["excess_sq"] = float(os.environ.get("SCHED_EXCESS_SQ") or (0 if priority == "coverage_first" else 10))
    # flat coverage rule: env SCHED_GAP_OVER_RATIO = how many spare people one missing person is worth (default 3)
    if priority == "coverage_first" and os.environ.get("SCHED_GAP_OVER_RATIO"):
        w["gap_lin"] = w["over_lin"] * float(os.environ["SCHED_GAP_OVER_RATIO"])
    return w


@dataclass
class DayScore:
    tcph: float | None
    tcph_out_of_band: float
    dist_center: float
    manager_gap: float          # hours without MOD
    staff_gap: float            # people-hours below required
    peak_gap: float
    evening_gap: float
    overstaff: float            # people-hours above labor_people
    open_gap: int
    close_gap: int
    imbalance: float
    short_pt: int
    total: float
    excess: float = 0.0         # people-hours above the required headcount
    skill: float = 0.0          # weighted skill term (already in total)
    excess_sq: float = 0.0      # sum of (people above required)^2 x SLOT_H
    trainee_gap: float = 0.0    # hours of Training people in slots below the required headcount
    out_of_range: float = 0.0   # CPCH distance outside Config [cpch_min, cpch_max] (coverage first)


def day_score(dem: DayDemand, st: DayState, store, w: dict[str, float], evening_from: int,
              skill: SkillScorer | None = None, prod_range: tuple[float, float] | None = None) -> DayScore:
    hours_tcph = st.hours_tcph
    target, ceiling = store.prod_floor, store.prod_ceiling
    volume = dem.volume
    if hours_tcph > 0:
        tcph = volume / hours_tcph
        out = max(0.0, target - tcph, tcph - ceiling)
        center = abs(tcph - (target + ceiling) / 2)
    else:
        tcph, out, center = None, ceiling, ceiling     # no labor at all: far outside the band
    mg = sg = pg = eg = excess = tg = 0
    over = 0.0
    esq = 0.0
    m_req = m_cov = e_req = e_cov = 0
    for h in dem.slots:
        req, lab = dem.required[h], dem.labor[h]
        sch = st.staff.get(h, 0)
        gap = max(0, req - sch)
        sg += gap
        if gap:
            tg += st.trainees.get(h, 0)
        excess += max(0, sch - req)
        esq += max(0, sch - req) ** 2
        if h in dem.peak:
            pg += gap
        if h >= evening_from:
            eg += gap
            e_req += req
            e_cov += min(sch, req)
        else:
            m_req += req
            m_cov += min(sch, req)
        over += max(0.0, sch - lab)
        if st.scheduled_manager(h) < 1:
            mg += 1
    # slot counts -> people-hours / hours
    sg, pg, eg, excess, mg, over = sg * SLOT_H, pg * SLOT_H, eg * SLOT_H, excess * SLOT_H, mg * SLOT_H, over * SLOT_H
    tg *= SLOT_H
    m_ratio = m_cov / m_req if m_req else 1.0
    e_ratio = e_cov / e_req if e_req else 1.0
    esq *= SLOT_H
    imbalance = max(0.0, (m_ratio - e_ratio - 0.05) * 100)
    open_gap = max(0, store.open_staff - st.openers) if not store.is_24h else 0
    close_gap = max(0, store.close_staff - st.closers) if not store.is_24h else 0
    rout = max(0.0, prod_range[0] - tcph, tcph - prod_range[1]) if prod_range is not None and tcph is not None else 0.0
    lv1, lv2 = skill.day(dem, st) if skill is not None else (0, 0)
    sk = w["skill_lv1"] * lv1 + w["skill_lv2"] * lv2
    total = (sk + w["band"] * out ** 2 + w["manager_gap"] * mg ** 2 + w["close_gap"] * (close_gap + open_gap)
             + w["center"] * center ** 2 + w["staff_gap"] * sg ** 2 + w.get("peak_gap", 0) * pg ** 2
             + w["evening_gap"] * eg + w["overstaff"] * over + w["imbalance"] * imbalance + w["short_pt"] * st.short_pt
             + w.get("excess_sq", 0) * esq + w.get("range", 0) * rout ** 2
             + w.get("gap_lin", 0) * sg + w.get("over_lin", 0) * excess
             + w.get("trainee_gap", 0) * tg)
    return DayScore(tcph, out, center, mg, sg, pg, eg, over, open_gap, close_gap, imbalance, st.short_pt, total, excess, sk, esq,
                    tg, rout)


class Objective:
    def __init__(self, roster: Roster, demand: dict[date, DayDemand], priority: str = "band_first",
                 skill: SkillScorer | None = None):
        self.r = roster
        self.demand = demand
        self.w = weights(priority)
        self.skill = skill
        cfg = roster.cfg
        # CPCH range of coverage first (weight "range" only in COVERAGE_FIRST)
        self.prod_range = ((cfg.cpch_min, cfg.cpch_max) if roster.store.uses_cpch and self.w.get("range")
                           and getattr(cfg, "cpch_min", None) is not None else None)
        ops = roster.cal.operating_slots
        self.evening_from = ops[len(ops) // 2] if ops else 12 * 60

    def day(self, d: date, extra=None, without=None) -> DayScore:
        st = self.r.day_state(d, extra, without)
        if not extra and not without:                  # the roster's cached state of d: score memoised on it
            if st.score is None or st.score[0] is not self:
                st.score = (self, day_score(self.demand[d], st, self.r.store, self.w, self.evening_from, self.skill, self.prod_range))
            return st.score[1]
        return day_score(self.demand[d], st, self.r.store, self.w, self.evening_from, self.skill, self.prod_range)

    def weekly_terms(self) -> float:
        r, cfg = self.r, self.r.cfg
        overtime = sum(max(0.0, r.weekly_hours(e) - cfg.ft_max_weekly_hours) for e, emp in r.emps.items() if emp.is_fixed)
        unused = 0
        for e, emp in r.emps.items():
            if not emp.is_fixed and r.weekly_hours(e) == 0 and any(r.available_templates(e, d) for d in r.open_dates):
                unused += 1
        return self.w["overtime"] * overtime ** 2 + self.w["unused"] * unused

    def week(self) -> float:
        return sum(self.day(d).total for d in self.r.open_dates) + self.weekly_terms()

    def delta(self, d: date, extra=None, without=None) -> float:
        """Change of the daily score of `d` if `extra` were added and `without` removed.
        Band first: a skill gain does not count when the move worsens the TCPH band or puts more people on the floor
        than required (skill decides who works, not how many)."""
        old, new = self.day(d), self.day(d, extra, without)
        dd = new.total - old.total
        if new.skill < old.skill and (new.tcph_out_of_band > old.tcph_out_of_band + 1e-9 or new.excess > old.excess):
            dd += old.skill - new.skill
        return dd

    def skill_delta(self, d: date, extra=None, without=None) -> float:
        """Change of the weighted skill term only (0 without a chart)."""
        if self.skill is None:
            return 0.0
        dem, w = self.demand[d], self.w
        a1, a2 = self.skill.day(dem, self.r.day_state(d, extra, without))
        b1, b2 = self.skill.day(dem, self.r.day_state(d))
        return (w["skill_lv1"] * a1 + w["skill_lv2"] * a2) - (w["skill_lv1"] * b1 + w["skill_lv2"] * b2)
