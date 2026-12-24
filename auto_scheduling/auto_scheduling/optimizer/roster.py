"""Roster state for one store-week: shifts, OFF / AL days, availability checks (H02, H03, H17)
and per-day coverage snapshots used by the objective and the greedy steps.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta

from ..calendar import StoreCalendar
from ..config import Config
from ..models import BusyBlock, Employee, Shift
from ..timeutil import DAY_MINUTES, parse_hhmm, week_dates
from .preflight import FIXED, PT, SPECIAL, Template, TemplateSet


@dataclass
class DayDemand:
    """Demand of one open date on the 30-min grid; every dict is keyed by slot start minute."""
    date: date
    slots: list[int]                    # operating slot start minutes
    required: dict[int, int]            # required people (MOD inside)
    labor: dict[int, float]             # labor_people (fractional people needed during the slot)
    peak: set[int]                      # slots inside a peak window (scoring only)
    adtc: float                         # forecast TC of the day (TCPH display)
    volume: float                       # TC for TCPH, cups for CPCH: the band numerator
    band_min_hours: float
    band_max_hours: float


@dataclass
class DayState:
    """Coverage snapshot of one date computed from a list of shifts."""
    staff: dict[int, int]               # slot start minute -> people on the floor
    mod: dict[int, int]                 # manager-group non-Training
    acting: dict[int, int]              # Barista Trainer non-Training
    openers: int = 0
    closers: int = 0
    hours_reg: float = 0.0               # Regular + Training
    hours_train: float = 0.0             # the Training part of hours_reg
    hours_nso: float = 0.0
    short_pt: int = 0
    n_shifts: int = 0
    people: dict[int, list[str]] = field(default_factory=dict)    # slot -> employees on the floor (skill term)
    trainees: dict[int, int] = field(default_factory=lambda: defaultdict(int))   # slot -> Training people on the floor
    # memo of the objective on this snapshot (a cached state is replaced on every roster change, so it never goes stale)
    score: tuple | None = field(default=None, compare=False, repr=False)   # (objective, DayScore)
    skill: tuple | None = field(default=None, compare=False, repr=False)   # (scorer, (lv1, lv2))

    def copy(self) -> DayState:
        """Shallow copy for a hypothetical move: count dicts copied, people lists copied on write (_apply)."""
        return DayState(staff=defaultdict(int, self.staff), mod=defaultdict(int, self.mod), acting=defaultdict(int, self.acting),
                        openers=self.openers, closers=self.closers, hours_reg=self.hours_reg, hours_train=self.hours_train,
                        hours_nso=self.hours_nso, short_pt=self.short_pt, n_shifts=self.n_shifts, people=dict(self.people),
                        trainees=defaultdict(int, self.trainees))

    @property
    def hours_tcph(self) -> float:
        """Hours that count for TCPH: Regular + Training; NSO is outside [DECISION 24-Dec-2026]."""
        return self.hours_reg

    def scheduled_manager(self, h: int) -> int:
        m = self.mod.get(h, 0)
        return m if m > 0 else min(1, self.acting.get(h, 0))


class Roster:
    def __init__(self, employees: list[Employee], busy: list[BusyBlock], cal: StoreCalendar, week_start: date,
                 templates: TemplateSet, cfg: Config, prev_night: frozenset[str] | None = None):
        self.cal = cal
        self.store = cal.store
        self.cfg = cfg
        self.week_start = week_start
        self.dates = week_dates(week_start)
        self.open_dates = cal.open_dates(week_start)
        self.templates = templates
        self.emps: dict[str, Employee] = {e.employee_id: e for e in employees}
        self.shifts: dict[tuple[str, date], Shift] = {}
        self.locked: set[tuple[str, date]] = set()
        self.off: dict[str, set[date]] = defaultdict(set)
        self.forced_off: dict[str, set[date]] = defaultdict(set)
        self.al: dict[str, set[date]] = defaultdict(set)
        self.busy: dict[tuple[str, int], list[BusyBlock]] = defaultdict(list)
        self.away: dict[str, dict[date, str]] = defaultdict(dict)      # secondment out: date -> receiving store
        self.activity: dict[str, dict[date, BusyBlock]] = defaultdict(dict)   # off-floor activity (spec 002): paid, not on the floor
        self.not_here: dict[str, set[date]] = defaultdict(set)         # borrowed employee: dates at the home store
        # new employee added mid-week ("Cập nhật lịch"): days up to the update day, before they start [DECISION 07-Dec-2026]
        self.not_started: dict[str, set[date]] = defaultdict(set)
        for b in busy:
            if b.activity:
                for d in self.dates:
                    if d.weekday() == b.weekday:
                        self.activity[b.employee_id][d] = b
                if b.start_min is not None:                    # a window: busy for shifts, the activity hours are extra paid hours
                    self.busy[(b.employee_id, b.weekday)].append(b)
            elif b.away_to:
                for d in self.dates:
                    if d.weekday() == b.weekday:
                        self.away[b.employee_id][d] = b.away_to
            elif b.is_al:
                for d in self.dates:
                    if d.weekday() == b.weekday:
                        self.al[b.employee_id].add(d)
            else:
                self.busy[(b.employee_id, b.weekday)].append(b)
        for e in employees:
            if e.is_borrowed:
                self.not_here[e.employee_id] = {d for d in self.dates if d.weekday() not in (e.borrowed_weekdays or frozenset())}
        self.morning_cutoff = parse_hhmm(cfg.morning_shift_cutoff) or 12 * 60
        # H17 across the week boundary (24h stores): who worked the previous Sunday overnight; None = unknown
        self.prev_night = prev_night
        self._state_cache: dict[date, DayState] = {}

    # ------------------------------------------------------------------ queries
    def shift_of(self, emp_id: str, d: date) -> Shift | None:
        return self.shifts.get((emp_id, d))

    def shifts_on(self, d: date) -> list[Shift]:
        return [s for (e, sd), s in self.shifts.items() if sd == d]

    def all_shifts(self) -> list[Shift]:
        return sorted(self.shifts.values(), key=lambda s: (s.date, s.start_min, s.employee_id))

    def is_locked(self, emp_id: str, d: date) -> bool:
        return (emp_id, d) in self.locked

    def weekly_hours(self, emp_id: str, paid: bool = True) -> float:
        """Hours worked here; for fixed employees `paid` adds AL days and days working at another store
        (secondment, counted as one 8h shift) so the 48h / 6-day rules see the whole week."""
        h = sum(s.hours for (e, _), s in self.shifts.items() if e == emp_id and not s.is_paid_leave)
        if paid and self.emps[emp_id].is_fixed:
            h += self.cfg.al_paid_hours * len(self.al.get(emp_id, ()))
            h += self.cfg.ft_shift_hours * len(self.away.get(emp_id, {}))
            h += sum(b.activity_hours for b in self.activity.get(emp_id, {}).values())
        return h

    def unavailable_all_day(self, emp_id: str, d: date) -> bool:
        return (d in self.al.get(emp_id, ()) or d in self.away.get(emp_id, {}) or d in self.not_here.get(emp_id, ())
                or d in self.not_started.get(emp_id, ()) or self.activity_all_day(emp_id, d) is not None)

    def activity_all_day(self, emp_id: str, d: date) -> BusyBlock | None:
        b = self.activity.get(emp_id, {}).get(d)
        return b if b is not None and b.start_min is None else None

    def days_worked(self, emp_id: str) -> int:
        return sum(1 for (e, _), s in self.shifts.items() if e == emp_id and not s.is_paid_leave)

    def busy_conflict(self, emp_id: str, d: date, s: int, e: int) -> bool:
        for b in self.busy.get((emp_id, d.weekday()), ()):
            if s < b.end_min and min(e, DAY_MINUTES) > b.start_min:
                return True
        if e > DAY_MINUTES:                                   # overnight part on the next weekday
            for b in self.busy.get((emp_id, (d.weekday() + 1) % 7), ()):
                if b.end_min > 0 and (e - DAY_MINUTES) > b.start_min:
                    return True
        return False

    def night_before(self, emp_id: str, d: date) -> bool:
        if d == self.week_start:                  # previous week's Sunday (stored roster)
            return bool(self.prev_night) and emp_id in self.prev_night
        prev = self.shift_of(emp_id, d - timedelta(days=1))
        return prev is not None and prev.crosses_midnight

    def available(self, emp_id: str, d: date, s: int, e: int, ignore_existing: bool = False) -> bool:
        """H02 (one shift per day), H03 (busy), OFF / AL days, H17 (24h stores)."""
        if d not in self.open_dates or d in self.off.get(emp_id, ()) or self.unavailable_all_day(emp_id, d):
            return False
        if not ignore_existing and (emp_id, d) in self.shifts:
            return False
        if self.busy_conflict(emp_id, d, s, e):
            return False
        if self.store.is_24h:
            if s < self.morning_cutoff and self.night_before(emp_id, d):
                return False
            if e > DAY_MINUTES:
                nxt = self.shift_of(emp_id, d + timedelta(days=1))
                if nxt is not None and nxt.start_min < self.morning_cutoff:
                    return False
        return True

    def template_kind(self, emp: Employee) -> str:
        if emp.is_fixed:
            return FIXED
        return SPECIAL if emp.is_special_pt else PT

    def available_templates(self, emp_id: str, d: date, kind: str | None = None, ignore_existing: bool = False) -> list[Template]:
        emp = self.emps[emp_id]
        kind = kind or self.template_kind(emp)
        return [t for t in self.templates.of_kind(kind) if self.available(emp_id, d, t.start_min, t.end_min, ignore_existing)]

    def busy_blocks_all_shifts(self, emp_id: str, d: date) -> bool:
        """Busy blocks of that weekday leave no coded shift of the employee's kind (FT / manager: 8h; PT: the
        shortest PT shift is pt_min_hours, so a free window under 4h also counts) [DECISION 30-Nov-2026]."""
        emp = self.emps[emp_id]
        tpls = self.templates.fixed if emp.is_fixed else self.templates.of_kind(self.template_kind(emp))
        return not any(not self.busy_conflict(emp_id, d, t.start_min, t.end_min) for t in tpls)

    def off_reason(self, emp_id: str, d: date) -> str | None:
        """Why an employee has no shift on d (None when there is a shift / AL / secondment day):
        BUSY = registered busy, WEEKLY = the weekly OFF of FT / managers, ENOUGH = free but not needed,
        CLOSED = store closed that day, NOT_STARTED = new employee who has not started yet."""
        if (emp_id, d) in self.shifts:
            return None
        if d in self.not_started.get(emp_id, ()):
            return "NOT_STARTED"
        if self.unavailable_all_day(emp_id, d):
            return None
        if d not in self.open_dates:
            return "CLOSED"
        if self.busy_blocks_all_shifts(emp_id, d):
            return "BUSY"
        if self.emps[emp_id].is_fixed and d in self.off.get(emp_id, ()):
            return "WEEKLY"
        return "ENOUGH"

    def has_fixed_window(self, emp_id: str, d: date) -> bool:
        """Any coded 8h shift that fits the busy blocks of that weekday (OFF/AL/existing ignored)."""
        return any(not self.busy_conflict(emp_id, d, t.start_min, t.end_min) for t in self.templates.fixed)

    # ------------------------------------------------------------------ mutations
    def make_shift(self, emp_id: str, d: date, s: int, e: int, tags: set[str] | None = None) -> Shift:
        emp = self.emps[emp_id]
        return Shift(employee_id=emp_id, store_id=self.store.store_id, date=d, start_min=s, end_min=e,
                     labor_group=emp.labor_group, position_display=emp.position_display, is_manager=emp.is_manager,
                     can_act_as_manager=emp.can_act_as_manager, tags=set(tags or ()))

    def add(self, emp_id: str, d: date, s: int, e: int, tags: set[str] | None = None, locked: bool = False) -> Shift:
        if (emp_id, d) in self.shifts:
            raise ValueError(f"{emp_id} already has a shift on {d}")
        tags = set(tags or ())
        if self.cal.is_opener(s):
            tags.add("OPEN")
        if self.cal.is_closer(s, e):
            tags.add("CLOSE")
        if locked:
            tags.add("LOCKED")
            self.locked.add((emp_id, d))
        sh = self.make_shift(emp_id, d, s, e, tags)
        self.shifts[(emp_id, d)] = sh
        self._state_cache.pop(d, None)
        if e > DAY_MINUTES:
            self._state_cache.pop(d + timedelta(days=1), None)
        return sh

    def remove(self, emp_id: str, d: date) -> Shift | None:
        sh = self.shifts.pop((emp_id, d), None)
        self.locked.discard((emp_id, d))
        self._state_cache.pop(d, None)
        if sh is not None and sh.end_min > DAY_MINUTES:
            self._state_cache.pop(d + timedelta(days=1), None)
        return sh

    def replace(self, emp_id: str, d: date, s: int, e: int) -> Shift:
        old = self.remove(emp_id, d)
        keep = {t for t in (old.tags if old else set()) if t not in ("OPEN", "CLOSE")}
        return self.add(emp_id, d, s, e, keep)

    # ------------------------------------------------------------------ coverage
    def day_state(self, d: date, extra: list[Shift] | None = None, without: set[tuple[str, date]] | None = None) -> DayState:
        """Coverage of date d. `extra` shifts are added and `without` keys removed hypothetically
        (no mutation), so candidate moves can be scored without touching the roster. A hypothetical state is the cached
        state of d plus / minus the moved shifts only (30-min grid: twice the slots, spec 001 R-25), which gives the same
        counts as a full recomputation."""
        base = self._state_cache.get(d)
        if base is None:
            base = DayState(staff=defaultdict(int), mod=defaultdict(int), acting=defaultdict(int), people={})
            for sh in self.shifts.values():
                self._apply(base, d, sh, 1)
            self._state_cache[d] = base
        if not extra and not without:
            return base
        st = base.copy()
        for key in without or ():
            sh = self.shifts.get(key)
            if sh is not None:
                self._apply(st, d, sh, -1)
        for sh in extra or ():
            self._apply(st, d, sh, 1)
        return st

    def _apply(self, st: DayState, d: date, sh: Shift, sign: int) -> None:
        """Add (sign 1) or remove (sign -1) one shift's contribution to the coverage of date d."""
        if sh.is_paid_leave:
            return
        same_day = sh.date == d
        prev_day = sh.end_min > DAY_MINUTES and sh.date == d - timedelta(days=1)
        if not same_day and not prev_day:
            return
        want = 0 if same_day else 1
        eid = sh.employee_id
        counts_mod = sh.labor_group != "Training" and sh.is_manager
        counts_acting = sh.labor_group != "Training" and not sh.is_manager and sh.can_act_as_manager
        for off, h in self.cal.covered_slots(sh.start_min, sh.end_min):
            if off != want:
                continue
            st.staff[h] += sign
            lst = list(st.people.get(h, ()))
            if sign > 0:
                lst.append(eid)
            else:
                lst.remove(eid)
            st.people[h] = lst
            if sh.labor_group == "Training":
                st.trainees[h] += sign
            if counts_mod:
                st.mod[h] += sign
            elif counts_acting:
                st.acting[h] += sign
        if same_day:
            st.n_shifts += sign
            if self.cal.is_opener(sh.start_min):
                st.openers += sign
            if self.cal.is_closer(sh.start_min, sh.end_min):
                st.closers += sign
            hrs = sign * sh.hours
            if sh.labor_group == "NSO":
                st.hours_nso += hrs
            else:
                st.hours_reg += hrs
                if sh.labor_group == "Training":
                    st.hours_train += hrs
            emp = self.emps.get(eid)
            if emp is not None and not emp.is_fixed and sh.hours <= self.cfg.pt_min_hours:
                st.short_pt += sign

    def invalidate(self) -> None:
        self._state_cache.clear()
