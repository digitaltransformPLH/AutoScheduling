"""Skill check from the store's Proficiency Chart [DECISION 30-Nov-2026, Thanh]: warnings on the final roster.
Since 03-Dec-2026 the optimizer also uses the same rules while scheduling (optimizer.skill: step 4 + objective term);
this module stays the final check.

Six stations + MOD [DECISION 18-Dec-2026, Thanh]: managers (counts_as_mod) stand at the MOD station only, for their whole shift;
the six stations below go to FT / PT staff only. For every operating 30-min slot, n = FT / PT people on the floor (managers
excluded). Managers still count in the required headcount (the slot needs n_required = MOD + n_required - 1 on the floor).
Stations are combined: one person covers a whole combo. Skill only chooses who covers which combo
(level 3 > 2 > 1, unassessed = 1). A combo is never split so someone can take a single station.
* n = 0: no station; n = 1: Cashier (the MOD manager is the other one on the floor);
* n = 2: (Cashier, Bread) and (Tea/Coffee, Topping, Presenter, Lobby);
* n = 3: (Cashier, Bread), (Tea/Coffee, Topping), (Presenter, Lobby);
* n = 4: Cashier, Topping, (Bread, Tea/Coffee), (Presenter, Lobby);
* n = 5: Cashier, Topping, Bread, Tea/Coffee, (Presenter, Lobby);
* n >= 6: one person per station (the skill check); on the shift bar people beyond 6 still get a station (EXTRA_ORDER).
A station in a combo whose person is below level 3 is a skill gap: level 1 -> WARNING, level 2 -> INFO.
Station on the shift bar [DECISION 10-Dec-2026, Thanh]: ONE station for the whole shift, filled by arrival order. People who start
earlier take the higher priority station first: Cashier > Tea/Coffee Prep > Topping > Presenter > Bread prep > Lobby
(assign_station_per_shift). So there is always a Cashier and one barista (Tea/Coffee or Topping) once two people are on the floor.
Skill only decides who among people starting together takes which station. The skill-gap check (evaluate_skills) judges each
slot with these shift stations: the stations needed for n people are the first min(n, 6) of that priority list.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta

from ..config import SLOT_MINUTES
from ..issues import IssueLog
from ..timeutil import DAY_MINUTES, WEEKDAYS, slot_ranges

# codes stay as stored; combo order below is the order shown on the shift bar
MOD = "MOD"                                  # station of managers only [DECISION 18-Dec-2026]
STATIONS = ("CASHIER", "TOPPING", "PRESENTER", "TEA_COFFEE", "BREAD", "LOBBY")
STATION_VI = {"CASHIER": "Cashier", "TOPPING": "Topping", "PRESENTER": "Presenter", "TEA_COFFEE": "Tea/Coffee Prep",
              "BREAD": "Bread prep", "LOBBY": "Lobby", MOD: "MOD"}
FULL_TEAM = 6
TARGET_LEVEL = 3
_PRIORITY_W = {s: len(STATIONS) - i for i, s in enumerate(STATIONS)}   # 6, 5, 4, 3, 2, 1
# headcount -> combos. Each tuple is one person's stations. n < 2 has none. n >= 6 is one station each.
_COMBOS: dict[int, tuple[tuple[str, ...], ...]] = {
    1: (("CASHIER",),),
    2: (("CASHIER", "BREAD"), ("TEA_COFFEE", "TOPPING", "PRESENTER", "LOBBY")),
    3: (("CASHIER", "BREAD"), ("TEA_COFFEE", "TOPPING"), ("PRESENTER", "LOBBY")),
    4: (("CASHIER",), ("TOPPING",), ("BREAD", "TEA_COFFEE"), ("PRESENTER", "LOBBY")),
    5: (("CASHIER",), ("TOPPING",), ("BREAD",), ("TEA_COFFEE",), ("PRESENTER", "LOBBY")),
}
_SINGLES: tuple[tuple[str, ...], ...] = tuple((s,) for s in ("CASHIER", "TOPPING", "BREAD", "TEA_COFFEE", "PRESENTER", "LOBBY"))


def combos_for(n: int) -> tuple[tuple[str, ...], ...]:
    """Fixed station groups for n FT / PT people on the floor. Empty when n < 1, Cashier alone for 1. Six singletons when n >= 6."""
    if n >= FULL_TEAM:
        return _SINGLES
    return _COMBOS.get(n, ())


def required_stations(n: int) -> tuple[str, ...]:
    """Every station that belongs to a combo for this headcount, in combo order. Empty when n < 2."""
    out: list[str] = []
    for combo in combos_for(n):
        for s in combo:
            if s not in out:
                out.append(s)
    return tuple(out)


def assign(levels: list[dict[str, int]], n_required: int) -> dict[str, int | None]:
    """-> {station: level or None} (see assign_people)."""
    return {s: (p[0] if p else None) for s, p in assign_people(levels, n_required).items()}


def assign_people(levels: list[dict[str, int]], n: int) -> dict[str, tuple[int, int] | None]:
    """Place people on the combos for headcount n. -> {station: (level, person index) or None}.
    One person takes a whole combo. Every combo is filled when there are enough people (a combo is never dropped
    to free a single station). People beyond the six singletons stay unassigned. n < 2 assigns nothing.
    Score of a person on a combo is the sum of priority x level (level 3 > 2 > 1, missing = 1).
    An equal sum keeps the assignment with the higher level on the higher-priority station. The first of a full tie stays."""
    combos = combos_for(n)
    out: dict[str, tuple[int, int] | None] = {s: None for s in STATIONS}
    if not combos:
        return out

    def value(combo: tuple[str, ...], p: dict[str, int]) -> tuple[float, float]:
        primary = tie = 0.0
        for s in combo:
            lv = p.get(s, 1)
            w = _PRIORITY_W[s]
            primary += w * lv
            tie += (10 ** w) * lv
        return primary, tie

    best: dict[int, tuple[float, float, tuple]] = {0: (0.0, 0.0, ())}
    for idx, p in enumerate(levels):
        nxt = dict(best)
        for mask, (sc, tie, picks) in best.items():
            for ci, combo in enumerate(combos):
                if mask & (1 << ci):
                    continue
                v0, v1 = value(combo, p)
                cand = (sc + v0, tie + v1, picks + ((ci, idx),))
                m2 = mask | (1 << ci)
                old = nxt.get(m2)
                if old is None or cand[0] > old[0] + 1e-9 or (abs(cand[0] - old[0]) <= 1e-9 and cand[1] > old[1]):
                    nxt[m2] = cand
        best = nxt
    full = max(best.values(), key=lambda x: (x[0], x[1]))
    for ci, idx in full[2]:
        person = levels[idx]
        for s in combos[ci]:
            out[s] = (person.get(s, 1), idx)
    return out


# who is placed first on a shift that starts earlier [DECISION 10-Dec-2026]
SHIFT_PRIORITY = ("CASHIER", "TEA_COFFEE", "TOPPING", "PRESENTER", "BREAD", "LOBBY")
# stations for the 7th person onward on a shift bar [DECISION 14-Dec-2026, Thanh]
EXTRA_ORDER = ("TEA_COFFEE", "TOPPING", "CASHIER", "PRESENTER", "BREAD", "LOBBY")


def required_by_priority(n: int) -> tuple[str, ...]:
    """Stations that must be held when n FT / PT people are on the floor: the first min(n, 6) of SHIFT_PRIORITY
    (n = 1 -> Cashier, the MOD manager is the other one). Empty when n < 1."""
    return SHIFT_PRIORITY[: min(n, len(SHIFT_PRIORITY))] if n >= 1 else ()


def assign_station_per_shift(shift_slots: dict, proficiency: dict[str, dict[str, int]], starts: dict | None = None) -> dict:
    """shift key (employee_id, shift date) -> ONE station for the whole shift (shifts left without one are omitted).

    starts: key -> the shift's real start minute (pre-open time counts as arriving earlier); default = first operating slot.
    shift_slots: key -> operating slots the shift covers, as (calendar date, minute of day). Shifts are taken in arrival order;
    a station is "free" at a shift's start when nobody already holding it is on the floor then. Shifts that start together
    share the free stations in priority order, and skill (level 3 > 2 > 1, unassessed = 1, weighted by station priority)
    decides who takes which. When every station is held at the start, a shift takes the station it would leave uncovered the
    longest. A shift still without one (more than six people on the floor) takes the station with the fewest holders at its
    first slot, ties in EXTRA_ORDER, so every shift that shares a slot with someone gets a station."""
    from itertools import permutations

    weight = {s: len(SHIFT_PRIORITY) - i for i, s in enumerate(SHIFT_PRIORITY)}
    def arrival(key, sl):
        if starts and key in starts:
            return key[1].toordinal() * 1440 + int(starts[key])
        return sl[0][0].toordinal() * 1440 + sl[0][1]

    order = sorted(((sorted(sl), key) for key, sl in shift_slots.items() if sl), key=lambda x: (arrival(x[1], x[0]), x[1][0]))
    covered: dict[str, set] = {s: set() for s in SHIFT_PRIORITY}
    out: dict = {}
    i = 0
    while i < len(order):
        j = i
        while j < len(order) and arrival(order[j][1], order[j][0]) == arrival(order[i][1], order[i][0]):
            j += 1
        group = order[i:j]
        i = j
        t0 = group[0][0][0]
        free = [s for s in SHIFT_PRIORITY if t0 not in covered[s]]
        picks = free[: len(group)]
        if len(picks) < len(group):
            # nobody free at the start: stations by how many of the shift's slots stay uncovered (most first), priority on a tie
            rest = [s for s in SHIFT_PRIORITY if s not in picks]
            span = {s: sum(1 for m in group[0][0] if m not in covered[s]) for s in rest}
            rest = [s for s in sorted(rest, key=lambda s: (-span[s], SHIFT_PRIORITY.index(s))) if span[s] > 0]
            picks += rest[: len(group) - len(picks)]
        if not picks:
            continue
        people = group[: len(picks)] if len(picks) < len(group) else group
        best = None
        for perm in permutations(picks, min(len(picks), len(people))):
            score = sum(weight[s] * proficiency.get(people[k][1][0], {}).get(s, 1) for k, s in enumerate(perm))
            if best is None or score > best[0]:
                best = (score, perm)
        for k, s in enumerate(best[1]):
            slots, key = people[k]
            out[key] = s
            covered[s].update(slots)
    # Every shift left without a station (people beyond the six stations) joins the station with the fewest holders at its
    # first slot, ties in EXTRA_ORDER: 7th = Tea/Coffee Prep, 8th = Topping, 9th = Cashier, ... 13th = Tea/Coffee Prep again.
    holders: dict[str, dict] = {s: defaultdict(int) for s in SHIFT_PRIORITY}
    for slots, key in order:
        if key in out:
            for m in slots:
                holders[out[key]][m] += 1
    for slots, key in order:
        if key in out:
            continue
        s = min(EXTRA_ORDER, key=lambda st: (holders[st][slots[0]], EXTRA_ORDER.index(st)))
        out[key] = s
        for m in slots:
            holders[s][m] += 1
    # "Free at the start" ignores that a holder may leave soon. Repair: move a shift to the station that leaves the most
    # priority-weighted required slots unheld (n people need the first min(n, 6) of SHIFT_PRIORITY), while it strictly helps.
    # Ties on the gain go to the higher skill level on that station, then SHIFT_PRIORITY order.
    n_on: dict = defaultdict(int)
    for slots, _ in order:
        for m in slots:
            n_on[m] += 1
    def unheld(m) -> int:
        """Cost of the stations nobody holds at slot m. A Cashier and one barista (Tea/Coffee or Topping) are always needed
        once two people are on the floor (100 / 50); the other required stations (n people need the first min(n, 6) of
        SHIFT_PRIORITY) cost their priority weight."""
        n = n_on[m]
        if n < 1:
            return 0
        pen = 0
        if holders["CASHIER"][m] == 0:
            pen += 100
        if n < 2:
            return pen
        barista = holders["TEA_COFFEE"][m] > 0 or holders["TOPPING"][m] > 0
        if not barista:
            pen += 50
        for st in SHIFT_PRIORITY[1 : min(n, len(SHIFT_PRIORITY))]:
            if holders[st][m] == 0 and not (st in ("TEA_COFFEE", "TOPPING") and n == 2 and barista):
                pen += weight[st]
        return pen

    def move(key, slots, a, b):
        for m in slots:
            holders[a][m] -= 1
            holders[b][m] += 1

    for _ in range(10):
        moved = False
        for slots, key in order:
            cur = out[key]
            before = sum(unheld(m) for m in slots)
            best = None
            for st in SHIFT_PRIORITY:
                if st == cur:
                    continue
                move(key, slots, cur, st)
                gain = before - sum(unheld(m) for m in slots)
                move(key, slots, st, cur)
                if gain <= 0:
                    continue
                cand = (gain, proficiency.get(key[0], {}).get(st, 1))
                if best is None or cand > best[0]:
                    best = (cand, st)
            if best is not None:
                move(key, slots, cur, best[1])
                out[key] = best[1]
                moved = True
        if not moved:
            break
    return out


def mod_split(people, mod_ids: set[str] | frozenset[str]):
    """-> (FT / PT people, MOD managers) of a list of (employee_id, shift date) or employee ids."""
    floor, mods = [], []
    for k in people:
        (mods if (k[0] if isinstance(k, tuple) else k) in mod_ids else floor).append(k)
    return floor, mods


def combo_codes(placed: dict[str, tuple[int, int] | None], n: int) -> dict[int, str]:
    """Person index -> every station in their combo, comma-separated, in combo order. Partial combos are omitted."""
    out: dict[int, str] = {}
    for combo in combos_for(n):
        owners = {placed[s][1] for s in combo if placed.get(s)}
        if len(owners) != 1:
            continue
        out[owners.pop()] = ",".join(combo)
    return out


def placed_people(people: list[tuple[str, date]], proficiency: dict[str, dict[str, int]]):
    """People on one slot, sorted by employee id, and assign_people's placement (or None when nobody is required).
    The id sort is the tie-break shared with the schedule page (apps/web .../lib/stations.ts)."""
    ordered = sorted(people, key=lambda t: t[0])
    n = len(ordered)
    req = required_stations(n)
    if not req:
        return ordered, req, None
    return ordered, req, assign_people([proficiency.get(e, {}) for e, _ in ordered], n)


def has_chart(emps, proficiency: dict[str, dict[str, int]] | None) -> bool:
    """Only the store's own employees decide whether the store has a chart (a borrowed employee brings the chart of
    their home store, which alone would flag every other employee as level 1)."""
    return bool(proficiency) and any(e.employee_id in proficiency for e in emps if not e.is_borrowed)


def station_gaps(levels: list[dict[str, int]], n_people: int) -> tuple[int, int]:
    """Mandatory stations for n_people (required_stations) without a level-3 person after the best placement of
    `levels`; an unstaffed station counts as level 1. -> (stations at level 1, stations at level 2)."""
    req = required_stations(n_people)
    if not req:
        return 0, 0
    placed = assign_people(levels, n_people)
    lv1 = lv2 = 0
    for s in req:
        lv = placed[s][0] if placed[s] else 1
        if lv <= 1:
            lv1 += 1
        elif lv < TARGET_LEVEL:
            lv2 += 1
    return lv1, lv2


@dataclass
class SkillResult:
    notes: dict[tuple[date, int], str | None] = field(default_factory=dict)   # (date, slot) -> "Cashier lv1, ..." (gaps only)
    coverage_pct: float | None = None                                         # mandatory station-slots at level 3
    checked: bool = False
    # (employee_id, shift date) -> {station: {slot: level}}: who stands at a mandatory station below level 3
    employee_gaps: dict[tuple[str, date], dict[str, dict[int, int]]] = field(default_factory=dict)
    # (employee_id, shift date) -> {minute from that shift's midnight: combo}. One combo per person per slot,
    # "CASHIER" or "CASHIER,BREAD". Empty when the store has no chart or the slot has fewer than 2 people.
    assignments: dict[tuple[str, date], dict[int, str]] = field(default_factory=dict)

    def employee_note(self, emp_id: str, d: date) -> tuple[str | None, str | None]:
        """-> ("Lobby lv1 lúc 08:00–10:30; ...", "8,9,10") for the roster row, or (None, None).
        The second value (ScheduleRoster.SkillGapSlots, read by the .NET app) stays a list of clock hours: the hours that
        contain at least one gap slot."""
        g = self.employee_gaps.get((emp_id, d))
        if not g:
            return None, None
        parts, hours = [], set()
        for s in STATIONS:
            slots = g.get(s)
            if not slots:
                continue
            hours.update(m // 60 for m, lv in slots.items() if lv <= 1)     # level 2 is not flagged on the bar
            parts.append(f"{STATION_VI[s]} lv{min(slots.values())} lúc {slot_ranges(slots, SLOT_MINUTES)}")
        return "; ".join(parts), ",".join(str(h) for h in sorted(hours))

    def station_plan(self, emp_id: str, d: date) -> str | None:
        """Compact combo for the shift bar. One code ("CASHIER" or "CASHIER,BREAD") when the shift stays on one combo,
        otherwise "CASHIER,BREAD@07:00-11:00;TOPPING@11:00-15:00" (minutes may pass 24:00 on an overnight shift)."""
        slots = self.assignments.get((emp_id, d))
        if not slots:
            return None
        items = sorted(slots.items())
        ranges: list[tuple[str, int, int]] = []
        code, start = items[0][1], items[0][0]
        prev = start
        for minute, station in items[1:]:
            if station == code and minute == prev + SLOT_MINUTES:
                prev = minute
                continue
            ranges.append((code, start, prev + SLOT_MINUTES))
            code, start, prev = station, minute, minute
        ranges.append((code, start, prev + SLOT_MINUTES))
        if len({c for c, _, _ in ranges}) == 1:
            return ranges[0][0]

        def hm(m: int) -> str:
            return f"{m // 60:02d}:{m % 60:02d}"

        return ";".join(f"{c}@{hm(a)}-{hm(b)}" for c, a, b in ranges)


def evaluate_skills(roster, proficiency: dict[str, dict[str, int]] | None, issues: IssueLog) -> SkillResult:
    res = SkillResult()
    if proficiency is None:
        return res
    emps = roster.emps
    if not has_chart(emps.values(), proficiency):
        issues.info("SKILL_DATA_MISSING", "Chưa có Proficiency Chart cho nhân viên của store: bỏ qua kiểm tra skill")
        return res
    unassessed = sorted(e.name for e in emps.values() if e.employee_id not in proficiency)
    if unassessed:
        issues.info("SKILL_NOT_ASSESSED", f"{len(unassessed)} nhân viên chưa có điểm Proficiency (tính level 1): {', '.join(unassessed)}")

    ops = roster.cal.operating_slots
    mods = {eid for eid, e in emps.items() if e.counts_as_mod}                   # MOD station only (managers)
    present: dict[tuple[date, int], list[tuple[str, date]]] = defaultdict(list)     # -> (employee, shift date)
    for sh in roster.all_shifts():
        if sh.is_paid_leave:
            continue
        for off, h in roster.cal.covered_slots(sh.start_min, sh.end_min):
            present[(sh.date + timedelta(days=off), h)].append((sh.employee_id, sh.date))

    # one station per shift, arrival order (SHIFT_PRIORITY)
    shift_slots: dict[tuple[str, date], list[tuple[date, int]]] = defaultdict(list)
    mod_keys: set[tuple[str, date]] = set()
    for (d, h), people in present.items():
        if d in roster.open_dates and h in ops:
            for key in people:
                if key[0] in mods:
                    mod_keys.add(key)
                else:
                    shift_slots[key].append((d, h))
    starts = {(sh.employee_id, sh.date): sh.start_min for sh in roster.all_shifts() if not sh.is_paid_leave}
    fixed = assign_station_per_shift(shift_slots, proficiency, starts)
    fixed.update({k: MOD for k in mod_keys})

    ok = total = 0
    gaps: dict[tuple[date, str], dict[int, int]] = defaultdict(dict)       # (date, station) -> {slot: level}
    who: dict[tuple[date, str], set[str]] = defaultdict(set)              # (date, station) -> employees placed there
    for d in roster.open_dates:
        for h in ops:
            everyone = sorted(present.get((d, h), []), key=lambda k: k[0])
            for eid, sd in everyone:
                code = fixed.get((eid, sd))
                if code:
                    res.assignments.setdefault((eid, sd), {})[h + (d - sd).days * 1440] = code
            people, _ = mod_split(everyone, mods)
            req = required_by_priority(len(people))
            if not req:
                res.notes[(d, h)] = None
                continue
            miss = []
            for s in req:
                holders = [(proficiency.get(k[0], {}).get(s, 1), k) for k in people if fixed.get(k) == s]
                if not holders:                      # nobody holds it this slot: judge it on the best person present
                    holders = [(proficiency.get(k[0], {}).get(s, 1), k) for k in people]
                lv, holder = max(holders, key=lambda x: x[0])
                total += 1
                if lv >= TARGET_LEVEL:
                    ok += 1
                    continue
                gaps[(d, s)][h] = lv
                if holder is None:
                    miss.append(f"{STATION_VI[s]} lv{lv}")
                    continue
                eid, sd = holder
                miss.append(f"{STATION_VI[s]} lv{lv} ({emps[eid].name})")
                who[(d, s)].add(emps[eid].name)
                res.employee_gaps.setdefault((eid, sd), {}).setdefault(s, {})[h] = lv
            res.notes[(d, h)] = ", ".join(miss) or None
    res.coverage_pct = 100.0 * ok / total if total else None
    res.checked = True

    for (d, s), hours in sorted(gaps.items(), key=lambda x: (x[0][0], STATIONS.index(x[0][1]))):
        worst = min(hours.values())
        slots = slot_ranges(hours, SLOT_MINUTES)
        msg = (f"{d:%d/%m} ({WEEKDAYS[d.weekday()]}): quầy {STATION_VI[s]} không có nhân viên mức 3 lúc {slots} "
               f"(chỉ đạt mức {worst}: {', '.join(sorted(who[(d, s)]))})")
        if worst <= 1:
            issues.warning("SKILL_GAP", msg, date=d, slot=min(hours))
        else:
            issues.info("SKILL_BELOW_LEVEL3", msg, date=d, slot=min(hours))
    return res


def station_plans_for_shifts(
    shifts: list[tuple[str, date, int, int]],
    proficiency: dict[str, dict[str, int]] | None,
    own_ids: set[str],
    opening_min: int,
    closing_min: int,
    closed_weekdays: set[int] | None = None,
    mod_ids: set[str] | None = None,
) -> dict[tuple[str, date], str]:
    """StationPlan for people already on a saved roster: one station for the whole shift (assign_station_per_shift).
    Does not add headcount and does not change shift times. No proficiency chart for the store's own staff -> {}.
    closed_weekdays uses date.weekday() (0 = Monday). A closing at or before opening is a 24h day.
    mod_ids: managers -> MOD for their whole shift; the six stations go to the others (a slot needs one of them)."""

    class _Own:
        def __init__(self, employee_id: str) -> None:
            self.employee_id = employee_id
            self.is_borrowed = False

    if not has_chart([_Own(i) for i in own_ids], proficiency):
        return {}
    assert proficiency is not None
    if closing_min <= opening_min:
        closing_min += DAY_MINUTES
    first = -(-opening_min // SLOT_MINUTES) * SLOT_MINUTES
    last = (closing_min // SLOT_MINUTES) * SLOT_MINUTES
    ops = frozenset(m % DAY_MINUTES for m in range(first, last, SLOT_MINUTES))
    closed = closed_weekdays or set()

    present: dict[tuple[date, int], list[tuple[str, date]]] = defaultdict(list)
    for eid, sd, start, end in shifts:
        if end <= start:
            end += DAY_MINUTES
        first_m = -(-int(start) // SLOT_MINUTES) * SLOT_MINUTES
        for m in range(first_m, int(end) - SLOT_MINUTES + 1, SLOT_MINUTES):
            off, mod = divmod(m, DAY_MINUTES)
            if mod not in ops:
                continue
            cal = sd + timedelta(days=off)
            if cal.weekday() in closed:
                continue
            present[(cal, mod)].append((eid, sd))

    mods = mod_ids or set()
    shift_slots: dict[tuple[str, date], list[tuple[date, int]]] = defaultdict(list)
    mod_keys: set[tuple[str, date]] = set()
    for (d, h), raw in present.items():
        floor, managers = mod_split(raw, mods)
        mod_keys.update(managers)
        if len(raw) >= 2:
            for key in floor:
                shift_slots[key].append((d, h))
    starts = {(eid, sd): int(start) for eid, sd, start, _ in shifts}
    out = assign_station_per_shift(shift_slots, proficiency, starts)
    out.update({k: MOD for k in mod_keys})
    return out
