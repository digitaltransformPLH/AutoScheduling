"""Skill term of the optimizer [DECISION 03-Dec-2026, Thanh]: the Proficiency Chart is used while scheduling,
right after the manager open / close / MOD shifts (greedy step 4), band first.

Per operating 30-min slot the target stations are the combos for the slot's *required* headcount
(validation.skills.combos_for: 2–5 people share fixed groups, 6+ is one person per station, under 2 is nothing).
Managers stand at the MOD station only [DECISION 18-Dec-2026]: the FT / PT people on the floor are matched to the combos
of the required headcount minus the MOD (the required headcount includes one MOD), to those whole combos (level 3 > 2 > 1, no level = 1,
unstaffed station = 1); every station in a combo below level 3 is a gap. Using the required headcount (not the
people on the floor) means adding a person never creates a new combo, so the term only decides *who* works, and
the objective discards a skill gain bought with more people than required or with a worse TCPH band (Objective.delta).
"""
from __future__ import annotations

from ..config import SLOT_H
from ..validation.skills import has_chart, station_gaps


class SkillScorer:
    def __init__(self, proficiency: dict[str, dict[str, int]], mod_ids: set[str] | frozenset[str] = frozenset()):
        self.prof = proficiency
        self.mods = frozenset(mod_ids)                  # managers: MOD station, not one of the six
        self._cache: dict[tuple[int, tuple[str, ...]], tuple[int, int]] = {}

    @classmethod
    def for_store(cls, employees, proficiency: dict[str, dict[str, int]] | None) -> SkillScorer | None:
        """None when the store has no chart (store not imported yet: scheduling ignores skill, check only)."""
        employees = list(employees)
        mods = {e.employee_id for e in employees if getattr(e, "counts_as_mod", False)}
        return cls(proficiency, mods) if has_chart(employees, proficiency) else None

    def slot(self, people: list[str], n_required: int) -> tuple[int, int]:
        """-> (target stations at level 1, at level 2) for one slot. people = everyone on the floor (MOD included),
        n_required = required headcount (MOD included)."""
        key = (max(0, n_required - 1), tuple(sorted(p for p in people if p not in self.mods)))
        got = self._cache.get(key)
        if got is None:
            got = station_gaps([self.prof.get(e, {}) for e in key[1]], n_required)
            self._cache[key] = got
        return got

    def day(self, dem, st) -> tuple[float, float]:
        """Station-hours over the operating slots of a day (slot count x SLOT_H): dem = DayDemand, st = DayState.
        Memoised on the state (a roster's cached state is replaced on every change)."""
        if st.skill is not None and st.skill[0] is self:
            return st.skill[1]
        lv1 = lv2 = 0
        for h in dem.slots:
            a, b = self.slot(st.people.get(h, []), dem.required[h])
            lv1 += a
            lv2 += b
        st.skill = (self, (lv1 * SLOT_H, lv2 * SLOT_H))
        return st.skill[1]
