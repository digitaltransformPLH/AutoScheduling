from datetime import date

import pandas as pd
from auto_scheduling.sap_sync import _store_filter, to_frame


def test_to_frame_folds_year_end_periods_and_drops_future_months():
    raw = pd.DataFrame([
        {"store_id": "2030", "year": "2026", "month": "11", "labor_cost": "154900000", "revenue": "919000000"},
        {"store_id": "2030", "year": "2025", "month": "12", "labor_cost": "100", "revenue": "1000"},
        {"store_id": "2030", "year": "2025", "month": "13", "labor_cost": "50", "revenue": None},
        {"store_id": "2030", "year": "2027", "month": "1", "labor_cost": "1", "revenue": "1"},
    ])
    out = to_frame(raw, date(2026, 12, 18)).set_index("month_start")
    assert list(out.index) == [date(2025, 12, 1), date(2026, 11, 1)]
    assert out.loc[date(2025, 12, 1), "labor_cost"] == 150
    assert out.loc[date(2025, 12, 1), "revenue"] == 1000
    assert out.loc[date(2026, 11, 1), "labor_cost"] == 154_900_000


def test_store_filter_pads_profit_center():
    assert _store_filter(["2030"]) == "AND prctr IN ('0000002030')"
    assert _store_filter(None) == ""
