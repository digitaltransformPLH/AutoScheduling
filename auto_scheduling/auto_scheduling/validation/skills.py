"""Skill check from the store's Proficiency Chart [DECISION 30-Nov-2026, Thanh]: warnings on the final roster.
Since 03-Dec-2026 the optimizer also uses the same rules while scheduling (optimizer.skill: step 4 + objective term);
this module stays the final check.

Six stations. For every operating hour with n people on the floor (managers / MOD included):
* n >= 6: all six stations must be staffed;
* n < 6: the mandatory stations are Cashier > Topping > Presenter (the first min(n, 3));
  the others (Tea/Coffee Prep > Bread prep > Lobby) are filled best effort and not checked.
Each person stands at one station. People are placed to maximise the level at the mandatory stations in
priority order (level 3 > 2 > 1); an employee without a level for a station counts as level 1.
A mandatory station whose best placement is below level 3 is a skill gap: level 1 -> WARNING, level 2 -> INFO.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta

from ..issues import IssueLog
from ..timeutil import WEEKDAYS

# priority order (mandatory first)
STATIONS = ("CASHIER", "TOPPING", "PRESENTER", "TEA_COFFEE", "BREAD", "LOBBY")
STATION_VI = {"CASHIER": "Cashier", "TOPPING": "Topping", "PRESENTER": "Presenter", "TEA_COFFEE": "Tea/Coffee Prep",
              "BREAD": "Bread prep", "LOBBY": "Lobby"}
MANDATORY_SMALL = 3          # stations always required when fewer than 6 people
FULL_TEAM = len(STATIONS)    # 6 people -> every station
TARGET_LEVEL = 3
_PRIORITY_W = {s: len(STATIONS) - i for i, s in enumerate(STATIONS)}   # 6, 5, 4, 3, 2, 1


def required_stations(n: int) -> tuple[str, ...]:
    if n >= FULL_TEAM:
        return STATIONS
    return STATIONS[:min(n, MANDATORY_SMALL)]


def assign(levels: list[dict[str, int]], n_required: int) -> dict[str, int | None]:
    """-> {station: level or None} (see assign_people)."""
    return {s: (p[0] if p else None) for s, p in assign_people(levels, n_required).items()}


def assign_people(levels: list[dict[str, int]], n_required: int) -> dict[str, tuple[int, int] | None]:
    """Best placement of people (each a {station: level}) on the stations; -> {station: (level, person index) or None}.
    Bitmask DP over the 6 stations: mandatory station placed at level L scores 10 * priority * L, optional stations
    0.1 * L (so mandatory levels always win)."""
    req = set(STATIONS[:n_required])

    def value(s: str, lv: int) -> float:
        return 10.0 * _PRIORITY_W[s] * lv if s in req else 0.1 * lv

    best: dict[int, tuple[float, tuple]] = {0: (0.0, ())}
    for idx, p in enumerate(levels):
        nxt = dict(best)
        for mask, (sc, picks) in best.items():
            for i, s in enumerate(STATIONS):
                if mask & (1 << i):
                    continue
                lv = p.get(s, 1)
                cand = (sc + value(s, lv), picks + ((s, lv, idx),))
                m2 = mask | (1 << i)
                if m2 not in nxt or cand[0] > nxt[m2][0] + 1e-9:
                    nxt[m2] = cand
        best = nxt
    full = max(best.values(), key=lambda x: x[0])
    out: dict[str, tuple[int, int] | None] = {s: None for s in STATIONS}
    for s, lv, idx in full[1]:
        out[s] = (lv, idx)
    return out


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
    placed = assign_people(levels, len(req))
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
    notes: dict[tuple[date, int], str | None] = field(default_factory=dict)   # (date, hour) -> "Cashier lv1, ..." (gaps only)
    coverage_pct: float | None = None                                         # mandatory station-hours at level 3
    checked: bool = False
    # (employee_id, shift date) -> {station: {hour: level}}: who stands at a mandatory station below level 3
    employee_gaps: dict[tuple[str, date], dict[str, dict[int, int]]] = field(default_factory=dict)

    def employee_note(self, emp_id: str, d: date) -> tuple[str | None, str | None]:
        """-> ("Lobby lv1 lúc 08h–10h; ...", "8,9,10") for the roster row, or (None, None)."""
        g = self.employee_gaps.get((emp_id, d))
        if not g:
            return None, None
        parts, slots = [], set()
        for s in STATIONS:
            hours = g.get(s)
            if not hours:
                continue
            hs = sorted(hours)
            slots.update(hs)
            parts.append(f"{STATION_VI[s]} lv{min(hours.values())} lúc {_ranges(hs)}")
        return "; ".join(parts), ",".join(str(h) for h in sorted(slots))


def _ranges(hours: list[int]) -> str:
    """[8, 9, 10, 14] -> "08h–11h, 14h–15h" (slot start .. slot end)."""
    out, start, prev = [], hours[0], hours[0]
    for h in hours[1:] + [None]:
        if h is not None and h == prev + 1:
            prev = h
            continue
        out.append(f"{start:02d}h–{(prev + 1) % 24:02d}h")
        if h is not None:
            start = prev = h
    return ", ".join(out)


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

    ops = set(roster.cal.operating_hours)
    present: dict[tuple[date, int], list[tuple[str, date]]] = defaultdict(list)     # -> (employee, shift date)
    for sh in roster.all_shifts():
        if sh.is_paid_leave:
            continue
        for off, h in roster.cal.covered_slots(sh.start_min, sh.end_min):
            if h in ops:
                present[(sh.date + timedelta(days=off), h)].append((sh.employee_id, sh.date))

    ok = total = 0
    gaps: dict[tuple[date, str], dict[int, int]] = defaultdict(dict)       # (date, station) -> {hour: level}
    who: dict[tuple[date, str], set[str]] = defaultdict(set)              # (date, station) -> employees placed there
    for d in roster.open_dates:
        for h in sorted(ops):
            people = present.get((d, h), [])
            req = required_stations(len(people))
            if not req:
                res.notes[(d, h)] = None
                continue
            placed = assign_people([proficiency.get(e, {}) for e, _ in people], len(req))
            miss = []
            for s in req:
                lv, idx = placed[s] or (1, None)
                total += 1
                if lv >= TARGET_LEVEL:
                    ok += 1
                    continue
                gaps[(d, s)][h] = lv
                if idx is None:
                    miss.append(f"{STATION_VI[s]} lv{lv}")
                    continue
                eid, sd = people[idx]
                miss.append(f"{STATION_VI[s]} lv{lv} ({emps[eid].name})")
                who[(d, s)].add(emps[eid].name)
                res.employee_gaps.setdefault((eid, sd), {}).setdefault(s, {})[h] = lv
            res.notes[(d, h)] = ", ".join(miss) or None
    res.coverage_pct = 100.0 * ok / total if total else None
    res.checked = True

    for (d, s), hours in sorted(gaps.items(), key=lambda x: (x[0][0], STATIONS.index(x[0][1]))):
        worst = min(hours.values())
        slots = ", ".join(f"{h:02d}h" for h in sorted(hours))
        msg = (f"{d:%d/%m} ({WEEKDAYS[d.weekday()]}): quầy {STATION_VI[s]} không có nhân viên mức 3 lúc {slots} "
               f"(chỉ đạt mức {worst}: {', '.join(sorted(who[(d, s)]))})")
        if worst <= 1:
            issues.warning("SKILL_GAP", msg, date=d, slot=min(hours))
        else:
            issues.info("SKILL_BELOW_LEVEL3", msg, date=d, slot=min(hours))
    return res
