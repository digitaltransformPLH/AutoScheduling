"""Manual shift edits: a stored roster rebuilt into an engine Roster gives back the same tables (no database needed)."""
from datetime import timedelta

import pytest
from auto_scheduling.edit import (
    ERR,
    EditError,
    ShiftEdit,
    StoredDay,
    _label,
    _tags,
    apply_one,
    check_roster,
    diff_violations,
    rebuild_roster,
    refuse_past_days,
)
from auto_scheduling.issues import IssueLog
from auto_scheduling.optimizer.greedy import optimise
from auto_scheduling.optimizer.preflight import build_templates
from auto_scheduling.output.db_writer import DAYTYPE_OFF, DAYTYPE_WORK, build_payload
from auto_scheduling.pipeline import RunResult, evaluate_roster
from conftest import WEEK
from test_optimizer import make_swi, team_a

KEY_COLS = ("DayType", "StartTime", "EndTime", "Hours", "ShiftCode", "OffReason")


def _engine_result(cfg):
    swi, issues = make_swi(cfg, team_a(), ())
    templates = build_templates(swi.calendar, swi.shift_codes, cfg, issues)
    r = optimise(swi, templates, cfg, issues)
    res = RunResult(store_id=swi.store.store_id, week_start=WEEK, issues=issues, swi=swi)
    return evaluate_roster(res, r, cfg, sql_inputs=False)


def _stored(payload) -> dict:
    def mins(t):
        return None if t is None else t.hour * 60 + t.minute
    return {(x["EmployeeId"], x["WorkDate"]): StoredDay(x["DayType"], mins(x["StartTime"]), mins(x["EndTime"]), x["ShiftRole"],
                                                       x["OffReason"], x["Note"], False, None, None, x["EmployeeName"])
            for x in payload["ScheduleRoster"]}


def _rebuilt(cfg, stored, edit=None):
    swi, issues = make_swi(cfg, team_a(), ())
    res = RunResult(store_id=swi.store.store_id, week_start=WEEK, issues=IssueLog(store_id=swi.store.store_id, week_start=WEEK), swi=swi)
    r, skipped = rebuild_roster(res, stored, cfg)
    if edit:
        edit(r)
    return evaluate_roster(res, r, cfg, sql_inputs=False), skipped


def test_tags_and_label():
    assert _tags("Mở cửa, Quản lý giữa ca") == {"MOD_FILL"}
    assert _tags(None) == set()
    assert _label(StoredDay(DAYTYPE_WORK, 450, 930, None, None, None, False, None, None, "A")) == "07:30-15:30"
    assert _label(StoredDay(DAYTYPE_OFF, None, None, None, "OFF tuần", None, False, None, None, "A")) == "OFF tuần"


def test_rebuild_without_edit_reproduces_engine_tables(cfg):
    base = build_payload(_engine_result(cfg), cfg)
    res, skipped = _rebuilt(cfg, _stored(base))
    again = build_payload(res, cfg)
    assert skipped == []
    key = lambda x: (x["EmployeeId"], x["WorkDate"])  # noqa: E731
    a = {key(x): tuple(x[c] for c in KEY_COLS) for x in base["ScheduleRoster"]}
    b = {key(x): tuple(x[c] for c in KEY_COLS) for x in again["ScheduleRoster"]}
    assert a == b
    cols = ("RegularHours", "Tcph", "ScheduledStaffHours", "MissingStaffHours", "HoursWithoutManager")
    assert [tuple(d[c] for c in cols) for d in base["ScheduleDailySummary"]] == [tuple(d[c] for c in cols) for d in again["ScheduleDailySummary"]]
    assert [(h["Slot"], h["ScheduledStaff"], h["Status"]) for h in base["ScheduleHourlyCoverage"]] == \
           [(h["Slot"], h["ScheduledStaff"], h["Status"]) for h in again["ScheduleHourlyCoverage"]]


def test_removing_a_shift_lowers_hours_and_coverage(cfg):
    base = build_payload(_engine_result(cfg), cfg)
    work = next(x for x in base["ScheduleRoster"] if x["DayType"] == DAYTYPE_WORK)
    eid, d = work["EmployeeId"], work["WorkDate"]

    def drop(r):
        r.remove(eid, d)
        r.off[eid].add(d)

    res, _ = _rebuilt(cfg, _stored(base), drop)
    after = build_payload(res, cfg)
    row = next(x for x in after["ScheduleRoster"] if x["EmployeeId"] == eid and x["WorkDate"] == d)
    assert row["DayType"] == DAYTYPE_OFF and row["StartTime"] is None
    day = lambda p: next(x for x in p["ScheduleDailySummary"] if x["WorkDate"] == d)  # noqa: E731
    assert day(after)["RegularHours"] + day(after)["TrainingHours"] < day(base)["RegularHours"] + day(base)["TrainingHours"]
    assert day(after)["ScheduledStaffHours"] < day(base)["ScheduledStaffHours"]


def test_moving_a_shift_changes_times(cfg):
    base = build_payload(_engine_result(cfg), cfg)
    work = next(x for x in base["ScheduleRoster"] if x["DayType"] == DAYTYPE_WORK and x["EmploymentType"] == "PT")
    eid, d = work["EmployeeId"], work["WorkDate"]

    def move(r):
        r.remove(eid, d)
        r.add(eid, d, 10 * 60, 14 * 60, {"MANUAL"})

    res, _ = _rebuilt(cfg, _stored(base), move)
    row = next(x for x in build_payload(res, cfg)["ScheduleRoster"] if x["EmployeeId"] == eid and x["WorkDate"] == d)
    assert (row["StartTime"].hour, row["EndTime"].hour, float(row["Hours"])) == (10, 14, 4.0)


def _draft(cfg):
    """Rebuilt roster of an engine result + its rule check before any edit."""
    base = build_payload(_engine_result(cfg), cfg)
    stored = _stored(base)
    swi, _ = make_swi(cfg, team_a(), ())
    res = RunResult(store_id=swi.store.store_id, week_start=WEEK, issues=IssueLog(store_id=swi.store.store_id, week_start=WEEK), swi=swi)
    r, _ = rebuild_roster(res, stored, cfg)
    before, summary = check_roster(swi, r, cfg)
    return base, stored, swi, r, before, summary


def test_check_roster_flags_new_violations_of_an_edit_batch(cfg):
    base, stored, swi, r, before, s0 = _draft(cfg)
    ft = next(x for x in base["ScheduleRoster"] if x["DayType"] == DAYTYPE_WORK and x["EmploymentType"] == "FT")
    pt = next(x for x in base["ScheduleRoster"] if x["DayType"] == DAYTYPE_WORK and x["EmploymentType"] == "PT")
    # FT 10h shift (must be 8h) + PT shift removed, both in one batch
    apply_one(r, stored, ShiftEdit(ft["EmployeeId"], ft["WorkDate"], "set", "06:00", "16:00"))
    apply_one(r, stored, ShiftEdit(pt["EmployeeId"], pt["WorkDate"], "off"))
    after, s1 = check_roster(swi, r, cfg)
    violations, _ = diff_violations(before, after)
    new = [v for v in violations if v["isNew"]]
    assert any(v["rule"] == "Độ dài ca" and v["severity"] == ERR and "phải làm đúng 8h" in v["message"] for v in new)
    assert all(v["isNew"] for v in violations[:len(new)])                       # new ones listed first
    assert s1["laborHours"] != s0["laborHours"] and s1["tcphMin"] == s0["tcphMin"]


def test_no_edit_means_no_new_violation(cfg):
    _, _, swi, r, before, _ = _draft(cfg)
    violations, resolved = diff_violations(before, check_roster(swi, r, cfg)[0])
    assert not any(v["isNew"] for v in violations) and resolved == 0


def test_impossible_edits_are_refused(cfg):
    base, stored, _, r, _, _ = _draft(cfg)
    w = next(x for x in base["ScheduleRoster"] if x["DayType"] == DAYTYPE_WORK)
    with pytest.raises(EditError, match="giờ kết thúc phải sau"):
        apply_one(r, stored, ShiftEdit(w["EmployeeId"], w["WorkDate"], "set", "14:00", "10:00"))
    with pytest.raises(EditError, match="không thuộc tuần"):
        apply_one(r, stored, ShiftEdit(w["EmployeeId"], WEEK + timedelta(days=9), "off"))


def test_all_day_activity_blocks_a_manual_shift(cfg):
    """A shift on an all-day off-floor activity day is refused (OFF is still allowed)."""
    from auto_scheduling.models import BusyBlock

    base, stored, _, r, _, _ = _draft(cfg)
    w = next(x for x in base["ScheduleRoster"] if x["DayType"] == DAYTYPE_WORK)
    eid, d = w["EmployeeId"], w["WorkDate"]
    r.activity.setdefault(eid, {})[d] = BusyBlock(eid, d.weekday(), None, None, activity="TRAINING", activity_hours=8.0)
    with pytest.raises(EditError, match="hoạt động ngoài quầy cả ngày"):
        apply_one(r, stored, ShiftEdit(eid, d, "set", "07:00", "15:00"))
    apply_one(r, stored, ShiftEdit(eid, d, "off"))


def test_days_before_today_cannot_be_edited():
    """Today and later can be edited, yesterday and earlier cannot [DECISION 04-Dec-2026]."""
    today = WEEK + timedelta(days=2)
    refuse_past_days([ShiftEdit("A", today, "off"), ShiftEdit("A", WEEK + timedelta(days=3), "off")], today)   # today / tomorrow: ok
    with pytest.raises(EditError, match=r"ngày đã qua \(09/11, 10/11\)"):
        refuse_past_days([ShiftEdit("A", WEEK, "off"), ShiftEdit("B", WEEK + timedelta(days=1), "off"),
                          ShiftEdit("C", today, "off")], today)


def test_stored_secondment_day_that_no_longer_matches_is_reported(cfg):
    base = build_payload(_engine_result(cfg), cfg)
    stored = _stored(base)
    k = next(iter(stored))
    x = stored[k]
    stored[k] = StoredDay("Đi hỗ trợ", None, None, None, None, None, False, None, None, x.name)
    _, skipped = _rebuilt(cfg, stored)
    assert skipped and "Đi hỗ trợ" in skipped[0]
    assert WEEK + timedelta(days=6) >= k[1] >= WEEK
