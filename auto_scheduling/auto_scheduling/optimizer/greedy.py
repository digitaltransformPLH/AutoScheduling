"""Greedy optimizer v0 (SPEC 6.4), band-first [DECISION 12-Nov-2026], skill after MOD [DECISION 03-Dec-2026].

Steps (numbers follow 6.4; busy / AL / secondment days are fixed before step 1 by Roster):
 1  weekly OFF days (managers first, lowest-demand days, max 1 manager OFF/day, forced OFF from busy; AL never on the OFF)
 2  lock manager open + close shifts (H10), MOD gap-fill (4.4), pair Training managers (H12); among valid managers the
    one who fills a station without a level-3 person is picked first (optimizer.skill)
 S  skill fill: FT / PT with the best level (3 > 2 > 1) on the mandatory stations still below level 3, only within the
    required headcount and never worsening the TCPH band; these shifts are locked (skipped without a Proficiency Chart)
 3  remaining fixed (FT / manager / Barista Trainer) 8h shifts on the best window
 4  open / close headcount with PT (H09)
 5  PT gap fill: new shift for the lowest-hour PT first (with a chart: the PT that closes a skill gap first), then
    extend existing PT shifts (objective-gated => band-first)
 6-7  efficiency / balance pass on non-locked PT: shorten, remove, move, extend; accept when the objective improves,
      never below the H09 / H11 / H13 floors
 7b   rebalance [DECISION 11-Dec-2026]: with the PT in place, move whole non-locked shifts (FT window, PT to any coded
      window) from people-hours above the need to slots below it, same hours; repeat with step 7 until nothing improves
 8-9  daily + weekly TCPH band report
 10 evening repair is part of the objective (S08 terms) and of steps 5 / 7
 11 weekly PT fairness swaps (S07), never one that opens a skill gap
 12 hard repair: >= min_staff every slot (H13)
 13 special PT (NSO) 4h shifts toward 5 days / 20h (S09)
    Training [DECISION 24-Dec-2026]: normal FT / PT in every step, but last in line for open / close / floor shifts and
    for slots that stay short, and step 7b swaps their window with an experienced colleague when they stand in a short slot;
    before step 11 a Training PT takes over shifts of other PT up to the average PT hours, never in a short slot
 14 validation runs in `validation.rules` after this module

30-min grid [DECISION 09-Dec-2026, spec 001 R-17]: demand, coverage and every step work on 30-min slots keyed by start
minute; a shift covers exactly its half hours, so the 13-Nov-2026 `presence` tie-break (60-min hand-over) is gone.
"""
from __future__ import annotations


from collections import defaultdict
from datetime import date

from ..config import SLOT_H, SLOT_MINUTES, Config
from ..issues import IssueLog
from ..models import Employee
from ..timeutil import WEEKDAYS, slot_ranges
from .objective import Objective
from .preflight import FIXED, PT, SPECIAL, Template, TemplateSet
from .roster import DayDemand, DayState, Roster
from .skill import SkillScorer


def build_day_demand(swi) -> dict[date, DayDemand]:
    peaks: dict[date, set[int]] = defaultdict(set)
    for w in swi.peak_windows:
        peaks[w.date].update(range(w.start_min, w.end_min, SLOT_MINUTES))
    daily = swi.daily.set_index("date")
    out: dict[date, DayDemand] = {}
    for d, g in swi.demand.groupby("date"):
        g = g.sort_values("slot")
        people = g["labor_people"] if "labor_people" in g.columns else g["labor_hours"] / SLOT_H
        out[d] = DayDemand(
            date=d, slots=[int(h) for h in g["slot"]],
            required={int(h): int(v) for h, v in zip(g["slot"], g["required_staff"])},
            labor={int(h): float(v) for h, v in zip(g["slot"], people)},
            peak=peaks.get(d, set()), adtc=float(daily.loc[d, "adtc"]),
            volume=float(daily.loc[d, "volume"]) if "volume" in daily.columns else float(daily.loc[d, "adtc"]),
            band_min_hours=float(daily.loc[d, "band_min_hours"]), band_max_hours=float(daily.loc[d, "band_max_hours"]),
        )
    return out


class GreedyScheduler:
    def __init__(self, swi, templates: TemplateSet, cfg: Config, issues: IssueLog):
        self.swi = swi
        self.cfg = cfg
        self.issues = issues
        self.cal = swi.calendar
        self.store = swi.store
        self.r = Roster(swi.employees, swi.busy, swi.calendar, swi.week_start, templates, cfg, prev_night=swi.prev_night)
        self.demand = build_day_demand(swi)
        self.skill = SkillScorer.for_store(swi.employees, getattr(swi, "proficiency", None))
        self.obj = Objective(self.r, self.demand, cfg.cpch_priority if self.store.uses_cpch else cfg.tcph_priority, self.skill)
        self.ops = self.cal.operating_slots
        self.templates = templates

    # ------------------------------------------------------------------ helpers
    def _emps(self, pred) -> list[Employee]:
        return [e for e in self.r.emps.values() if pred(e)]

    def managers(self) -> list[Employee]:
        return self._emps(lambda e: e.counts_as_mod)

    def trainers(self) -> list[Employee]:
        return self._emps(lambda e: e.can_act_as_manager and e.labor_group != "Training")

    def regular_pt(self) -> list[Employee]:
        return self._emps(lambda e: not e.is_fixed and not e.is_special_pt)

    def special_pt(self) -> list[Employee]:
        return self._emps(lambda e: e.is_special_pt)

    def special_has_room(self, emp: Employee) -> bool:
        """H06: NSO PT take one more 4h shift only while under special_pt_weekly_max (20h)."""
        return self.r.weekly_hours(emp.employee_id) + self.cfg.special_pt_hours <= self.cfg.special_pt_weekly_max + 1e-9

    def by_hours(self, emps: list[Employee]) -> list[Employee]:
        return sorted(emps, key=lambda e: (self.r.weekly_hours(e.employee_id), e.employee_id))

    def experienced_first(self, emps: list[Employee]) -> list[Employee]:
        """Same order, Training people last."""
        return sorted(emps, key=lambda e: e.is_trainee)

    def _trainee_gap(self, d: date, extra=None, without=None) -> float:
        """Change of the hours of Training people in short-staffed slots."""
        return self.obj.day(d, extra, without).trainee_gap - self.obj.day(d).trainee_gap

    def covered(self, t: Template) -> list[int]:
        """Operating slots of the shift's start date (slot start minutes)."""
        return [h for off, h in self.cal.covered_slots(t.start_min, t.end_min) if off == 0]

    @staticmethod
    def _better(delta: float, best) -> bool:
        """best = (delta, ...): strictly lower delta wins (ties keep the first candidate, deterministic order)."""
        return best is None or delta < best[0] - 1e-6

    def _skill_gain(self, d: date, eid: str, s: int, e: int) -> float:
        """Drop of the weighted skill term if eid worked s-e on d (0 without a chart)."""
        return -self.obj.skill_delta(d, [self.r.make_shift(eid, d, s, e)]) if self.skill is not None else 0.0

    def _pick_manager(self, d: date, s: int, e: int, order: str) -> str | None:
        """S06: SM -> ASM -> SS (tie: fewer weekly hours); Barista Trainer only when no manager can.
        With a Proficiency Chart the manager who fills a station without a level-3 person comes first."""
        cands = [m for m in self.managers() if self.r.available(m.employee_id, d, s, e)]
        if cands:
            def key(m: Employee) -> tuple:
                rank, hours = m.manager_rank or 9, self.r.weekly_hours(m.employee_id)
                tie = (rank, hours) if order == "rank" else (hours, rank)
                return (-self._skill_gain(d, m.employee_id, s, e), *tie, m.employee_id)

            return min(cands, key=key).employee_id
        bts = [t for t in self.trainers() if self.r.available(t.employee_id, d, s, e)]
        if bts:
            return min(bts, key=lambda t: (-self._skill_gain(d, t.employee_id, s, e), self.r.weekly_hours(t.employee_id),
                                           t.employee_id)).employee_id
        return None

    def _hard_ok(self, old: DayState, new: DayState) -> bool:
        """Never go below the H13 / H11 / H09 floors (or below the current level if already under)."""
        st = self.store
        for h in self.ops:
            if new.staff.get(h, 0) < min(st.min_staff_per_slot, old.staff.get(h, 0)):
                return False
            if new.scheduled_manager(h) < min(1, old.scheduled_manager(h)):
                return False
        if not st.is_24h:
            if new.openers < min(st.open_staff, old.openers) or new.closers < min(st.close_staff, old.closers):
                return False
        return True

    # ------------------------------------------------------------------ run
    def run(self) -> Roster:
        self.step1_off_days()
        self.step2_manager_open_close()
        self.step_skill_fill()
        self.step3_fixed_windows()
        self.step4_pt_open_close()
        self.step5_pt_gap_fill()
        self.step7_efficiency_pass()
        self.step8_rebalance()
        self.step9_band_report()
        self.trainee_share()
        self.step11_pt_fairness()
        self.step12_floor_repair()
        self.step13_special_pt()
        self.report_unfilled_gaps()
        self.r.invalidate()
        return self.r

    # ------------------------------------------------------------------ step 1
    def step1_off_days(self) -> None:
        """OFF on the day where fixed labor exceeds the TCPH band the most (band-first), tie -> lowest
        demand; managers first and at most 1 manager OFF per day (S04); forced OFF from busy blocks."""
        r = self.r
        h8 = self.cfg.ft_shift_hours
        adtc = {d: self.demand[d].adtc for d in r.open_dates}
        band_max = {d: self.demand[d].band_max_hours for d in r.open_dates}
        n_off: dict[date, int] = defaultdict(int)
        mgr_off: dict[date, int] = defaultdict(int)
        cap_off: dict[date, int] = defaultdict(int)         # OFF of anyone who can act as manager (Barista Trainer too)
        # a window over 16h needs a third manager-capable shift (MOD_FILL, H11): don't take two of them OFF the same day
        long_window = not self.store.is_24h and self.cal.clean_end - self.cal.setup_start > 16 * 60
        closed = [d for d in r.dates if d not in r.open_dates]
        # borrowed employees (secondment in) keep their weekly OFF at the home store: no OFF here
        fixed = sorted(self._emps(lambda e: e.is_fixed and not e.is_borrowed),
                       key=lambda e: (0 if e.counts_as_mod else 1 if e.can_act_as_manager else 2, e.manager_rank or 9, e.employee_id))
        # projected fixed labor per day while OFF days are still unassigned (everyone not on AL / away works)
        fixed_hours = {d: h8 * sum(1 for e in fixed if not r.unavailable_all_day(e.employee_id, d)) for d in r.open_dates}
        for emp in fixed:
            eid = emp.employee_id
            r.off[eid].update(closed)
            # AL and secondment days are working days elsewhere: never the weekly OFF
            cands = [d for d in r.open_dates if not r.unavailable_all_day(eid, d)]
            forced = {d for d in cands if not r.has_fixed_window(eid, d)}
            r.forced_off[eid] = forced
            for d in forced:
                fixed_hours[d] -= h8
            if len(forced) > 1:
                r.off[eid].update(forced)
                self.issues.critical(
                    "FIXED_EMPLOYEE_MULTIPLE_FORCED_OFF_DAYS",
                    f"{eid} {emp.name}: busy blocks leave no 8h shift on {len(forced)} days "
                    f"({', '.join(WEEKDAYS[d.weekday()] for d in sorted(forced))}); H15 allows at most 1 forced OFF",
                    employee_id=eid)
                for d in sorted(forced):
                    n_off[d] += 1
                continue
            chosen: date | None = None
            if forced:
                chosen = next(iter(forced))
                r.off[eid].add(chosen)
            elif len(r.open_dates) == 7 and cands:              # H08: open 7 days -> exactly 1 OFF

                def key(d: date) -> tuple:
                    overshoot = fixed_hours[d] - band_max[d]        # fixed labor above the band max -> OFF wanted here
                    mgr_pen = 1e3 if (emp.counts_as_mod and mgr_off[d]) or (long_window and (emp.counts_as_mod or emp.can_act_as_manager) and cap_off[d]) else 0.0
                    return (mgr_pen - overshoot + 0.5 * n_off[d], adtc[d], d)

                chosen = min(cands, key=key)
                r.off[eid].add(chosen)
            if chosen is not None:
                n_off[chosen] += 1
                fixed_hours[chosen] -= h8
                if emp.counts_as_mod:
                    mgr_off[chosen] += 1
                if emp.counts_as_mod or emp.can_act_as_manager:
                    cap_off[chosen] += 1

    # ------------------------------------------------------------------ step 2
    def step2_manager_open_close(self) -> None:
        r, cal, cfg = self.r, self.cal, self.cfg
        if not self.store.is_24h:
            o, c = cal.ft_open_shift(cfg.ft_shift_hours), cal.ft_close_shift(cfg.ft_shift_hours)
            for d in r.open_dates:
                for tag, (s, e) in (("OPEN", o), ("CLOSE", c)):
                    pick = self._pick_manager(d, s, e, order="rank")
                    if pick is not None:
                        r.add(pick, d, s, e, {tag}, locked=True)
                self._mod_gap_fill(d, cfg.max_manager_gap_fill_shifts)
        else:
            for d in r.open_dates:
                self._mod_gap_fill(d, max(cfg.max_manager_gap_fill_shifts, 3))
        self._pair_training_managers()

    def _mod_gap_fill(self, d: date, max_shifts: int) -> None:
        r = self.r
        for _ in range(max_shifts):
            st = r.day_state(d)
            uncovered = {h for h in self.ops if st.scheduled_manager(h) < 1}
            if not uncovered:
                return
            best = None
            for t in self.templates.fixed:
                cov = set(self.covered(t)) & uncovered
                if not cov:
                    continue
                pick = self._pick_manager(d, t.start_min, t.end_min, order="hours")
                if pick is None:
                    continue
                key = (len(cov), -t.start_min)
                if best is None or key > best[0]:
                    best = (key, t, pick)
            if best is None:
                return
            _, t, pick = best
            r.add(pick, d, t.start_min, t.end_min, {"MOD_FILL"}, locked=True)

    def _pair_training_managers(self) -> None:
        r = self.r
        for emp in self._emps(lambda e: e.is_manager and e.labor_group == "Training"):
            eid = emp.employee_id
            for d in r.open_dates:
                if r.shift_of(eid, d) is not None:
                    continue
                regs = [s for s in r.shifts_on(d) if s.is_manager and s.labor_group != "Training"]
                regs.sort(key=lambda s: (s.start_min, s.employee_id))
                for s in regs:
                    if r.available(eid, d, s.start_min, s.end_min):
                        r.add(eid, d, s.start_min, s.end_min, {"PAIR"}, locked=True)
                        break

    # ------------------------------------------------------------------ skill (after step 2)
    def step_skill_fill(self) -> None:
        """Mandatory stations still below level 3 (after the managers): add the shift that lowers the skill term the
        most. FT first (they work anyway, this only picks their window), then PT whose shift stays within the required
        headcount of every hour it covers and does not worsen the TCPH band, counting the 8h of the FT not placed yet.
        Not locked: the skill term keeps these shifts, but a later step may still drop one for the band (band first)."""
        if self.skill is None:
            return
        r, obj = self.r, self.obj
        fixed = sorted(self._emps(lambda e: e.is_fixed), key=lambda e: e.employee_id)
        for d in r.open_dates:
            dem = self.demand[d]
            for _ in range(60):
                st = r.day_state(d)
                if obj.day(d).skill <= 0:
                    break
                # FT still to be placed in step 3 (hours only): the band of the finished day, not of today's partial one
                pending = [r.make_shift(e.employee_id, d, ts[0].start_min, ts[0].end_min) for e in fixed
                           if r.shift_of(e.employee_id, d) is None
                           and (ts := r.available_templates(e.employee_id, d, FIXED))]
                band_now = obj.day(d, pending).tcph_out_of_band
                best = None
                for group, kind in ((fixed, FIXED), (self.by_hours(self.regular_pt()), PT)):
                    for emp in group:
                        eid = emp.employee_id
                        if r.shift_of(eid, d) is not None:
                            continue
                        for t in r.available_templates(eid, d, kind):
                            if kind == PT and any(st.staff.get(h, 0) >= dem.required[h] for h in self.covered(t)):
                                continue
                            gain = self._skill_gain(d, eid, t.start_min, t.end_min)
                            if gain <= 1e-6:
                                continue
                            if kind == PT and obj.day(d, [*pending, r.make_shift(eid, d, t.start_min, t.end_min)]
                                                      ).tcph_out_of_band > band_now + 1e-9:
                                continue
                            key = (gain, -t.hours, -t.start_min)
                            if best is None or key > best[0]:
                                best = (key, eid, t)
                    if best is not None:            # an FT closes a gap -> no PT this round
                        break
                if best is None:
                    break
                _, eid, t = best
                r.add(eid, d, t.start_min, t.end_min, {"SKILL"})

    # ------------------------------------------------------------------ step 3
    def step3_fixed_windows(self) -> None:
        r = self.r
        order = sorted(self._emps(lambda e: e.is_fixed),
                       key=lambda e: (0 if e.counts_as_mod else 1 if e.can_act_as_manager else 2, e.manager_rank or 9, e.employee_id))
        for d in r.open_dates:
            dem = self.demand[d]
            for emp in order:
                eid = emp.employee_id
                if r.shift_of(eid, d) is not None:
                    continue
                cands = r.available_templates(eid, d, FIXED)
                if not cands:
                    continue
                st = r.day_state(d)
                can_mod = emp.counts_as_mod or (emp.can_act_as_manager and emp.labor_group != "Training")

                def score(t: Template) -> tuple[float, int]:
                    s = 0.0
                    for h in self.covered(t):
                        sch = st.staff.get(h, 0)
                        if can_mod and st.scheduled_manager(h) < 1:
                            s += 160
                        s += 100 * min(1.0, max(0.0, dem.labor[h] - sch))
                        if h in dem.peak:
                            s += 20
                        s -= 30 * max(0.0, sch + 1 - dem.labor[h])
                    return (s * SLOT_H, -t.start_min)

                t = max(cands, key=score)
                r.add(eid, d, t.start_min, t.end_min)
        self._improve_fixed_windows()

    def _improve_fixed_windows(self) -> None:
        """Second pass of step 3: move non-locked fixed shifts to another coded 8h window while the
        objective improves (spreads FT across the day instead of stacking them in the morning)."""
        r, obj = self.r, self.obj
        for d in r.open_dates:
            for _ in range(60):
                old_st = r.day_state(d)
                best = None
                for sh in r.shifts_on(d):
                    eid = sh.employee_id
                    if not r.emps[eid].is_fixed or r.is_locked(eid, d):
                        continue
                    for t in r.available_templates(eid, d, FIXED, ignore_existing=True):
                        if (t.start_min, t.end_min) == (sh.start_min, sh.end_min):
                            continue
                        extra = [r.make_shift(eid, d, t.start_min, t.end_min)]
                        new_st = r.day_state(d, extra, {(eid, d)})
                        if not self._hard_ok(old_st, new_st):
                            continue
                        delta = obj.delta(d, extra, {(eid, d)})
                        if delta < -1e-6 and self._better(delta, best):
                            best = (delta, eid, t)
                if best is None:
                    break
                _, eid, t = best
                r.replace(eid, d, t.start_min, t.end_min)

    # ------------------------------------------------------------------ step 4
    def step4_pt_open_close(self) -> None:
        r, store = self.r, self.store
        if store.is_24h:
            return
        for d in r.open_dates:
            dem = self.demand[d]
            st = r.day_state(d)
            sides = sorted([("OPEN", store.open_staff - st.openers), ("CLOSE", store.close_staff - st.closers)], key=lambda x: -x[1])
            for side, gap in sides:
                for _ in range(max(0, gap)):
                    if not self._add_anchored_pt(d, side, dem):
                        break

    def _add_anchored_pt(self, d: date, side: str, dem: DayDemand) -> bool:
        r, cal = self.r, self.cal
        st = r.day_state(d)
        specials = [e for e in self.by_hours(self.special_pt()) if self.special_has_room(e)]     # H06
        for kind, emps in ((PT, self.experienced_first(self.by_hours(self.regular_pt()))), (SPECIAL, specials)):
            tpls = [t for t in self.templates.of_kind(kind)
                    if (side == "OPEN" and cal.is_opener(t.start_min)) or (side == "CLOSE" and cal.is_closer(t.start_min, t.end_min))]
            for emp in emps:
                eid = emp.employee_id
                avail = [t for t in tpls if r.available(eid, d, t.start_min, t.end_min)]
                if not avail:
                    continue

                def score(t: Template) -> tuple[float, float]:
                    s = sum(1.0 if dem.required[h] - st.staff.get(h, 0) > 0 else -0.3 for h in self.covered(t))
                    return (s, -t.hours)

                t = max(avail, key=score)
                r.add(eid, d, t.start_min, t.end_min, {side})
                return True
        return False

    # ------------------------------------------------------------------ step 5
    def step5_pt_gap_fill(self) -> None:
        r, obj = self.r, self.obj
        w_unused = obj.w["unused"]
        for d in r.open_dates:
            dem = self.demand[d]
            while True:
                st = r.day_state(d)
                gaps = {h for h in self.ops if dem.required[h] - st.staff.get(h, 0) > 0}
                ds = obj.day(d)
                above_ceiling = ds.tcph is None or ds.tcph > self.store.tcph_ceiling
                if not gaps and not above_ceiling:
                    break
                # (a) new shift for the lowest-hour PT first; with a chart the PT whose shift closes the most
                # skill gap wins (ties keep the lowest-hour order)
                pick = None
                for idx, emp in enumerate(self.by_hours(self.regular_pt())):
                    eid = emp.employee_id
                    best = None
                    bonus = w_unused if r.weekly_hours(eid) == 0 else 0.0
                    for t in r.available_templates(eid, d, PT):
                        if gaps and not any(h in gaps for h in self.covered(t)):
                            continue
                        delta = obj.delta(d, extra=[r.make_shift(eid, d, t.start_min, t.end_min)]) - bonus
                        if delta < -1e-6 and self._better(delta, best):
                            best = (delta, t)
                    if best is None:
                        continue
                    t = best[1]
                    # a trainee who would stand in a slot that stays short: only when nobody else can take it
                    short = emp.is_trainee and self._trainee_gap(d, [r.make_shift(eid, d, t.start_min, t.end_min)]) > 1e-9
                    key = (short, -self._skill_gain(d, eid, t.start_min, t.end_min), idx)
                    if pick is None or key < pick[0]:
                        pick = (key, eid, t)
                    if self.skill is None and not short:
                        break
                if pick is not None:
                    _, eid, t = pick
                    r.add(eid, d, t.start_min, t.end_min)
                    continue
                # (b) extend an existing non-locked regular PT shift
                best = None
                for sh in r.shifts_on(d):
                    eid = sh.employee_id
                    emp = r.emps[eid]
                    if emp.is_fixed or emp.is_special_pt or r.is_locked(eid, d):
                        continue
                    for ns, ne in ((sh.start_min - 60, sh.end_min), (sh.start_min, sh.end_min + 60),
                                   (sh.start_min - 30, sh.end_min), (sh.start_min, sh.end_min + 30)):
                        t = self.templates.get(ns, ne)
                        if t is None or t.hours > self.cfg.pt_max_hours or not r.available(eid, d, ns, ne, ignore_existing=True):
                            continue
                        delta = obj.delta(d, extra=[r.make_shift(eid, d, ns, ne)], without={(eid, d)})
                        if delta < -1e-6 and self._better(delta, best):
                            best = (delta, eid, t)
                if best is not None:
                    _, eid, t = best
                    r.replace(eid, d, t.start_min, t.end_min)
                    continue
                break

    def report_unfilled_gaps(self) -> None:
        """Final state (after steps 7-13): why remaining staff gaps were left open."""
        r, cfg = self.r, self.cfg
        for d in r.open_dates:
            dem = self.demand[d]
            st = r.day_state(d)
            gaps = {h for h in self.ops if dem.required[h] - st.staff.get(h, 0) > 0}
            if not gaps:
                continue
            gap_hours = sum(dem.required[h] - st.staff.get(h, 0) for h in gaps) * SLOT_H
            slots = slot_ranges(gaps)
            lab = f"{d} ({WEEKDAYS[d.weekday()]})"
            any_available = any(
                any(set(self.covered(t)) & gaps for t in r.available_templates(e.employee_id, d, PT))
                for e in self.regular_pt())
            hours_tcph = st.hours_tcph
            max_hours = dem.volume / self.store.report_floor
            if any_available and hours_tcph + cfg.pt_min_hours > max_hours + 1e-6:
                self.issues.warning(
                    "COVERAGE_SACRIFICED_FOR_TCPH_BAND",
                    f"{lab}: {gap_hours:g} staff-hour gap left open at {slots} to keep {self.store.prod_name} >= {self.store.report_floor:.2f} "
                    f"(labor {hours_tcph:g}h, band max {max_hours:.1f}h; a {cfg.pt_min_hours}h PT shift would breach it)",
                    date=d, slot=min(gaps))
            elif any_available:
                self.issues.info("STAFF_GAP_NOT_WORTH_FILLING",
                                 f"{lab}: {gap_hours:g} staff-hour gap at {slots}; no PT shift improves the objective (overstaff elsewhere)",
                                 date=d, slot=min(gaps))
            else:
                self.issues.warning("STAFF_GAP_NO_AVAILABLE_STAFF",
                                    f"{lab}: {gap_hours:g} staff-hour gap at {slots}; no available PT covers them",
                                    date=d, slot=min(gaps))

    # ------------------------------------------------------------------ step 6-7
    def step7_efficiency_pass(self) -> None:
        r, obj, cfg = self.r, self.obj, self.cfg
        for d in r.open_dates:
            for _ in range(200):
                old_st = r.day_state(d)
                best = None
                for sh in r.shifts_on(d):
                    eid = sh.employee_id
                    emp = r.emps[eid]
                    if emp.is_fixed or emp.is_special_pt or r.is_locked(eid, d):
                        continue
                    moves: list[Template | None] = [None]                       # None = remove
                    s0, e0 = sh.start_min, sh.end_min
                    for ns, ne in ((s0 + 60, e0), (s0, e0 - 60), (s0 + 30, e0), (s0, e0 - 30),
                                   (s0 - 60, e0 - 60), (s0 + 60, e0 + 60), (s0 - 30, e0 - 30), (s0 + 30, e0 + 30),
                                   (s0 - 60, e0), (s0, e0 + 60)):
                        t = self.templates.get(ns, ne)
                        if t is None or not (cfg.pt_min_hours <= t.hours <= cfg.pt_max_hours):
                            continue
                        if r.available(eid, d, ns, ne, ignore_existing=True):
                            moves.append(t)
                    for t in moves:
                        extra = [r.make_shift(eid, d, t.start_min, t.end_min)] if t is not None else None
                        new_st = r.day_state(d, extra, {(eid, d)})
                        if not self._hard_ok(old_st, new_st):
                            continue
                        delta = obj.delta(d, extra, {(eid, d)})
                        if t is None and r.weekly_hours(eid) - sh.hours == 0:
                            delta += obj.w["unused"]
                        if delta < -1e-6 and self._better(delta, best):
                            best = (delta, eid, t)
                if best is None:
                    break
                _, eid, t = best
                if t is None:
                    r.remove(eid, d)
                else:
                    r.replace(eid, d, t.start_min, t.end_min)

    # ------------------------------------------------------------------ step 7b
    def step8_rebalance(self, rounds: int = 4) -> None:
        """After the PT are placed, earlier choices (FT windows from step 3, PT windows) may leave one part of the day over
        its need while another is short. Move whole non-locked shifts to another coded window (FT: 8h windows, PT: any
        shift code of its kind) while the daily objective improves and the H09 / H11 / H13 floors hold; then re-run
        step 7 (shorten / remove what is now surplus). Hours are only moved, never added by this step alone."""
        r = self.r
        for _ in range(rounds):
            before = sorted((k, s.start_min, s.end_min) for k, s in r.shifts.items())
            self._improve_fixed_windows()
            self._relocate_pt_shifts()
            self._swap_trainees()
            self.step7_efficiency_pass()
            if sorted((k, s.start_min, s.end_min) for k, s in r.shifts.items()) == before:
                break

    def _relocate_pt_shifts(self) -> None:
        r, obj = self.r, self.obj
        for d in r.open_dates:
            for _ in range(60):
                old_st = r.day_state(d)
                best = None
                for sh in r.shifts_on(d):
                    eid = sh.employee_id
                    emp = r.emps[eid]
                    if emp.is_fixed or emp.is_special_pt or r.is_locked(eid, d):
                        continue
                    for t in r.available_templates(eid, d, PT, ignore_existing=True):
                        if (t.start_min, t.end_min) == (sh.start_min, sh.end_min) or t.hours > sh.hours + 1e-9:
                            continue                                 # same or fewer hours: this step never adds hours
                        extra = [r.make_shift(eid, d, t.start_min, t.end_min)]
                        if not self._hard_ok(old_st, r.day_state(d, extra, {(eid, d)})):
                            continue
                        delta = obj.delta(d, extra, {(eid, d)})
                        if delta < -1e-6 and self._better(delta, best):
                            best = (delta, eid, t)
                if best is None:
                    break
                _, eid, t = best
                r.replace(eid, d, t.start_min, t.end_min)

    def _swap_trainees(self) -> None:
        """A trainee in a slot that stays short swaps the whole window with an experienced colleague of the same kind
        (FT with FT, PT with PT) on the same day when the daily objective improves; headcount and hours do not change."""
        r, obj = self.r, self.obj
        for d in r.open_dates:
            for _ in range(20):
                if obj.day(d).trainee_gap <= 1e-9:
                    break
                old_st, day = r.day_state(d), r.shifts_on(d)
                free = [s for s in day if not r.is_locked(s.employee_id, d) and not s.is_paid_leave]
                best = None
                for a in free:
                    ea = r.emps[a.employee_id]
                    if not ea.is_trainee or ea.is_manager:
                        continue
                    for b in free:
                        eb = r.emps[b.employee_id]
                        if (eb.is_trainee or eb.is_special_pt or eb.is_fixed != ea.is_fixed or eb.can_act_as_manager
                                or (a.start_min, a.end_min) == (b.start_min, b.end_min)):
                            continue
                        if not (r.available(ea.employee_id, d, b.start_min, b.end_min, ignore_existing=True)
                                and r.available(eb.employee_id, d, a.start_min, a.end_min, ignore_existing=True)):
                            continue
                        extra = [r.make_shift(ea.employee_id, d, b.start_min, b.end_min),
                                 r.make_shift(eb.employee_id, d, a.start_min, a.end_min)]
                        without = {(ea.employee_id, d), (eb.employee_id, d)}
                        if not self._hard_ok(old_st, r.day_state(d, extra, without)):
                            continue
                        delta = obj.delta(d, extra, without)
                        if delta < -1e-6 and self._better(delta, best):
                            best = (delta, a, b)
                if best is None:
                    break
                _, a, b = best
                r.replace(a.employee_id, d, b.start_min, b.end_min)
                r.replace(b.employee_id, d, a.start_min, a.end_min)

    # ------------------------------------------------------------------ step 8-9
    def step9_band_report(self) -> None:
        r, store = self.r, self.store
        tot_vol = tot_h = 0.0
        code = "CPCH_OUT_OF_BAND" if store.uses_cpch else "TCPH_OUT_OF_BAND"
        name = store.prod_name
        for d in r.open_dates:
            ds = self.obj.day(d)
            dem = self.demand[d]
            st = r.day_state(d)
            tot_vol += dem.volume
            tot_h += st.hours_tcph
            if store.uses_cpch and store.cpch_range:
                lo, hi = store.cpch_range
                if ds.tcph is not None and not lo - 1e-9 <= ds.tcph <= hi + 1e-9:
                    self.issues.warning("CPCH_OUT_OF_RANGE",
                                        f"{d:%d/%m}: CPCH ngày {ds.tcph:.2f} ngoài khoảng {lo:g}–{hi:g} (giờ công {st.hours_tcph:g}h, "
                                        f"khoảng giờ {dem.volume / hi:.1f}–{dem.volume / lo:.1f}h)", date=d)
            elif ds.tcph_out_of_band > 1e-9:
                self.issues.warning(
                    code,
                    f"{d} ({WEEKDAYS[d.weekday()]}): daily {name} {ds.tcph if ds.tcph is not None else 0:.2f} outside "
                    f"[{store.prod_label}] (labor {st.hours_tcph:g}h, band "
                    f"{dem.band_min_hours:.1f}-{dem.band_max_hours:.1f}h, FT alone {self._fixed_hours(d):g}h)",
                    date=d)
        if tot_h > 0:
            wk = tot_vol / tot_h
            if not (store.report_floor - 1e-9 <= wk <= store.report_ceiling + 1e-9):
                if store.uses_cpch and store.cpch_range:
                    self.issues.warning("CPCH_OUT_OF_RANGE", f"CPCH tuần {wk:.2f} ngoài khoảng {store.report_floor:g}–{store.report_ceiling:g}")
                else:
                    self.issues.warning(code, f"weekly {name} {wk:.2f} outside [{store.prod_label}]")

    def _fixed_hours(self, d: date) -> float:
        return sum(s.hours for s in self.r.shifts_on(d) if self.r.emps[s.employee_id].is_fixed and not s.is_paid_leave)

    # ------------------------------------------------------------------ Training PT get their share
    def trainee_share(self) -> None:
        """The PT with the best skill is picked first (steps S, 5), so a new employee (level 1) may end with no shift. Each
        Training PT takes over whole shifts of other PT up to the average weekly PT hours (max special_pt_weekly_max),
        smallest skill loss first, never a shift with a short-staffed slot: headcount and hours do not change
        [DECISION 24-Dec-2026, Thanh: Training is scheduled like normal staff, only kept out of short slots]."""
        r, obj = self.r, self.obj
        pts = [e for e in self.regular_pt() if not e.is_borrowed]
        trainees = [e for e in pts if e.is_trainee and not e.can_act_as_manager]
        if not trainees or len(trainees) == len(pts):
            return
        target = min(self.cfg.special_pt_weekly_max, sum(r.weekly_hours(e.employee_id) for e in pts) / len(pts))
        for _ in range(7 * len(trainees)):
            moved = False
            for emp in self.by_hours(trainees):
                eid = emp.employee_id
                mine = r.weekly_hours(eid)
                best = None
                for sh in r.all_shifts():
                    donor, d = r.emps[sh.employee_id], sh.date
                    if (d not in r.open_dates or sh.is_paid_leave or donor.is_fixed or donor.is_special_pt or donor.is_trainee
                            or donor.is_borrowed or donor.can_act_as_manager or r.is_locked(sh.employee_id, d)):
                        continue
                    if mine + sh.hours > target + 2 or r.weekly_hours(sh.employee_id) - sh.hours < mine:
                        continue
                    if not r.available(eid, d, sh.start_min, sh.end_min):
                        continue
                    extra, without = [r.make_shift(eid, d, sh.start_min, sh.end_min)], {(sh.employee_id, d)}
                    if self._trainee_gap(d, extra, without) > 1e-9:
                        continue
                    others = sum(r.day_state(d).trainees.get(h, 0) for _, h in self.cal.covered_slots(sh.start_min, sh.end_min))
                    key = (obj.skill_delta(d, extra, without), others, -r.weekly_hours(sh.employee_id))
                    if best is None or key < best[0]:
                        best = (key, sh)
                if best is not None:
                    sh = best[1]
                    tags = {t for t in sh.tags if t != "LOCKED"}
                    r.remove(sh.employee_id, sh.date)
                    r.add(eid, sh.date, sh.start_min, sh.end_min, tags)
                    moved = True
            if not moved:
                break

    # ------------------------------------------------------------------ step 11
    def step11_pt_fairness(self) -> None:
        r = self.r
        pts = self.regular_pt()
        if len(pts) < 2:
            return
        for _ in range(30):
            hrs = {e.employee_id: r.weekly_hours(e.employee_id) for e in pts}
            hi = max(hrs, key=lambda k: (hrs[k], k))
            lo = min(hrs, key=lambda k: (hrs[k], k))
            if hrs[hi] - hrs[lo] < 8:
                break
            moved = False
            for sh in sorted((s for (e, _), s in r.shifts.items() if e == hi and not r.is_locked(e, s.date)),
                             key=lambda s: -s.hours):
                if r.emps[lo].can_act_as_manager != r.emps[hi].can_act_as_manager:
                    break
                if r.available(lo, sh.date, sh.start_min, sh.end_min):
                    if self.skill is not None and self.obj.skill_delta(
                            sh.date, [r.make_shift(lo, sh.date, sh.start_min, sh.end_min)], {(hi, sh.date)}) > 1e-6:
                        continue                                    # the swap would open a skill gap
                    if r.emps[lo].is_trainee and self._trainee_gap(
                            sh.date, [r.make_shift(lo, sh.date, sh.start_min, sh.end_min)], {(hi, sh.date)}) > 1e-9:
                        continue                                    # would put a trainee in a short-staffed slot
                    tags = {t for t in sh.tags if t != "LOCKED"}
                    r.remove(hi, sh.date)
                    r.add(lo, sh.date, sh.start_min, sh.end_min, tags)
                    moved = True
                    break
            if not moved:
                break

    # ------------------------------------------------------------------ step 12
    def step12_floor_repair(self) -> None:
        r, store = self.r, self.store
        for d in r.open_dates:
            while True:
                st = r.day_state(d)
                under = {h for h in self.ops if st.staff.get(h, 0) < store.min_staff_per_slot}
                if not under:
                    break
                best = None
                specials = [e for e in self.by_hours(self.special_pt()) if self.special_has_room(e)]  # H06
                for emp in self.experienced_first(self.by_hours(self.regular_pt())) + specials:
                    eid = emp.employee_id
                    for t in r.available_templates(eid, d):
                        cov = set(self.covered(t)) & under
                        if not cov:
                            continue
                        key = (len(cov), -t.hours)
                        if best is None or key > best[0]:
                            best = (key, eid, t)
                if best is None:
                    break
                _, eid, t = best
                r.add(eid, d, t.start_min, t.end_min, {"FLOOR"})

    # ------------------------------------------------------------------ step 13
    def step13_special_pt(self) -> None:
        r, cfg, obj = self.r, self.cfg, self.obj
        for emp in sorted(self.special_pt(), key=lambda e: e.employee_id):
            eid = emp.employee_id
            days = r.days_worked(eid)
            cand_days = [d for d in r.open_dates if r.shift_of(eid, d) is None]

            def gap_hours(d: date) -> float:
                st = r.day_state(d)
                return SLOT_H * sum(max(0, self.demand[d].required[h] - st.staff.get(h, 0)) for h in self.ops)

            cand_days.sort(key=lambda d: (-gap_hours(d), -self.demand[d].adtc, d))
            for d in cand_days:
                if days >= cfg.special_pt_days_target or r.weekly_hours(eid) + cfg.special_pt_hours > cfg.special_pt_weekly_max:
                    break
                best = None
                for t in r.available_templates(eid, d, SPECIAL):
                    delta = obj.delta(d, extra=[r.make_shift(eid, d, t.start_min, t.end_min)])
                    if best is None or delta < best[0]:
                        best = (delta, t)
                if best is not None:                # NSO is outside CPCH / TCPH: always toward the target
                    r.add(eid, d, best[1].start_min, best[1].end_min)
                    days += 1
            if days < cfg.special_pt_days_target:
                self.issues.info("SPECIAL_PT_UNDER_TARGET",
                                 f"{eid} {emp.name} ({emp.labor_group} PT): {days} day(s) / {r.weekly_hours(eid):g}h, "
                                 f"target {cfg.special_pt_days_target} days / {cfg.special_pt_weekly_max}h (busy / no shift code)",
                                 employee_id=eid)


def optimise(swi, templates: TemplateSet, cfg: Config, issues: IssueLog) -> Roster:
    return GreedyScheduler(swi, templates, cfg, issues).run()
