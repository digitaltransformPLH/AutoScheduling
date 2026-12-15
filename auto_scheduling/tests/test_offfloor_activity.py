"""Off-floor activity (training / business trip / meeting, spec 002): paid, never on the floor."""
from datetime import timedelta

from auto_scheduling.models import BusyBlock
from auto_scheduling.optimizer.greedy import optimise
from auto_scheduling.optimizer.preflight import build_templates
from auto_scheduling.optimizer.roster import Roster
from auto_scheduling.pipeline import activity_blocks
from auto_scheduling.validation.rules import validate_roster
from conftest import WEEK
from test_optimizer import make_swi, team_a

H = 60
TUE = WEEK + timedelta(days=1)


def _roster(cfg, blocks):
    swi, issues = make_swi(cfg, team_a())
    templates = build_templates(swi.calendar, swi.shift_codes, cfg, issues)
    return Roster(swi.employees, [*swi.busy, *blocks], swi.calendar, WEEK, templates, cfg), swi, issues


def test_whole_day_activity_blocks_shifts_like_leave_but_is_not_a_shift(cfg):
    r, *_ = _roster(cfg, [BusyBlock("FT1", TUE.weekday(), None, None, activity="TRAINING", activity_hours=8.0, activity_note="Barista L2")])
    assert r.activity_all_day("FT1", TUE) is not None
    assert r.unavailable_all_day("FT1", TUE) and not r.available("FT1", TUE, 8 * H, 16 * H)
    assert r.shift_of("FT1", TUE) is None and r.day_state(TUE).staff == {}        # nobody counted on the floor
    assert r.weekly_hours("FT1") == 8.0                                           # but paid, like AL, for the 48h rule


def test_window_activity_is_busy_only_in_the_window(cfg):
    r, *_ = _roster(cfg, [BusyBlock("FT1", TUE.weekday(), 14 * H, 16 * H, activity="MEETING", activity_hours=2.0)])
    assert r.activity_all_day("FT1", TUE) is None
    assert not r.available("FT1", TUE, 12 * H, 20 * H)                            # overlaps the meeting
    assert r.available("FT1", TUE, 6 * H, 14 * H)                                 # before it is fine


def test_activity_blocks_validate_and_skip_unknown_employees(cfg):
    from datetime import date

    from auto_scheduling.issues import IssueLog
    issues = IssueLog()
    rows = [{"employee_id": "FT1", "work_date": date(2026, 11, 10), "start_time": None, "end_time": None, "activity_type": "TRAINING",
             "paid_hours": 8, "note": None},
            {"employee_id": "NOPE", "work_date": date(2026, 11, 10), "start_time": None, "end_time": None, "activity_type": "MEETING",
             "paid_hours": 2, "note": None},
            {"employee_id": "FT1", "work_date": date(2026, 11, 11), "start_time": "16:00", "end_time": "14:00", "activity_type": "MEETING",
             "paid_hours": 2, "note": None}]
    out = activity_blocks(rows, {"FT1"}, issues)
    assert [(b.employee_id, b.activity, b.all_day_activity) for b in out] == [("FT1", "TRAINING", True)]
    assert {i.code for i in issues} >= {"ORPHAN_ACTIVITY_RECORD", "BAD_ACTIVITY_TIME"}


def test_fixed_employee_with_whole_day_activity_passes_h08(cfg):
    swi, issues = make_swi(cfg, team_a())
    swi.busy = [*swi.busy, BusyBlock("FT1", TUE.weekday(), None, None, activity="BUSINESS_TRIP", activity_hours=8.0)]
    templates = build_templates(swi.calendar, swi.shift_codes, cfg, issues)
    r = optimise(swi, templates, cfg, issues)
    assert r.shift_of("FT1", TUE) is None
    validate_roster(r, swi.shift_codes, cfg, issues)
    assert not [i for i in issues if i.code == "INVALID_FT_WEEKLY_RULE" and i.employee_id == "FT1"]
