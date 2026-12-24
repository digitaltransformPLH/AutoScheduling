"""ISB -> CPCH target and channel scaling (spec 001 AC-07, AC-18)."""
import pytest
from auto_scheduling.demand.cpch import IsbPerson, cpch_target, employee_isb, round_isb, scale_channels, store_isb


def _levels(*nums):
    names = ("TEA_COFFEE", "TOPPING", "BREAD", "CASHIER", "LOBBY", "PRESENTER")
    return dict(zip(names, nums, strict=True))


def test_ac18_isb_excludes_nso_inactive_and_borrowed():
    people = [
        IsbPerson("Regular", _levels(3, 3, 2, 2, 1, 1)),          # 2.0
        IsbPerson("Regular", None),                                 # not assessed = 1.0
        IsbPerson("Regular", _levels(3, 3, 3, 3, 3, 3)),          # 3.0
        IsbPerson("NSO", _levels(3, 3, 3, 3, 3, 3)),
        IsbPerson("Regular", _levels(3, 3, 3, 3, 3, 3), active=False),
        IsbPerson("Regular", _levels(3, 3, 3, 3, 3, 3), borrowed=True),
    ]
    assert store_isb(people) == 2.00
    assert cpch_target(2.00) == pytest.approx(9.00)
    assert cpch_target(store_isb([IsbPerson("Regular", None)])) == pytest.approx(8.00)
    assert cpch_target(store_isb([])) == pytest.approx(8.00)
    assert cpch_target(store_isb([IsbPerson("Regular", _levels(3, 3, 3, 3, 3, 3))])) == pytest.approx(10.00)


def test_store_2019_isb_rounds_before_the_target():
    """15 Regular ISBs from the live chart: mean 2.777... rounds to 2.78, target 9.78."""
    isbs = [17 / 6] * 5 + [3.0] * 5 + [2.5] * 3 + [16 / 6, 14 / 6]
    assert round_isb(sum(isbs) / len(isbs)) == 2.78
    assert cpch_target(2.78) == pytest.approx(9.78)
    assert employee_isb(None) == 1.0


def test_isb_counts_training():
    """Training = new employee of the store: in the ISB (not assessed = level 1), so the target follows [24-Dec-2026]."""
    reg = [IsbPerson("Regular", _levels(3, 3, 3, 3, 3, 3))] * 3
    assert store_isb(reg) == 3.0 and store_isb([*reg, IsbPerson("NSO", None)]) == 3.0
    assert store_isb([*reg, IsbPerson("Training", None)]) == 2.5


def test_ac19_ac20_cpch_band():
    """Week cups 4000 at target 9.5 -> hours 401.0–443.2. A day of 200 cups on 30 slots cannot reach the floor."""
    from datetime import date

    import pandas as pd
    from auto_scheduling.demand.slots import daily_demand
    from auto_scheduling.issues import IssueLog
    from conftest import make_store

    store = make_store(demand_method="cpch", cpch_target=9.5, tcph_target=8, min_staff_per_slot=2)
    assert store.prod_floor == pytest.approx(9.025)
    assert store.prod_ceiling == pytest.approx(9.975)
    day = date(2026, 12, 14)
    slots = list(range(7 * 60, 22 * 60, 30))
    rows = [{"date": day, "slot": s, "forecast_tc": 200 / len(slots), "cups": 200 / len(slots), "labor_hours": 0.1,
             "required_staff": 2, "day_type": "NORMAL"} for s in slots]
    issues = IssueLog()
    daily = daily_demand(pd.DataFrame(rows), store, issues)
    assert float(daily["band_min_hours"].iloc[0]) == pytest.approx(200 / 9.975, abs=0.05)
    assert float(daily["band_max_hours"].iloc[0]) == pytest.approx(200 / 9.025, abs=0.05)
    assert "CPCH_TARGET_INFEASIBLE" in issues.codes("WARNING")
    # 420h on 4000 cups is inside the week band; 450h is below the floor ("thấp")
    assert 9.025 <= 4000 / 420 <= 9.975
    assert 4000 / 450 < 9.025


def test_missing_cup_rate_is_critical():
    from datetime import date

    import pandas as pd
    from auto_scheduling.inputs.cup_per_tc import annotate_cups
    from auto_scheduling.issues import IssueLog

    day = date(2026, 12, 16)
    fc = pd.DataFrame([{"date": day, "slot": 480, "hour": 8, "forecast_tc": 10.0, "tc_dine_in": 7.0,
                        "tc_delivery": 3.0, "tc_p50": 10.0, "day_type": "NORMAL", "event_key": None}])
    issues = IssueLog()
    annotate_cups(fc, pd.DataFrame(columns=["Channel", "Weekday", "Hour", "CupPerTc", "FallbackLevel", "Bills"]),
                  {}, issues, "2019")
    assert "CUP_PER_TC_MISSING" in issues.codes("CRITICAL")


def test_cpch_band_matches_dotnet_appsettings():
    import json
    from pathlib import Path

    from auto_scheduling.config import DEFAULT_CONFIG

    root = Path(__file__).resolve().parents[2]
    cfg = json.loads((root / "apps" / "api" / "appsettings.json").read_text(encoding="utf-8"))
    assert cfg["Scheduling"]["CpchBandPct"] == DEFAULT_CONFIG.cpch_band_pct


def test_ac07_channel_scale():
    instore, delivery, note = scale_channels(7, 3, 10, 13)
    assert (instore, delivery, note) == pytest.approx((9.1, 3.9, None))
    instore, delivery, note = scale_channels(6, 3, 10, 10)
    assert instore == pytest.approx(6.666666, abs=1e-4)
    assert delivery == pytest.approx(3.333333, abs=1e-4)
    assert note == "FORECAST_CHANNEL_MISMATCH"
    assert scale_channels(0, 0, 0, 2, day_in=0, day_del=0)[:2] == (2, 0)
    instore, delivery, _ = scale_channels(0, 0, 0, 2, day_in=6, day_del=3)
    assert instore == pytest.approx(2 * 6 / 9) and delivery == pytest.approx(2 * 3 / 9)


def test_report_range_8_10_leaves_optimizer_band():
    """Coverage first reports against 8-10 (every store); the band hours the optimizer reads stay target +-5%."""
    from datetime import date

    import pandas as pd
    from auto_scheduling.demand.slots import daily_demand
    from auto_scheduling.issues import IssueLog
    from auto_scheduling.validation.kpi import compute_kpi
    from conftest import make_store

    base = dict(demand_method="cpch", cpch_target=9.78, tcph_target=0, min_staff_per_slot=2)
    day = date(2026, 12, 14)
    slots = list(range(7 * 60, 22 * 60, 30))
    rows = [{"date": day, "slot": s, "forecast_tc": 8, "cups": 250 / len(slots), "labor_hours": 1.0, "required_staff": 2,
             "scheduled_staff": 2, "scheduled_manager": 1, "day_type": "NORMAL"} for s in slots]
    df = pd.DataFrame(rows)
    out = {}
    for name, rng in (("band", None), ("range", (8.0, 10.0))):
        store = make_store(**base, cpch_range=rng)
        issues = IssueLog()
        daily = daily_demand(df, store, issues)
        assert float(daily["band_max_hours"].iloc[0]) == pytest.approx(250 / (9.78 * 0.95))
        assert bool(daily["target_feasible"].iloc[0]) is (rng is not None)      # 250 / 30h = 8.33
        kdf = pd.DataFrame([{"labor_reg": 30.0, "adtc": 240.0, "cups": 250.0}])
        sch = pd.DataFrame(columns=["is_paid_leave", "hours", "employment_type", "employee_id", "date", "employee_name"])
        gaps = df.assign(staff_gap=0, manager_gap=0, overstaff=0)
        out[name] = compute_kpi(gaps, sch, kdf, store, issues).cpch_in_band
    assert out == {"band": False, "range": True}
