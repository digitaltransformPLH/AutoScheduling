"""Cập nhật lịch: keep the stored roster, re-plan only the shifts the changed inputs break (no database needed)."""
from dataclasses import replace
from datetime import timedelta

from auto_scheduling.edit import StoredDay
from auto_scheduling.issues import IssueLog
from auto_scheduling.output.db_writer import DAYTYPE_WORK, build_payload
from auto_scheduling.pipeline import RunResult
from auto_scheduling.timeutil import WEEKDAYS
from auto_scheduling.update import REASON_FILL, _changes, repair_roster
from conftest import WEEK
from test_edit import _engine_result, _stored
from test_optimizer import make_swi, team_a


def _res(cfg, busy=()):
    swi, _ = make_swi(cfg, team_a(), busy)
    return RunResult(store_id=swi.store.store_id, week_start=WEEK, issues=IssueLog(store_id=swi.store.store_id, week_start=WEEK), swi=swi)


def _repair(cfg, stored, busy=(), today=WEEK):
    r, dropped, gone, _ = repair_roster(_res(cfg, busy), stored, cfg, today)
    return r, dropped, _changes(r, stored, dropped, gone, today)


def _base(cfg):
    return _stored(build_payload(_engine_result(cfg), cfg))


def _a_shift(stored, eid_prefix, day_min=0):
    return next((k, v) for k, v in sorted(stored.items(), key=lambda kv: (kv[0][1], kv[0][0]))
                if k[0].startswith(eid_prefix) and v.day_type == DAYTYPE_WORK and (k[1] - WEEK).days >= day_min)


def test_no_input_change_keeps_every_shift(cfg):
    stored = _base(cfg)
    r, dropped, changes = _repair(cfg, stored)
    assert dropped == {} and changes == []
    for (eid, d), x in stored.items():
        if x.day_type == DAYTYPE_WORK:
            sh = r.shift_of(eid, d)
            assert sh is not None and r.is_locked(eid, d)


def test_new_busy_drops_only_that_shift_and_fills_the_gap(cfg):
    stored = _base(cfg)
    (eid, d), x = _a_shift(stored, "PT")
    busy = [(eid, WEEKDAYS[d.weekday()], "00:00", "24:00")]
    r, dropped, changes = _repair(cfg, stored, busy)
    assert dropped == {(eid, d): "Trùng giờ bận mới đăng ký"}
    assert r.shift_of(eid, d) is None
    mine = [c for c in changes if c["employeeId"] == eid]
    assert mine and mine[0]["newValue"] == "Không xếp ca" and mine[0]["reason"] == "Trùng giờ bận mới đăng ký"
    # every stored shift of the other days is still there, untouched
    for (e2, d2), y in stored.items():
        if y.day_type == DAYTYPE_WORK and d2 != d:
            sh = r.shift_of(e2, d2)
            assert sh is not None and (sh.start_min, sh.end_min) == (y.start, y.end if y.end > y.start else y.end + 1440)
    # only that day is re-planned
    assert all(c["workDate"] == d.isoformat() for c in changes)
    assert all(c["reason"] == REASON_FILL for c in changes if c["employeeId"] != eid)
    assert all(c["oldValue"] != c["newValue"] for c in changes)


def test_manual_shift_is_kept_and_past_days_are_frozen(cfg):
    stored = _base(cfg)
    (eid, d), x = _a_shift(stored, "PT", day_min=4)
    stored[(eid, d)] = replace(x, start=x.start + 30, end=x.end + 30, is_manual=True)      # SM moved it by 30 min
    (pe, pd_), px = _a_shift(stored, "FT")                                                  # a past-day shift
    busy = [(pe, WEEKDAYS[pd_.weekday()], "00:00", "24:00")]
    today = WEEK + timedelta(days=3)
    assert pd_ < today
    r, dropped, changes = _repair(cfg, stored, busy, today=today)
    sh = r.shift_of(eid, d)
    assert (sh.start_min, sh.end_min) == (x.start + 30, x.end + 30) and "MANUAL" in sh.tags
    assert (pe, pd_) not in dropped and all(c["workDate"] >= today.isoformat() for c in changes)


def test_new_employee_starts_tomorrow_without_weekly_off(cfg):
    """[DECISION 07-Dec-2026] An employee added mid-week (no stored row) is scheduled from the day after the update on:
    'Chưa vào làm' up to today, and an FT / manager gets no weekly OFF this week."""
    stored = _base(cfg)
    ft = next(eid for eid, _ in sorted(stored) if eid.startswith("FT"))
    pt = next(eid for eid, _ in sorted(stored) if eid.startswith("PT"))
    stored = {k: v for k, v in stored.items() if k[0] not in (ft, pt)}             # both are new to this store-week
    today = WEEK + timedelta(days=3)
    r, _, changes = _repair(cfg, stored, today=today)
    for eid in (ft, pt):
        for d in r.dates:
            if d <= today:
                assert r.shift_of(eid, d) is None and r.off_reason(eid, d) == "NOT_STARTED"
    assert all(c["workDate"] > today.isoformat() for c in changes if c["employeeId"] in (ft, pt))
    later = [d for d in r.open_dates if d > today]
    assert all(r.shift_of(ft, d) is not None for d in later)                      # no weekly OFF for the new FT
    assert not r.off.get(ft)
    # a second update keeps the 'Chưa vào làm' days even though the employee is now in the stored roster
    again = dict(stored)
    for d in r.dates:
        sh = r.shift_of(ft, d)
        again[(ft, d)] = (StoredDay(DAYTYPE_WORK, sh.start_min, sh.end_min, None, None, None, False, None, None, "FT")
                          if sh else StoredDay("Không xếp ca", None, None, None, "Chưa vào làm", None, False, None, None, "FT"))
    r2, *_ = repair_roster(_res(cfg), again, cfg, today + timedelta(days=1))
    assert all(r2.off_reason(ft, d) == "NOT_STARTED" for d in r.dates if d <= today)
