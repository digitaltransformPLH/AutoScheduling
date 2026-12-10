"""Spec 001 phase P2: one 30-min grid for the engine (TCPH), demand-method switch, DB outputs, runtime.

AC-03, AC-05, AC-23, AC-24, AC-26, AC-27, AC-35; test names follow the AC ids (no database needed).
"""
import dataclasses
import time
from datetime import timedelta

import pandas as pd
import pytest
from auto_scheduling.calendar import StoreCalendar
from auto_scheduling.config import DEFAULT_CONFIG, SLOT_H
from auto_scheduling.inputs import demand_method as dm
from auto_scheduling.issues import IssueLog
from auto_scheduling.optimizer.greedy import optimise
from auto_scheduling.optimizer.preflight import build_templates
from auto_scheduling.optimizer.roster import Roster
from auto_scheduling.output.db_writer import HOURLY_COLS, SLOT_COLS, TABLE_COLS, WEEK_COLS, build_payload
from auto_scheduling.output.tables import build_daily_kpi, build_schedule, build_slot_coverage, roster_grid
from auto_scheduling.pipeline import RunResult
from auto_scheduling.planning_window import server_today
from auto_scheduling.timeutil import monday_of
from auto_scheduling.validation.kpi import compute_kpi
from auto_scheduling.validation.rules import validate_roster
from conftest import WEEK, make_store
from test_optimizer import make_emp, make_swi, team_a

from auto_scheduling import service


def _result(cfg, employees=None, store=None, tc=30.0):
    swi, issues = make_swi(cfg, employees or team_a(), tc=tc, store=store)
    templates = build_templates(swi.calendar, swi.shift_codes, cfg, issues)
    r = optimise(swi, templates, cfg, issues)
    validate_roster(r, swi.shift_codes, cfg, issues)
    res = RunResult(store_id=swi.store.store_id, week_start=WEEK, issues=issues, swi=swi, templates=templates, roster=r)
    res.schedule = build_schedule(r, swi.shift_codes, cfg)
    res.coverage = build_slot_coverage(swi, r, cfg)
    res.daily_kpi = build_daily_kpi(swi, r, res.coverage)
    res.grid = roster_grid(r, cfg)
    res.kpi = compute_kpi(res.coverage, res.schedule, res.daily_kpi, swi.store, issues)
    return res


def _fingerprint(res) -> tuple:
    shifts = tuple((s.employee_id, s.date, s.start_min, s.end_min, tuple(sorted(s.tags))) for s in res.roster.all_shifts())
    cov = tuple(res.coverage[["date", "slot", "required_staff", "scheduled_staff", "scheduled_manager", "status"]]
                .itertuples(index=False, name=None))
    issues = tuple((i.code, i.severity, i.message, i.date, i.slot) for i in res.issues)
    return shifts, cov, issues, res.kpi.as_dict().__repr__()


# ------------------------------------------------------------------ AC-23 / AC-24 on a scheduled week
def test_ac23_engine_shifts_cover_exact_half_hours(cfg):
    """Every shift is on :00 / :30 and credits exactly the half hours it is on the floor."""
    res = _result(cfg)
    cal = res.swi.calendar
    for sh in res.roster.all_shifts():
        assert sh.start_min % 30 == 0 and sh.end_min % 30 == 0
        slots = [m for off, m in cal.covered_slots(sh.start_min, sh.end_min) if off == 0]
        assert slots == [m for m in cal.operating_slots if sh.start_min <= m and m + 30 <= sh.end_min]
    # H11: manager open + close shifts leave no slot without MOD (no MANAGER_GAP at the 14:30 hand-over)
    assert (res.coverage["manager_gap"] == 0).all()
    assert "INVALID_MANAGER_COVERAGE" not in res.issues.codes()


def test_ac24_min_store_coverage_at_2130(cfg):
    """Only one person on 21:30 -> MIN_STORE_COVERAGE_VIOLATION at 21:30 (H13 per 30-min slot)."""
    swi, issues = make_swi(cfg, [make_emp("SM", "Store Manager"), make_emp("ASM", "Assistant Store Manager"),
                                 make_emp("PT1", "Crew member", "PT"), make_emp("PT2", "Crew member", "PT")])
    templates = build_templates(swi.calendar, swi.shift_codes, cfg, issues)
    r = Roster(swi.employees, swi.busy, swi.calendar, WEEK, templates, cfg)
    for d in r.open_dates:
        r.add("SM", d, 390, 870)                    # 06:30-14:30
        r.add("ASM", d, 870, 1350)                  # 14:30-22:30
        r.add("PT1", d, 390, 870)
        r.add("PT2", d, 870, 1290)                  # 14:30-21:30: 21:30 slot has the manager only
    log = IssueLog()
    validate_roster(r, swi.shift_codes, cfg, log)
    h13 = [i for i in log.by_code("MIN_STORE_COVERAGE_VIOLATION") if i.date == WEEK]
    assert len(h13) == 1 and h13[0].slot == 21 * 60 + 30 and "21:30–22:00" in h13[0].message


def test_ac24_objective_terms_in_people_hours(cfg):
    """1 person missing in one 30-min slot = 0.5 people-hour in the objective (not 1)."""
    res = _result(cfg)
    from auto_scheduling.optimizer.greedy import GreedyScheduler
    swi = res.swi
    g = GreedyScheduler(swi, build_templates(swi.calendar, swi.shift_codes, cfg, IssueLog()), cfg, IssueLog())
    d = g.r.open_dates[0]
    dem = g.demand[d]
    st = g.r.day_state(d)
    score = g.obj.day(d)
    missing = sum(dem.required[m] for m in dem.slots)                  # empty roster: everyone missing
    assert score.staff_gap == pytest.approx(missing * SLOT_H)
    assert score.manager_gap == pytest.approx(len(dem.slots) * SLOT_H)  # every slot without MOD = 15h for 07-22
    assert st.staff == {}


# ------------------------------------------------------------------ AC-26 edit check per slot
def test_ac26_check_roster_messages_per_slot(cfg):
    from auto_scheduling.edit import check_roster
    swi, issues = make_swi(cfg, [make_emp("SM", "Store Manager"), make_emp("ASM", "Assistant Store Manager"),
                                 make_emp("PT1", "Crew member", "PT"), make_emp("PT2", "Crew member", "PT")], tc=8.0)   # need = 2
    templates = build_templates(swi.calendar, swi.shift_codes, cfg, issues)
    r = Roster(swi.employees, swi.busy, swi.calendar, WEEK, templates, cfg)
    for d in r.open_dates:
        r.add("SM", d, 390, 870)
        r.add("ASM", d, 870, 1350)
        r.add("PT1", d, 390, 870)
        r.add("PT2", d, 870, 1290)
    out, summary = check_roster(swi, r, cfg)
    h13 = [v for v in out if v["rule"] == "Số người tối thiểu" and v["workDate"] == WEEK]
    assert h13 and "21:30–22:00" in h13[0]["message"]
    gaps = [v for v in out if v["rule"] == "Thiếu người theo nhu cầu" and v["workDate"] == WEEK]
    assert gaps and "thiếu 0.5 giờ-người" in gaps[0]["message"] and "(thiếu 1 người lúc 21:30–22:00)" in gaps[0]["message"]
    assert summary["method"] == "tcph" and {"cpch", "cpchMin", "cpchMax", "cpchTarget"} <= set(summary)
    assert {"tcph", "tcphMin", "tcphMax", "tcphTarget", "laborHours", "staffGapHours"} <= set(summary)


# ------------------------------------------------------------------ AC-27 DB payload
def test_ac27_slot_and_hourly_rows(cfg):
    res = _result(cfg)
    p = build_payload(res, cfg, created_by="t@x")
    assert list(TABLE_COLS) == ["ScheduleWeeks", "ScheduleRoster", "ScheduleDailySummary", "ScheduleHourlyCoverage",
                                "ScheduleSlotCoverage", "ScheduleIssues"]
    slots, hours = p["ScheduleSlotCoverage"], p["ScheduleHourlyCoverage"]
    assert len(slots) == 7 * 30 and len(hours) == 7 * 15                      # 07:00-22:00
    assert all(set(r) == set(SLOT_COLS) for r in slots) and all(set(r) == set(HOURLY_COLS) for r in hours)
    assert slots[0]["SlotStartMin"] == 420 and slots[0]["TimeSlot"] == "07:00-07:30" and slots[-1]["TimeSlot"] == "21:30-22:00"
    assert hours[0]["Slot"] == 7 and hours[0]["TimeSlot"] == "07:00-08:00"
    by = {(r["WorkDate"], r["SlotStartMin"]): r for r in slots}
    for h in hours:                                                          # Q-15 roll-up of the two half hours
        a, b = by[(h["WorkDate"], h["Slot"] * 60)], by[(h["WorkDate"], h["Slot"] * 60 + 30)]
        assert float(h["ForecastTc"]) == pytest.approx(float(a["ForecastTc"]) + float(b["ForecastTc"]), abs=0.06)
        assert h["NeededStaff"] == max(a["NeededStaff"], b["NeededStaff"])
        assert h["ScheduledStaff"] == min(a["ScheduledStaff"], b["ScheduledStaff"])
        assert h["ManagersOnDuty"] == min(a["ManagersOnDuty"], b["ManagersOnDuty"])
        assert h["MissingStaff"] == max(a["MissingStaff"], b["MissingStaff"])
    assert p["ScheduleWeeks"][0]["DemandMethod"] == "tcph" and "DemandMethod" in WEEK_COLS


def test_ac27_hourly_status_takes_the_worse_half(cfg):
    res = _result(cfg)
    cov = res.coverage
    i = cov.index[(cov["date"] == WEEK) & (cov["slot"] == 600)][0]
    cov.loc[i, "status"] = "MANAGER_GAP"
    p = build_payload(res, cfg, created_by="t@x")
    h = next(r for r in p["ScheduleHourlyCoverage"] if r["WorkDate"] == WEEK and r["Slot"] == 10)
    assert h["Status"] == "Thiếu quản lý"


def test_ac27_daily_hours_are_people_hours(cfg):
    res = _result(cfg)
    d = res.daily_kpi[res.daily_kpi["date"] == WEEK].iloc[0]
    day = res.coverage[res.coverage["date"] == WEEK]
    assert d["required_hours"] == pytest.approx(day["required_staff"].sum() * 0.5)
    assert d["staff_gap_hours"] == pytest.approx(day["staff_gap"].sum() * 0.5)


# ------------------------------------------------------------------ AC-01..AC-03 demand method switch
def test_demand_method_setting_resolution():
    """New schedules are always CPCH; only the CLI can ask for tcph (10/12: one engine)."""
    class Eng:                                       # sched.vw_demand_method_current -> 'tcph'
        def connect(self):
            return self

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def execute(self, *_):
            class R:
                @staticmethod
                def first():
                    return ("TCPH ",)
            return R()

    assert dm.resolve("cpch", "tcph", Eng()) == ("cpch", "cli")
    assert dm.resolve(None, "tcph", Eng()) == ("cpch", "fixed")             # env and table are ignored
    assert dm.resolve(None, " ", Eng()) == ("cpch", "fixed")
    assert dm.resolve(None, None, None) == ("cpch", "fixed")


def test_demand_method_setting_validate():
    assert dm.validate("TCPH") == "tcph"
    assert dm.validate("CPCH") == "cpch"
    with pytest.raises(dm.DemandMethodError, match="Cách tính nhu cầu không hợp lệ: cups \\(chỉ nhận cpch / tcph\\)"):
        dm.validate("cups")


def _service_patch(monkeypatch, method):
    updates, ran = [], []
    monkeypatch.setattr(service, "_update", lambda engine, run_id, **cols: updates.append(cols))
    monkeypatch.setattr(service, "run_store_week", lambda *a, **k: ran.append(a) or (_ for _ in ()).throw(RuntimeError("stop")))
    monkeypatch.setattr(service.dm, "read_current", lambda engine: method)
    return updates, ran


def test_env_and_table_method_are_ignored(monkeypatch):
    """Even a bad env value or a tcph table row cannot change the engine: new schedules are CPCH."""
    updates, ran = _service_patch(monkeypatch, "tcph")
    monkeypatch.setattr(service, "get_settings", lambda: type("S", (), {"allow_past_weeks": False, "demand_method": "cups"})())
    cfg = DEFAULT_CONFIG.with_overrides(allow_past_weeks=False)
    nxt = monday_of(server_today(cfg)) + timedelta(days=7)
    service.execute_run(1, "2030", nxt, None, "u", cfg, engine=object())
    assert updates[0]["DemandMethod"] == "cpch" and len(ran) == 1 and ran[0][2].demand_method == "cpch"


def test_cpch_written_to_engine_run(monkeypatch):
    updates, ran = _service_patch(monkeypatch, None)
    monkeypatch.setattr(service, "get_settings", lambda: type("S", (), {"allow_past_weeks": False, "demand_method": None})())
    cfg = DEFAULT_CONFIG.with_overrides(allow_past_weeks=False)
    nxt = monday_of(server_today(cfg)) + timedelta(days=7)
    service.execute_run(1, "2030", nxt, None, "u", cfg, engine=object())
    assert updates[0] == {"Status": "running", "StartedAt": updates[0]["StartedAt"], "DemandMethod": "cpch"}
    assert len(ran) == 1 and ran[0][2].demand_method == "cpch"              # cfg passed to the engine


# ------------------------------------------------------------------ AC-05 deterministic
def test_demand_method_deterministic(cfg):
    """Same input + same method -> identical roster, slot coverage, KPI and issues, whatever ran before (AC-05).
    CPCH is phase P3: here a refused CPCH attempt sits between two TCPH runs and must not change anything."""
    from auto_scheduling.demand.slots import DemandMethodNotReady, build_slot_demand
    first = _fingerprint(_result(cfg.with_overrides(demand_method="tcph")))
    swi, _ = make_swi(cfg, team_a())
    with pytest.raises(DemandMethodNotReady):
        build_slot_demand(swi.demand, swi.store, cfg.with_overrides(demand_method="cpch"))
    second = _fingerprint(_result(cfg.with_overrides(demand_method="tcph")))
    third = _fingerprint(_result(cfg.with_overrides(demand_method="tcph")))
    assert first == second == third


# ------------------------------------------------------------------ AC-35 runtime
def _team(n_pt=10):
    return ([make_emp("SM", "Store Manager"), make_emp("ASM", "Assistant Store Manager"), make_emp("SS", "Shift Supervisor"),
             make_emp("SS2", "Shift Supervisor"), make_emp("FT1", "Crew member"), make_emp("FT2", "Crew member"),
             make_emp("FT3", "Crew member")]
            + [make_emp(f"PT{i}", "Crew member", "PT") for i in range(n_pt)]
            + [make_emp("NSO1", "Crew member", "PT", "NSO")])


@pytest.mark.parametrize("label,store", [
    ("07-22", make_store()),
    ("06-22", make_store(opening=360)),
    ("24h", make_store(is_24h=True)),
])
def test_ac35_runtime_per_store_week(cfg, label, store):
    """3 standard store-weeks (07-22, 06-22, 24h): the 30-min engine stays far below 60 s per store-week on the dev
    machine. (The <= 2.5x ratio against the 60-min engine is measured on the pilot store-weeks by
    `backtest --compare-baseline`, T-24.)"""
    t0 = time.perf_counter()
    res = _result(cfg, employees=_team(), store=store, tc=45.0)
    elapsed = time.perf_counter() - t0
    assert res.roster is not None and len(res.coverage) == 7 * len(StoreCalendar(store).operating_slots)
    assert elapsed <= 60, f"{label}: {elapsed:.1f}s"


def test_slot_constants_consistent():
    from auto_scheduling.config import SLOT_MINUTES, Config
    assert SLOT_MINUTES == 30 and SLOT_H == 0.5 and Config().slot_minutes == 30
    assert pd.Timedelta(minutes=SLOT_MINUTES) / pd.Timedelta(hours=1) == SLOT_H


def test_ac35_hypothetical_state_equals_full_recompute(cfg):
    """The incremental day_state (cached state +/- moved shifts) gives the same counts as a fresh roster."""
    res = _result(cfg)
    r = res.roster
    d = r.open_dates[2]
    sh = next(s for s in r.all_shifts() if s.date == d)
    extra = [dataclasses.replace(sh, start_min=600, end_min=840)]
    hyp = r.day_state(d, extra=extra, without={(sh.employee_id, d)})
    r.remove(sh.employee_id, d)
    for x in extra:
        r.add(x.employee_id, d, x.start_min, x.end_min)
    r.invalidate()
    full = r.day_state(d)
    keep = lambda m: {k: v for k, v in m.items() if v}                                   # noqa: E731
    assert keep(hyp.staff) == keep(full.staff) and keep(hyp.mod) == keep(full.mod) and keep(hyp.acting) == keep(full.acting)
    assert {k: sorted(v) for k, v in hyp.people.items() if v} == {k: sorted(v) for k, v in full.people.items() if v}
    assert (hyp.hours_reg, hyp.n_shifts, hyp.openers, hyp.closers) == pytest.approx(
        (full.hours_reg, full.n_shifts, full.openers, full.closers))
