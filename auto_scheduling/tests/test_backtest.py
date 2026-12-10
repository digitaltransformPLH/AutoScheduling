"""Back-test: readers of actual data + scoring of rosters on the same demand (no database)."""
from datetime import timedelta

import pandas as pd
import pytest
from auto_scheduling.backtest import actuals as act
from auto_scheduling.backtest.evaluate import build_roster, demand_from_tc, find_violations, score_roster
from auto_scheduling.optimizer.greedy import optimise
from auto_scheduling.optimizer.preflight import build_templates
from auto_scheduling.output.attendance import write_attendance_file
from auto_scheduling.output.tables import build_schedule
from conftest import WEEK
from test_optimizer import make_swi, team_a


@pytest.fixture
def engine_week(cfg):
    swi, issues = make_swi(cfg, team_a())
    r = optimise(swi, build_templates(swi.calendar, swi.shift_codes, cfg, issues), cfg, issues)
    return swi, r


def test_read_actual_tc_headers_and_channels(tmp_path):
    p = tmp_path / "tc.xlsx"
    pd.DataFrame({"Mã CH": ["PL2184", "PL2184", "2184", None], "Ngày": ["09/11/2026", "09/11/2026", "09/11/2026", None],
                  "Giờ": ["07:00-08:00", "07:00-08:00", 8, None], "Số bill": [10, 5, 20, None]}).to_excel(p, index=False)
    df, rep = act.read_actual_tc(p)
    assert sorted(df.itertuples(index=False, name=None)) == [("2184", WEEK, 7, 15.0), ("2184", WEEK, 8, 20.0)]
    assert any("gộp" in w for w in rep.warnings)


def test_file2_roundtrip_scores_like_the_engine(cfg, tmp_path, engine_week):
    swi, r = engine_week
    sched = build_schedule(r, swi.shift_codes, cfg)
    path, errors = write_attendance_file(sched, swi.employees, swi.store, WEEK, swi.shift_codes, cfg, tmp_path)
    assert path is not None and not errors
    df, rep = act.read_file2(path, swi.shift_codes.frame)
    assert len(set(df["store_id"])) == 1 and not rep.warnings
    shifts = [(str(x.employee_id), x.date, int(x.start_min), int(x.end_min)) for x in df.itertuples(index=False) if x.day_type == "Làm"]
    engine_shifts = sorted((s.employee_id, s.date, s.start_min, s.end_min) for s in r.all_shifts())
    assert sorted(shifts) == engine_shifts
    dem = demand_from_tc(swi, None, cfg)
    a = score_roster("A", swi, build_roster(swi, shifts, {}, cfg)[0], dem, "Forecast", cfg)
    b = score_roster("B", swi, build_roster(swi, engine_shifts, {}, cfg)[0], dem, "Forecast", cfg)
    assert a.week == b.week


def test_score_on_actual_tc_and_violations(cfg, engine_week):
    swi, r = engine_week
    shifts = [(s.employee_id, s.date, s.start_min, s.end_min) for s in r.all_shifts()]
    base = score_roster("B", swi, build_roster(swi, shifts, {}, cfg)[0], demand_from_tc(swi, None, cfg), "Forecast", cfg)
    # actual demand twice the forecast -> more people needed, more gap, higher TCPH on the same roster
    hourly = swi.demand.groupby(["date", "hour"])["forecast_tc"].sum()        # actual TC is hourly (sched.actual_tc_hourly)
    tc = {(d, int(h)): 2 * float(v) for (d, h), v in hourly.items()}
    hi = score_roster("B", swi, build_roster(swi, shifts, {}, cfg)[0], demand_from_tc(swi, tc, cfg), "TC thực tế", cfg)
    assert hi.week["gap_hours"] > base.week["gap_hours"] and hi.week["tcph"] > base.week["tcph"]
    assert hi.week["labor_hours"] == base.week["labor_hours"]
    # a 10h PT shift, an unknown employee and a 7th FT day are reported
    d = WEEK + timedelta(days=1)
    bad = [x for x in shifts if not (x[0] == "PT1" and x[1] == d)] + [("PT1", d, 8 * 60, 18 * 60), ("X9", d, 9 * 60, 13 * 60)]
    ft_days = {x[1] for x in shifts if x[0] == "FT1"}
    bad += [("FT1", dd, 9 * 60, 17 * 60) for dd in r.dates if dd not in ft_days]
    rr, unknown = build_roster(swi, bad, {}, cfg)
    rules = {v["Quy định"] for v in find_violations(rr, cfg)}
    assert unknown == 1 and "Ca PT ngoài 4–8 giờ" in rules and "Quá 6 ngày/tuần" in rules


def test_read_attendance_skips_absent(tmp_path):
    p = tmp_path / "att.csv"
    pd.DataFrame({"Mã NV": ["6168143", "6075350"], "Ngày": ["2026-11-09", "2026-11-09"], "Giờ vào": ["06:58", None],
                  "Giờ ra": ["15:03", None]}).to_csv(p, index=False)
    df, rep = act.read_attendance(p, default_store="2184")
    assert len(df) == 1 and df.iloc[0]["start_min"] == 6 * 60 + 58 and df.iloc[0]["end_min"] == 15 * 60 + 3
    assert any("không đủ giờ" in w for w in rep.warnings)


def test_read_actual_tc_prefers_exact_header(tmp_path):
    # the template has "TC forecast (tham khảo)" before "TC": the actual column is "TC"
    p = tmp_path / "tpl.xlsx"
    pd.DataFrame({"Mã CH": ["2184"], "Ngày": [WEEK], "Giờ": [7], "TC forecast (tham khảo)": [10.0], "TC": [12]}).to_excel(p, index=False)
    df, _ = act.read_actual_tc(p)
    assert df.iloc[0]["tc"] == 12
