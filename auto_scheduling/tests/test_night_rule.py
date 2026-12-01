"""H17 (24h stores): no morning shift the day after a shift that crosses midnight, incl. the week boundary and manual edits."""
from datetime import timedelta

from auto_scheduling.edit import h17_conflict
from auto_scheduling.optimizer.greedy import optimise
from auto_scheduling.optimizer.preflight import build_templates
from auto_scheduling.optimizer.roster import Roster
from auto_scheduling.validation.rules import validate_roster
from conftest import WEEK, make_store
from test_optimizer import make_swi, team_a

H = 60


def _roster(cfg, prev_night=None):
    swi, issues = make_swi(cfg, team_a(), store=make_store(is_24h=True))
    templates = build_templates(swi.calendar, swi.shift_codes, cfg, issues)
    return Roster(swi.employees, swi.busy, swi.calendar, WEEK, templates, cfg, prev_night=prev_night), swi, issues


def test_no_morning_after_night_inside_week(cfg):
    r, *_ = _roster(cfg)
    tue = WEEK + timedelta(days=1)
    r.add("FT1", WEEK, 22 * H, 30 * H)                                # Mon 22:00 -> Tue 06:00
    assert not r.available("FT1", tue, 6 * H, 14 * H)                 # Tue morning: blocked
    assert r.available("FT1", tue, 14 * H, 22 * H)                    # Tue afternoon: allowed
    assert h17_conflict(r, "FT1", tue, 6 * H, 14 * H) is not None
    assert h17_conflict(r, "FT1", tue, 14 * H, 22 * H) is None


def test_night_shift_refused_before_existing_morning(cfg):
    r, *_ = _roster(cfg)
    tue = WEEK + timedelta(days=1)
    r.add("FT1", tue, 6 * H, 14 * H)
    assert not r.available("FT1", WEEK, 22 * H, 30 * H)
    assert "ca sáng 06:00" in h17_conflict(r, "FT1", WEEK, 22 * H, 30 * H)


def test_week_boundary_previous_sunday_night(cfg):
    r, *_ = _roster(cfg, prev_night=frozenset({"FT1"}))
    assert not r.available("FT1", WEEK, 6 * H, 14 * H)                # Monday morning after previous Sunday night
    assert r.available("FT2", WEEK, 6 * H, 14 * H)
    assert h17_conflict(r, "FT1", WEEK, 6 * H, 14 * H) is not None
    sun = WEEK + timedelta(days=6)
    assert h17_conflict(r, "FT2", sun, 22 * H, 30 * H, next_monday_start=7 * H) is not None   # next week's Monday morning
    assert h17_conflict(r, "FT2", sun, 22 * H, 30 * H, next_monday_start=15 * H) is None


def test_validation_flags_boundary_breach_and_engine_respects_it(cfg):
    r, swi, issues = _roster(cfg, prev_night=frozenset({"FT1"}))
    r.add("FT1", WEEK, 6 * H, 14 * H)
    validate_roster(r, swi.shift_codes, cfg, issues)
    assert any(i.code == "MORNING_AFTER_NIGHT_SHIFT" and i.employee_id == "FT1" for i in issues)
    assert not any(i.code == "PREVIOUS_WEEK_OVERFLOW_MISSING" for i in issues)

    swi, issues = make_swi(cfg, team_a(), store=make_store(is_24h=True))
    swi.prev_night = frozenset(e.employee_id for e in swi.employees)  # everyone worked the previous Sunday night
    roster = optimise(swi, build_templates(swi.calendar, swi.shift_codes, cfg, issues), cfg, issues)
    assert all(sh.start_min >= roster.morning_cutoff for sh in roster.shifts_on(WEEK))


def test_rule_only_for_24h_stores(cfg):
    swi, issues = make_swi(cfg, team_a())
    r = Roster(swi.employees, swi.busy, swi.calendar, WEEK, build_templates(swi.calendar, swi.shift_codes, cfg, issues), cfg,
               prev_night=frozenset({"FT1"}))
    assert h17_conflict(r, "FT1", WEEK, 7 * H, 15 * H) is None
