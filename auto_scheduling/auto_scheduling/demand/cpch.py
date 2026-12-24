"""CPCH target from the store ISB, and cups in one 30-min slot (spec 001 R-05, R-06, R-13).

ISB of one person = mean of the 6 stations (a missing station is level 1). ISB of the store = mean of the
active Regular and Training employees (Training since 24-Dec-2026: new staff of the store), including managers,
excluding NSO, Inactive and borrowed staff.
The store ISB is rounded half-up to 2 decimals before the target. A store with no such employee, or
nobody assessed, is ISB 1.00 and CPCH 8.

Cups in a slot = tc_instore_q x cup_per_tc_instore + tc_delivery_q x cup_per_tc_delivery. Both slots of
an hour share the hour's cup per TC. A special day multiplies each channel's ratio by that channel's uplift.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

from ..config import DEFAULT_CONFIG, Config


def _half_up(x: float) -> int:
    """Same rule as demand.slots.round_half_up, kept here so this module does not import slots."""
    f = math.floor(x + 1e-9)
    return f if x - f < 0.5 - 1e-9 else f + 1


# Same six stations as the Proficiency Chart (dbo.employee_proficiency). Order does not affect the mean.
ISB_STATIONS = ("TEA_COFFEE", "TOPPING", "BREAD", "CASHIER", "LOBBY", "PRESENTER")


@dataclass(frozen=True)
class IsbPerson:
    labor_group: str
    levels: dict[str, int] | None = None   # None = not assessed; a missing station counts as 1
    active: bool = True
    borrowed: bool = False


def counts_for_isb(person: IsbPerson) -> bool:
    return person.active and not person.borrowed and person.labor_group in ("Regular", "Training")


def employee_isb(levels: dict[str, int] | None) -> float:
    if not levels:
        return 1.0
    return sum(int(levels.get(station, 1)) for station in ISB_STATIONS) / len(ISB_STATIONS)


def round_isb(value: float) -> float:
    """Half-up to 2 decimals (2.777 -> 2.78). Not banker's round."""
    return _half_up(value * 100) / 100


def cpch_target(isb: float, cfg: Config = DEFAULT_CONFIG) -> float:
    """ISB is already rounded to 2 decimals. Result stays in [base, base + 2*step] (8..10)."""
    raw = cfg.cpch_base + (isb - 1.0) * cfg.cpch_step
    high = cfg.cpch_base + 2.0 * cfg.cpch_step
    return min(high, max(cfg.cpch_base, raw))


def store_isb(people: list[IsbPerson]) -> float:
    """Rounded store ISB. No Regular active own employee -> 1.00 (CPCH 8, same as a store with no chart)."""
    own = [employee_isb(p.levels) for p in people if counts_for_isb(p)]
    if not own:
        return 1.0
    return round_isb(sum(own) / len(own))


def scale_channels(tc_in: float, tc_del: float, tc_p50: float, tc_q: float,
                   day_in: float = 0.0, day_del: float = 0.0) -> tuple[float, float, str | None]:
    """Channel TC at the requested quantile (R-05, AC-07).

    When the slot p50 is positive, channels that miss it by more than 1% are rescaled to sum to it, then
    multiplied by tc_q / tc_p50. When the slot p50 is 0, the day's p50 mix is used; a day that is also 0
    puts the whole quantile on in-store. Returns (in-store, delivery, note). note is
    FORECAST_CHANNEL_MISMATCH when the slot channels were rescaled.
    """
    if tc_p50 <= 0:
        base = day_in + day_del
        if base <= 0:
            return tc_q, 0.0, None
        return tc_q * day_in / base, tc_q * day_del / base, None
    total = tc_in + tc_del
    note = None
    if total <= 0 or abs(total - tc_p50) > 0.01 * max(abs(tc_p50), 1.0):
        if total <= 0:
            tc_in, tc_del = tc_p50, 0.0
        else:
            tc_in, tc_del = tc_in / total * tc_p50, tc_del / total * tc_p50
        note = "FORECAST_CHANNEL_MISMATCH"
    factor = tc_q / tc_p50
    return tc_in * factor, tc_del * factor, note


def slot_cups(tc_in: float, tc_del: float, cpt_in: float, cpt_del: float,
              uplift_in: float = 1.0, uplift_del: float = 1.0) -> float:
    """Cups in one slot. Channel TC is already at the quantile. Uplift is 1 on a normal day."""
    return tc_in * cpt_in * uplift_in + tc_del * cpt_del * uplift_del
