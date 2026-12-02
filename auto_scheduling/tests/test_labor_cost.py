"""Estimated labor cost of a roster from SAP monthly averages [DECISION 30-Nov-2026]."""
import pandas as pd
import pytest
from auto_scheduling.labor_cost import WORK_DAYS_PER_MONTH, LaborRate, compute_rates, estimate_labor_cost, read_sap_monthly
from auto_scheduling.optimizer.greedy import optimise
from auto_scheduling.optimizer.preflight import build_templates
from test_optimizer import make_swi, team_a

RATE = LaborRate("T001", pd.Timestamp("2026-01-01").date(), ft_daily_cost=500_000, pt_hourly_rate=30_000, avg_ticket=100_000)


def _roster(cfg):
    swi, issues = make_swi(cfg, team_a())
    return optimise(swi, build_templates(swi.calendar, swi.shift_codes, cfg, issues), cfg, issues)


def test_cost_is_ft_days_plus_pt_hours(cfg):
    r = _roster(cfg)
    tc = {d: 200.0 for d in r.dates}
    lc = estimate_labor_cost(r, RATE, None, tc)
    for d in r.open_dates:
        ft_days = sum(1 for e in r.emps.values() if e.is_fixed and (r.shift_of(e.employee_id, d) or d in r.al.get(e.employee_id, ())))
        pt_hours = sum(r.shift_of(e.employee_id, d).hours for e in r.emps.values()
                       if not e.is_fixed and r.shift_of(e.employee_id, d) is not None)
        day = lc.days[d]
        assert day["ft"] == round(ft_days * 500_000) and day["pt"] == round(pt_hours * 30_000)
        assert day["revenue"] == 20_000_000 and day["pct"] == round(100 * day["total"] / 20_000_000, 1)
    assert lc.week["total"] == sum(v["total"] for v in lc.days.values())
    assert lc.week["revenue"] == 20_000_000 * len(r.dates)


def test_position_weights_keep_the_store_total(cfg):
    r = _roster(cfg)
    flat = estimate_labor_cost(r, RATE, None, {})
    weighted = estimate_labor_cost(r, RATE, {"Store Manager": 2.0, "Shift Supervisor": 1.5}, {})
    own_fixed = [e for e in r.emps.values() if e.is_fixed and not e.is_borrowed]
    if {e.position_display for e in own_fixed} <= {"Store Manager", "Shift Supervisor", "Crew Member"} and len(own_fixed) > 1:
        # each FT works the same number of days -> total FT cost unchanged by weights
        days = {sum(1 for d in r.open_dates if r.shift_of(e.employee_id, d) or d in r.al.get(e.employee_id, ())) for e in own_fixed}
        if len(days) == 1:
            assert weighted.week["ft"] == pytest.approx(flat.week["ft"], abs=10)
    assert weighted.week["pt"] == flat.week["pt"]


def test_no_ticket_means_no_revenue(cfg):
    r = _roster(cfg)
    lc = estimate_labor_cost(r, LaborRate("T001", RATE.effective_from, 500_000, 30_000, None), None, {d: 100.0 for d in r.dates})
    assert lc.week["revenue"] is None and lc.week["pct"] is None and lc.week["total"] > 0


def test_compute_rates_chain_and_store(tmp_path):
    sap = pd.DataFrame({"Mã CH": ["A", "A", "B"], "Tháng": [1, 2, 1], "Doanh thu (TK 511)": [1e9, 1e9, 5e8],
                        "Thời vụ 3P Adecco (…1170)": [40e6, 20e6, 10e6], "Tổng CP nhân viên (641170*)": [140e6, 120e6, 60e6]})
    p = tmp_path / "sap.xlsx"
    with pd.ExcelWriter(p) as w:
        sap.to_excel(w, sheet_name="Theo tháng", index=False)
    s = read_sap_monthly(p)
    assert list(s.columns) == ["store_id", "month", "revenue", "pt_cost", "total_cost", "meal_cost"]
    assert s["meal_cost"].isna().all()              # optional column absent
    g = compute_rates(s, {"A": (4, 10), "B": (2, 5)}, pt_hours_per_week=20).set_index("store_id")
    # A: in-house 100M/month, B: 50M/month -> chain 150M / 6 people / 26 days
    assert g.loc["A", "ft_daily"] == pytest.approx(150e6 / 6 / WORK_DAYS_PER_MONTH)
    assert g.loc["A", "ft_daily_store"] == pytest.approx(100e6 / 4 / WORK_DAYS_PER_MONTH)
    # PT: (30M + 10M) / (15 people x 20h x 52/12)
    assert g.loc["B", "pt_rate"] == pytest.approx(40e6 / (15 * 20 * 52 / 12))
    g2 = compute_rates(s, {"A": (4, 10), "B": (2, 5)}, 20, {"B": 28_000}, ft_scope="store").set_index("store_id")
    assert g2.loc["B", "pt_rate"] == 28_000 and g2.loc["B", "ft_daily"] == pytest.approx(50e6 / 2 / WORK_DAYS_PER_MONTH)


def test_meals_are_per_day_worked_for_ft_and_pt(cfg):
    r = _roster(cfg)
    base = estimate_labor_cost(r, RATE, None, {})
    meal = estimate_labor_cost(r, LaborRate("T001", RATE.effective_from, 500_000, 30_000, 100_000, meal_daily_cost=10_000), None, {})
    for d in r.open_dates:
        ft_work = sum(1 for e in r.emps.values() if e.is_fixed and r.shift_of(e.employee_id, d) is not None)
        pt_work = sum(1 for e in r.emps.values() if not e.is_fixed and r.shift_of(e.employee_id, d) is not None)
        assert meal.days[d]["ft"] - base.days[d]["ft"] == ft_work * 10_000      # paid leave: no meal
        assert meal.days[d]["pt"] - base.days[d]["pt"] == pt_work * 10_000


def test_compute_rates_split_by_attendance(tmp_path):
    """Full COL [DECISION 01-Dec-2026]: PT = 1170 / PT paid hours, meals = 1210 / meal days, FT = rest / FT paid days."""
    sap = pd.DataFrame({"Mã CH": ["A", "A", "B"], "Tháng": [1, 2, 1], "Doanh thu": [1e9, 1e9, 5e8], "Thời vụ": [40e6, 20e6, 10e6],
                        "Ăn ca (6411701210)": [4e6, 2e6, 1e6], "Tổng CP nhân viên": [140e6, 120e6, 60e6]})
    p = tmp_path / "sap.xlsx"
    sap.to_excel(p, sheet_name="Theo tháng", index=False)
    s = read_sap_monthly(p)
    att = {"A": {"period": "2026-02", "ft_days": 100.0, "pt_hours": 1000.0, "meal_days": 300.0}}
    g = compute_rates(s, {"A": (4, 10), "B": (2, 5)}, 20, attendance=att).set_index("store_id")
    # A monthly: total 130M, PT 30M, meals 3M -> FT 97M
    assert g.loc["A", "pt_rate"] == pytest.approx(30e6 / 1000)
    assert g.loc["A", "meal_daily"] == pytest.approx(3e6 / 300)
    assert g.loc["A", "ft_daily"] == pytest.approx(97e6 / 100)
    assert g.loc["A", "source"] == "chấm công kỳ 2026-02"
    # B without attendance keeps the estimate (meals inside the FT day cost)
    assert g.loc["B", "source"] == "ước tính" and g.loc["B", "meal_daily"] != g.loc["B", "meal_daily"]


def test_one_hourly_rate_times_paid_hours(cfg):
    """[DECISION 02-Dec-2026] planned COL = hourly rate x scheduled paid hours (shifts + paid leave), FT and PT alike."""
    r = _roster(cfg)
    lc = estimate_labor_cost(r, LaborRate("T001", RATE.effective_from, 500_000, 30_000, 100_000, hourly_cost=50_000), None, {})
    for d in r.open_dates:
        def hours(fixed, d=d):
            return sum((r.shift_of(e.employee_id, d).hours if r.shift_of(e.employee_id, d) is not None
                        else cfg.al_paid_hours if d in r.al.get(e.employee_id, ()) else 0)
                       for e in r.emps.values() if e.is_fixed == fixed)
        assert lc.days[d]["ft"] == round(hours(True) * 50_000) and lc.days[d]["pt"] == round(hours(False) * 50_000)


def test_compute_rates_hourly_from_attendance(tmp_path):
    sap = pd.DataFrame({"Mã CH": ["A", "A"], "Tháng": [1, 2], "Doanh thu": [1e9, 1e9], "Thời vụ": [40e6, 20e6],
                        "Tổng CP nhân viên": [140e6, 120e6]})
    p = tmp_path / "sap.xlsx"
    sap.to_excel(p, sheet_name="Theo tháng", index=False)
    att = {"A": {"period": "2026-02", "ft_days": 100.0, "pt_hours": 1000.0, "meal_days": 300.0, "paid_hours": 2600.0}}
    g = compute_rates(read_sap_monthly(p), {"A": (4, 10)}, 20, attendance=att).set_index("store_id")
    assert g.loc["A", "hourly"] == pytest.approx(130e6 / 2600) and g.loc["A", "paid_hours"] == 2600
