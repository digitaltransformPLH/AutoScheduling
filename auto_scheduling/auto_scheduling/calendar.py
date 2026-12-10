"""Per-store time model (SPEC 4.2, 4.3, 4.5; spec 001 R-17).

* Window: setup_start = opening - setup, clean_end = closing + clean. Every shift
  lies inside [setup_start, clean_end] (24h stores: no window, shifts may cross midnight).
* Operating slots: 30-min slots keyed by their start minute `m` (420 = 07:00) with m >= opening and m + 30 <= closing
  [DECISION 09-Dec-2026: one 30-min grid for every demand method; was 60-min slots, 11-Nov-2026].
* Slot mapping: a shift [start, end) covers exactly the operating slots with start <= m and m + 30 <= end.
  Shift codes are on :00 / :30, so 06:30-14:30 covers 07:00 .. 14:00 (not 14:30); no hand-over overstatement.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta

from .config import SLOT_MINUTES
from .models import Shift, StoreParams
from .timeutil import DAY_MINUTES, week_dates


@dataclass(frozen=True)
class StoreCalendar:
    store: StoreParams
    _cache: dict = field(default_factory=dict, init=False, repr=False, compare=False, hash=False)

    # ----------------------------------------------------------- window
    @property
    def setup_start(self) -> int:
        return self.store.opening_min - self.store.setup_minutes

    @property
    def clean_end(self) -> int:
        return self.store.closing_min + self.store.clean_minutes

    @property
    def window_hours(self) -> float:
        return (self.clean_end - self.setup_start) / 60

    @property
    def operating_slots(self) -> list[int]:
        """Slot start minutes of one day (07:00-22:00 -> 420, 450, ..., 1290: 30 slots)."""
        got = self._cache.get("ops")
        if got is None:
            first = -(-self.store.opening_min // SLOT_MINUTES) * SLOT_MINUTES
            last = (self.store.closing_min // SLOT_MINUTES) * SLOT_MINUTES     # exclusive
            got = list(range(first, last, SLOT_MINUTES))
            self._cache["ops"] = got
            self._cache["ops_set"] = frozenset(got)
        return got

    @property
    def ops_set(self) -> frozenset[int]:
        _ = self.operating_slots                       # fills the cache
        return self._cache["ops_set"]

    @property
    def first_slot(self) -> int:
        return self.operating_slots[0]

    @property
    def last_slot(self) -> int:
        return self.operating_slots[-1]

    # ----------------------------------------------------------- days
    def is_open(self, d: date) -> bool:
        return d.weekday() not in self.store.closed_weekdays

    def open_dates(self, week_start: date) -> list[date]:
        return [d for d in week_dates(week_start) if self.is_open(d)]

    # ----------------------------------------------------------- slot mapping
    def covered_slots(self, start_min: int, end_min: int) -> list[tuple[int, int]]:
        """Operating slots covered by a shift starting on day D -> [(day_offset, slot start minute)].
        day_offset is 1 for slots after midnight (24h stores only). Cached per (start, end)."""
        key = (int(start_min), int(end_min))
        got = self._cache.get(key)
        if got is None:
            ops = self.ops_set
            first = -(-key[0] // SLOT_MINUTES) * SLOT_MINUTES
            got = []
            for m in range(first, key[1] - SLOT_MINUTES + 1, SLOT_MINUTES):
                off, mod = divmod(m, DAY_MINUTES)
                if mod in ops:
                    got.append((off, mod))
            got = tuple(got)
            self._cache[key] = got
        return list(got)

    def shift_slots(self, shift: Shift) -> list[tuple[date, int]]:
        return [(shift.date + timedelta(days=off), m) for off, m in self.covered_slots(shift.start_min, shift.end_min)]

    # ----------------------------------------------------------- open / close
    def is_opener(self, start_min: int) -> bool:
        return not self.store.is_24h and start_min == self.setup_start

    def is_closer(self, start_min: int, end_min: int) -> bool:
        if self.store.is_24h or end_min != self.clean_end:
            return False
        return (0, self.last_slot) in self.covered_slots(start_min, end_min)

    def inside_window(self, start_min: int, end_min: int) -> bool:
        if self.store.is_24h:
            return 0 <= start_min < DAY_MINUTES and end_min > start_min
        return self.setup_start <= start_min < end_min <= self.clean_end

    def ft_open_shift(self, hours: int = 8) -> tuple[int, int]:
        return self.setup_start, self.setup_start + hours * 60

    def ft_close_shift(self, hours: int = 8) -> tuple[int, int]:
        return self.clean_end - hours * 60, self.clean_end
