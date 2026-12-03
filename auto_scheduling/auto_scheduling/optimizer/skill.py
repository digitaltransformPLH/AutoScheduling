"""Skill term of the optimizer [DECISION 03-Dec-2026, Thanh]: the Proficiency Chart is used while scheduling,
right after the manager open / close / MOD shifts (greedy step 4), band first.

Per operating hour the target stations come from the hour's *required* headcount (validation.skills.required_stations:
>= 6 people -> all six, else Cashier > Topping > Presenter). The people on the floor (MOD included) are placed on
them at their best level (3 > 2 > 1, no level = 1, unstaffed station = 1); every target station below level 3 is a
gap. Using the required headcount (not the people on the floor) means adding a person never creates a new gap, so
the term only decides *who* works, and the objective discards a skill gain bought with more people than required or
with a worse TCPH band (Objective.delta).
"""
from __future__ import annotations

from ..validation.skills import has_chart, station_gaps


class SkillScorer:
    def __init__(self, proficiency: dict[str, dict[str, int]]):
        self.prof = proficiency
        self._cache: dict[tuple[int, tuple[str, ...]], tuple[int, int]] = {}

    @classmethod
    def for_store(cls, employees, proficiency: dict[str, dict[str, int]] | None) -> SkillScorer | None:
        """None when the store has no chart (store not imported yet: scheduling ignores skill, check only)."""
        return cls(proficiency) if has_chart(employees, proficiency) else None

    def hour(self, people: list[str], n_required: int) -> tuple[int, int]:
        """-> (target stations at level 1, at level 2) for one hour."""
        key = (n_required, tuple(sorted(people)))
        got = self._cache.get(key)
        if got is None:
            got = station_gaps([self.prof.get(e, {}) for e in key[1]], n_required)
            self._cache[key] = got
        return got

    def day(self, dem, st) -> tuple[int, int]:
        """Sum over the operating hours of a day: dem = DayDemand, st = DayState (people per hour)."""
        lv1 = lv2 = 0
        for h in dem.hours:
            a, b = self.hour(st.people.get(h, []), dem.required[h])
            lv1 += a
            lv2 += b
        return lv1, lv2
