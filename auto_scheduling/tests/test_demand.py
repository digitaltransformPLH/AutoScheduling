"""Forecast loader, time model, required headcount, coverage, planning window (SPEC 4.2-4.5, 5, 8.4, 9) on the
30-min grid of spec 001 (AC-06, AC-07, AC-09, AC-23, AC-24, AC-25)."""
from datetime import date, datetime

import pandas as pd
import pytest
from auto_scheduling.calendar import StoreCalendar
from auto_scheduling.config import Config
from auto_scheduling.demand.coverage import daily_tcph, evaluate_coverage
from auto_scheduling.demand.slots import build_slot_demand, daily_demand, peak_windows, round_half_up
from auto_scheduling.inputs.forecast import load_store_week_forecast, normalise_forecast
from auto_scheduling.issues import IssueLog
from auto_scheduling.models import Shift
from auto_scheduling.planning_window import check_planning_window
from conftest import WEEK, make_forecast, make_store


# ------------------------------------------------------------------ required headcount (SPEC 9 rewritten per 30-min slot, AC-09)
@pytest.mark.parametrize("tc,expected", [(24, 6), (10, 3), (6, 2), (3, 2), (15.545, 4), (0, 2), (18, 5), (22, 6)])
def test_ac09_tcph_required_staff_per_slot(tc, expected, cfg):
    """TCPH target 8, one 30-min slot: people = tc / 8 / 0.5 rounded half up, at least 2 (MOD inside).
    TC 24 -> 3h -> 6; TC 10 -> 1.25h -> 2.5 -> 3; TC 6 -> 0.75h -> 1.5 -> 2; TC 3 -> 2 (floor)."""
    store = make_store(tcph=8)
    df = pd.DataFrame({"date": [WEEK], "slot": [13 * 60], "forecast_tc": [tc]})
    d = build_slot_demand(df, store, cfg).iloc[0]
    assert d["required_staff"] == expected
    assert d["labor_hours"] == pytest.approx(tc / 8) and d["labor_people"] == pytest.approx(tc / 8 / 0.5)


def test_round_half_up_not_bankers():
    assert round_half_up(2.5) == 3 and round_half_up(4.5) == 5 and round_half_up(2.49) == 2
    assert round_half_up(0.75 / 0.5) == 2 and round_half_up(1.25 / 0.5) == 3      # float noise around .5


def test_build_slot_demand_refuses_cpch_without_cups(cfg):
    from auto_scheduling.demand.slots import DemandMethodNotReady
    df = pd.DataFrame({"date": [WEEK], "slot": [600], "forecast_tc": [10.0]})
    with pytest.raises(DemandMethodNotReady, match="CPCH chưa sẵn sàng"):
        build_slot_demand(df, make_store(), cfg.with_overrides(demand_method="cpch"), cpch_target=8)


def test_ac08_cpch_cups_and_people(cfg):
    """In-store 10 x 1.3 + delivery 4 x 1.8 = 20.2 cups; 20.2 / 8 / 0.5 = 5.05 -> 5 people."""
    df = pd.DataFrame([{"date": WEEK, "slot": 600, "tc_dine_in": 10.0, "tc_delivery": 4.0,
                        "cpt_instore": 1.3, "cpt_delivery": 1.8}])
    d = build_slot_demand(df, make_store(), cfg.with_overrides(demand_method="cpch"), cpch_target=8).iloc[0]
    assert d["cups"] == pytest.approx(20.2)
    assert d["labor_hours"] == pytest.approx(2.525)
    assert d["required_staff"] == 5


@pytest.mark.parametrize("cups,expected", [(10, 3), (2.6, 2), (0, 2)])
def test_ac09_cpch_required_staff_per_slot(cups, expected, cfg):
    """CPCH target 8: cups 10 -> 2.5 people -> 3; cups 2.6 -> 0.65 -> 1 -> floor 2; cups 0 -> 2."""
    df = pd.DataFrame([{"date": WEEK, "slot": 600, "cups": cups}])
    d = build_slot_demand(df, make_store(), cfg.with_overrides(demand_method="cpch"), cpch_target=8).iloc[0]
    assert d["required_staff"] == expected
    assert d["labor_hours"] == pytest.approx(cups / 8)


def test_golden_2019_wednesday_8am(cfg):
    """Store 2019, Wednesday 16/12/2026, 08:00 and 08:30: 3 then 4 people at CPCH 10.67."""
    from datetime import date
    day = date(2026, 12, 16)
    cpt_in, cpt_del = 131 / 108, 124 / 50
    rows = [
        {"date": day, "slot": 8 * 60, "tc_dine_in": 6.06608996289129, "tc_delivery": 2.906110478951389,
         "cpt_instore": cpt_in, "cpt_delivery": cpt_del},
        {"date": day, "slot": 8 * 60 + 30, "tc_dine_in": 9.156034567345174, "tc_delivery": 3.3658746350416204,
         "cpt_instore": cpt_in, "cpt_delivery": cpt_del},
    ]
    d = build_slot_demand(pd.DataFrame(rows), make_store(store_id="2019"), cfg.with_overrides(demand_method="cpch"),
                          cpch_target=10.67)
    assert list(d["required_staff"]) == [3, 4]
    assert d["cups"].sum() == pytest.approx(34.02, abs=0.02)


# ------------------------------------------------------------------ forecast loader (30 min, AC-06)
def _load(fc, store=None, cfg=None):
    store = store or make_store()
    log = IssueLog(store_id=store.store_id, week_start=WEEK)
    out = load_store_week_forecast(normalise_forecast(fc), StoreCalendar(store), WEEK, cfg or Config(), log)
    return out, log


def test_ac06_forecast_30min_slots_and_outside_rows():
    """Store 07:00-22:00: 30 slots per open day (07:00 .. 21:30); 06:30 and 22:00 dropped with INFO."""
    fc = make_forecast(hours=range(6, 23), tc=10)
    out, log = _load(fc)
    assert (out.groupby("date").size() == 30).all() and out["date"].nunique() == 7
    assert out["slot"].min() == 420 and out["slot"].max() == 21 * 60 + 30
    w = log.by_code("FORECAST_OUTSIDE_OPENING_HOURS")
    assert len(w) == 1 and w[0].severity == "INFO" and "06:30" in w[0].message and "22:00" in w[0].message
    assert "FORECAST_OUTSIDE_OPENING_HOURS" not in log.codes("WARNING")


def test_ac06_missing_slot_tc_zero_warning():
    fc = make_forecast()
    fc = fc[~((fc.forecast_date == pd.Timestamp(WEEK)) & (fc.slot_start == "13:30"))]
    out, log = _load(fc)
    row = out[(out.date == WEEK) & (out.slot == 13 * 60 + 30)]
    assert row["forecast_tc"].iloc[0] == 0 and row["is_missing_slot"].iloc[0]
    w = log.by_code("FORECAST_MISSING_SLOT")
    assert len(w) == 1 and w[0].severity == "WARNING" and "13:30–14:00" in w[0].message


def test_forecast_latest_run_used():
    old = make_forecast(tc=99, created_at="2026-11-10 08:00")
    new = make_forecast(tc=10, created_at="2026-11-11 08:00")
    out, log = _load(pd.concat([old, new]))
    assert set(out["forecast_tc"]) == {5}                  # latest run only (10 per hour = 5 per slot)
    assert "FORECAST_MULTIPLE_RUNS" in log.codes("INFO")


@pytest.mark.parametrize("mutate,code", [
    (lambda fc: pd.concat([fc, fc.head(1)]), "FORECAST_DUPLICATE_KEY"),
    (lambda fc: fc.assign(tc_p50=fc.tc_p50.where(fc.index != 0, -1)), "FORECAST_NEGATIVE_TC"),
    (lambda fc: fc[fc.forecast_date != pd.Timestamp(WEEK)], "FORECAST_MISSING_DAY"),
])
def test_ac06_forecast_errors(mutate, code):
    out, log = _load(mutate(make_forecast()))
    assert out.empty and code in log.codes("CRITICAL")


def test_ac06_hourly_forecast_is_refused():
    """The engine never reads the hourly forecast (sched.vw_engine_forecast): a frame without `slot` is an error."""
    from auto_scheduling.inputs.forecast import ForecastFormatError
    hourly = make_forecast().drop(columns=["slot"])
    with pytest.raises(ForecastFormatError):
        normalise_forecast(hourly)


def test_ac06_sql_loader_reads_30min_view_only():
    import inspect

    from auto_scheduling.inputs import sql_source
    src = inspect.getsource(sql_source.load_sql_inputs)
    assert "sched.vw_engine_forecast_30min" in src and "FROM sched.vw_engine_forecast WHERE" not in src


def test_ac07_quantile_column_of_the_slot(cfg):
    """TCPH uses the slot's quantile column as is (tc_p90 = 13 when tc_p50 = 10)."""
    fc = make_forecast(tc=20)                                    # tc_p50 = 10 per slot
    fc["tc_p90"] = 13.0
    out, _ = _load(fc, cfg=Config(forecast_quantile="tc_p90"))
    assert set(out["forecast_tc"]) == {13.0} and set(out["tc_p50"]) == {10.0}


def test_closed_sunday_not_required():
    store = make_store(closed_weekdays=frozenset({6}))
    fc = make_forecast()
    fc = fc[fc.forecast_date.dt.dayofweek != 6]
    out, log = _load(fc, store)
    assert not log.has_critical() and out["date"].nunique() == 6


def test_forecast_on_closed_day_ignored_with_info():
    """Store closed on Sunday but the model still forecasts it (2171): Sunday dropped, INFO with the TC for audit."""
    store = make_store(closed_weekdays=frozenset({6}))
    out, log = _load(make_forecast(), store)
    assert not log.has_critical() and out["date"].nunique() == 6
    assert all(pd.Timestamp(d).weekday() != 6 for d in out["date"])
    assert "FORECAST_ON_CLOSED_DAY" in log.codes("INFO")


# ------------------------------------------------------------------ time model / slot mapping (AC-23)
def test_window_and_slots(cal_07_22):
    assert (cal_07_22.setup_start, cal_07_22.clean_end) == (390, 1350)
    assert cal_07_22.operating_slots == list(range(420, 1320, 30)) and len(cal_07_22.operating_slots) == 30
    cal6 = StoreCalendar(make_store(opening=360))
    assert (cal6.setup_start, cal6.clean_end, len(cal6.operating_slots)) == (330, 1350, 32)


def test_ac23_slot_mapping_exact_half_hours(cal_07_22):
    """06:30-14:30 covers 07:00 .. 14:00 (15 slots, not 14:30); PT 10:00-14:00 covers 10:00 .. 13:30 (8 slots)."""
    open_ = [m for _, m in cal_07_22.covered_slots(390, 870)]
    assert open_ == list(range(420, 870, 30)) and len(open_) == 15 and 870 not in open_
    pt = [m for _, m in cal_07_22.covered_slots(600, 840)]
    assert pt == list(range(600, 840, 30)) and len(pt) == 8
    close = [m for _, m in cal_07_22.covered_slots(870, 1350)]
    assert close == list(range(870, 1320, 30))                                     # 14:30 .. 21:30
    assert sorted(set(open_) | set(close)) == cal_07_22.operating_slots           # MOD on every slot, no hand-over gap
    assert cal_07_22.is_opener(390) and cal_07_22.is_closer(870, 1350)
    assert cal_07_22.ft_open_shift() == (390, 870) and cal_07_22.ft_close_shift() == (870, 1350)


def test_ac23_manager_open_close_no_manager_gap(cal_07_22):
    store = make_store()
    rows = [{"store_id": "T001", "date": WEEK, "slot": m, "forecast_tc": 4.0, "is_peak_forecast": False}
            for m in cal_07_22.operating_slots]
    demand = build_slot_demand(pd.DataFrame(rows), store, Config())
    shifts = [Shift("M1", "T001", WEEK, 390, 870, is_manager=True), Shift("M2", "T001", WEEK, 870, 1350, is_manager=True),
              Shift("A", "T001", WEEK, 390, 870), Shift("B", "T001", WEEK, 870, 1350)]
    cov = evaluate_coverage(demand, shifts, cal_07_22)
    assert len(cov) == 30 and (cov["manager_gap"] == 0).all() and "MANAGER_GAP" not in set(cov["status"])


def test_24h_overnight_shift():
    cal = StoreCalendar(make_store(is_24h=True))
    assert cal.operating_slots == list(range(0, 1440, 30)) and len(cal.operating_slots) == 48
    slots = cal.covered_slots(22 * 60, 30 * 60)   # 22:00-06:00
    assert slots == [(0, m) for m in range(1320, 1440, 30)] + [(1, m) for m in range(0, 360, 30)]
    assert not cal.is_opener(0) and not cal.is_closer(840, 1440)


# ------------------------------------------------------------------ coverage
def _demand_one_slot(slot_tc=12.0):
    store = make_store()
    df = pd.DataFrame({"store_id": store.store_id, "date": [WEEK], "slot": [600], "forecast_tc": [slot_tc], "is_peak_forecast": [False]})
    return build_slot_demand(df, store, Config()), StoreCalendar(store)


def _shift(eid, mgr=False, bt=False, group="Regular", start=600, end=660, al=False):
    return Shift(eid, "T001", WEEK, start, end, labor_group=group, is_manager=mgr, can_act_as_manager=bt, is_paid_leave=al)


def test_mod_inside_required_staff():
    demand, cal = _demand_one_slot(12.0)   # 12 / 8 / 0.5 = 3 people
    assert demand["required_staff"].iloc[0] == 3
    ok = evaluate_coverage(demand, [_shift("M", mgr=True), _shift("A"), _shift("B")], cal).iloc[0]
    assert ok["status"] == "OK" and ok["staff_gap"] == 0 and ok["manager_gap"] == 0
    gap = evaluate_coverage(demand, [_shift("A"), _shift("B"), _shift("C")], cal).iloc[0]
    assert gap["status"] == "MANAGER_GAP"


def test_manager_rules_training_and_trainer():
    demand, cal = _demand_one_slot(8.0)
    r = evaluate_coverage(demand, [_shift("T", mgr=True, group="Training"), _shift("A")], cal).iloc[0]
    assert r["manager_gap"] == 1                      # Training manager is never MOD
    r = evaluate_coverage(demand, [_shift("BT1", bt=True), _shift("BT2", bt=True)], cal).iloc[0]
    assert r["scheduled_manager"] == 1 and r["manager_gap"] == 0   # acting capped at 1
    r = evaluate_coverage(demand, [_shift("M1", mgr=True), _shift("M2", mgr=True)], cal).iloc[0]
    assert r["scheduled_manager"] == 2 and r["status"] in ("OK", "OVERSTAFF")   # 2 MODs allowed
    r = evaluate_coverage(demand, [_shift("M1", mgr=True, al=True), _shift("A")], cal).iloc[0]
    assert r["scheduled_staff"] == 1 and r["manager_gap"] == 1      # AL never covers


def test_status_uses_rounded_need_not_fractional_labor(cal_07_22):
    # labor 3.90 people -> need 4; 4 scheduled = OK; 5 scheduled = OVERSTAFF
    d = WEEK
    demand = pd.DataFrame([{"store_id": "T001", "date": d, "slot": 420, "forecast_tc": 15.6, "is_peak_forecast": False,
                            "labor_hours": 1.95, "labor_people": 3.9, "required_staff": 4}])
    mk = lambda i, mgr=False: Shift(f"E{i}", "T001", d, 6 * 60 + 30, 14 * 60 + 30, is_manager=mgr)
    four = evaluate_coverage(demand, [mk(0, True), mk(1), mk(2), mk(3)], cal_07_22).iloc[0]
    assert four["status"] == "OK" and round(four["overstaff"], 2) == 0.1
    five = evaluate_coverage(demand, [mk(0, True), mk(1), mk(2), mk(3), mk(4)], cal_07_22).iloc[0]
    assert five["status"] == "OVERSTAFF"


def test_ac24_staff_gap_is_people_hours(cal_07_22):
    """1 person missing during 07:00-08:00 (2 slots) = 1 people-hour, not 2."""
    from auto_scheduling.output.tables import build_daily_kpi
    store = make_store()
    rows = [{"store_id": "T001", "date": WEEK, "slot": m, "hour": m // 60, "forecast_tc": 12.0 if m < 480 else 4.0,
             "is_peak_forecast": False, "day_type": "NORMAL", "forecast_run_id": "F1", "method_version": "M"} for m in cal_07_22.operating_slots]
    demand = build_slot_demand(pd.DataFrame(rows), store, Config())             # 07:00 + 07:30 need 3, the rest 2
    shifts = [Shift("M1", "T001", WEEK, 390, 870, is_manager=True), Shift("M2", "T001", WEEK, 870, 1350, is_manager=True),
              Shift("A", "T001", WEEK, 390, 870), Shift("B", "T001", WEEK, 870, 1350)]
    cov = evaluate_coverage(demand, shifts, cal_07_22)
    assert cov.loc[cov["slot"].isin([420, 450]), "staff_gap"].tolist() == [1, 1]

    from types import SimpleNamespace
    r = SimpleNamespace(store=store, dates=[WEEK], open_dates=[WEEK], all_shifts=lambda: shifts)   # minimal roster
    swi = SimpleNamespace(demand=demand, daily=daily_demand(demand, store, IssueLog()))
    day = build_daily_kpi(swi, r, cov.rename(columns={"is_peak_forecast": "is_peak"})).iloc[0]
    assert day["staff_gap_hours"] == pytest.approx(1.0)
    assert day["required_hours"] == pytest.approx(0.5 * (3 * 2 + 2 * 28))


def test_daily_tcph_counts_training_not_nso_and_al():
    """TCPH / CPCH hours = Regular + Training; NSO outside (24-Dec-2026), AL never counts."""
    daily = pd.DataFrame({"date": [WEEK], "adtc": [160.0]})
    shifts = [_shift("A", start=420, end=900), _shift("B", group="Training", start=420, end=900),
              _shift("C", group="NSO", start=420, end=660), _shift("D", start=420, end=900, al=True)]
    r = daily_tcph(daily, shifts).iloc[0]
    assert r["tcph"] == pytest.approx(160 / 16) and r["tcph_nso"] == pytest.approx(160 / 20)
    assert (r["labor_reg"], r["labor_train"], r["labor_nso"]) == (16, 8, 4)      # labor_train is part of labor_reg


def test_tcph_infeasible_warning():
    """30 slots x TC 5 = 150 / day; floor 2 people x 30 slots x 0.5h = 30h -> max achievable TCPH 5 < band floor 7.6."""
    store = make_store(tcph=8)
    df = pd.DataFrame({"date": [WEEK] * 30, "slot": range(420, 1320, 30), "forecast_tc": [5.0] * 30, "day_type": "NORMAL"})
    log = IssueLog()
    d = daily_demand(build_slot_demand(df, store, Config()), store, log).iloc[0]
    assert d["floor_hours"] == pytest.approx(30) and d["max_achievable_tcph"] == pytest.approx(150 / 30) and not d["target_feasible"]
    assert d["band_max_hours"] == pytest.approx(150 / 7.6) and d["band_min_hours"] == pytest.approx(150 / 8.4)
    assert d["required_staff_hours"] == pytest.approx(2 * 30 * 0.5)
    assert "TCPH_TARGET_INFEASIBLE" in log.codes("WARNING")


def test_ac25_peak_window_merge_and_extend():
    """People needed > 2 at 11:00-12:30 and 13:00-14:00: 30-min hole <= 60 -> merged 11:00-14:00 (3h), extended to
    >= 4h earlier first -> 10:00-14:00."""
    slots = list(range(420, 1320, 30))
    peak = set(range(660, 750, 30)) | set(range(780, 840, 30))          # 11:00, 11:30, 12:00 | 13:00, 13:30
    people = [3.0 if m in peak else 1.0 for m in slots]
    day = pd.DataFrame({"date": WEEK, "slot": slots, "labor_people": people,
                        "required_staff": [max(2, round(x)) for x in people]})
    ws = peak_windows(day, Config())
    assert [(w.start_min, w.end_min) for w in ws] == [(600, 840)]
    assert ws[0].source_slots == (660, 690, 720, 780, 810) and ws[0].hours == 4


def test_peak_windows_not_merged_over_long_gap():
    slots = list(range(420, 1320, 30))
    peak = {600, 630, 1080}                                               # 10:00-11:00 | 18:00
    day = pd.DataFrame({"date": WEEK, "slot": slots, "labor_people": [3.0 if m in peak else 1.0 for m in slots],
                        "required_staff": [3 if m in peak else 2 for m in slots]})
    ws = peak_windows(day, Config())
    assert [(w.start_min, w.end_min) for w in ws] == [(420, 660), (870, 1110)]   # each extended to 4h, earlier first


# ------------------------------------------------------------------ planning window
@pytest.mark.parametrize("week,ok", [(date(2026, 11, 16), False), (date(2026, 11, 23), True), (date(2026, 11, 24), False)])
def test_planning_window(week, ok):
    now = datetime(2026, 11, 16, 9, 0)     # Monday 09:00 Asia/Ho_Chi_Minh
    assert check_planning_window(week, Config(), IssueLog(), now=now) is ok


def test_planning_window_server_tz():
    from zoneinfo import ZoneInfo
    # Sunday 20:00 UTC = Monday 03:00 in Vietnam -> current week is 16-Nov
    now = datetime(2026, 11, 15, 20, 0, tzinfo=ZoneInfo("UTC"))
    assert check_planning_window(date(2026, 11, 16), Config(), IssueLog(), now=now) is False


def test_allow_past_weeks():
    assert check_planning_window(date(2026, 10, 26), Config(allow_past_weeks=True), IssueLog()) is True
