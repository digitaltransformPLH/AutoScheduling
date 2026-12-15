import pandas as pd
import pytest
from auto_scheduling.backtest.compare3 import _need, _staff_slots, read_palexy


def test_need_follows_the_cpch_rule_on_actual_cups():
    assert _need(0, 10) == 2            # minimum 2
    assert _need(10, 10) == 2           # 10 / 10 / 0.5 = 2
    assert _need(12.5, 10) == 3         # 2.5 -> round half up
    assert _need(33, 10) == 7           # 6.6 -> 7


def test_staff_slots_counts_people_per_half_hour_and_extra_shifts():
    from datetime import date
    sch = pd.DataFrame([{"employee_id": "1", "date": "2026-12-07", "start": "06:30", "end": "08:30", "is_paid_leave": False},
                        {"employee_id": "2", "date": "2026-12-07", "start": "07:00", "end": "08:00", "is_paid_leave": False},
                        {"employee_id": "3", "date": "2026-12-07", "start": "07:00", "end": "08:00", "is_paid_leave": True}])
    d = date(2026, 12, 7)
    slots, people = _staff_slots(sch, [(d, 420, 480, "x")])
    assert slots[(d, 390)] == 1 and slots[(d, 420)] == 3 and slots[(d, 450)] == 3 and slots[(d, 480)] == 1
    assert people[d] == 3               # paid leave is not a person on the floor


def test_read_palexy_parses_dates_and_cleans_names(tmp_path):
    f = tmp_path / "p.xlsx"
    pd.DataFrame({"Mã CH": ["PL2030"], "Mã nhân viên": ["06354356"], "Tên": ["Nguyễn  Bao·"], "Template": ["2003"],
                  "Ngày bắt đầu": ["14.12.2026"], "Ngày kết thúc": ["14.12.2026"], "Mã ca": ["1177"]}).to_excel(f, index=False)
    df = read_palexy(f)
    assert df.iloc[0]["name"] == "Nguyễn Bao" and str(df.iloc[0]["date"]) == "2026-12-14" and df.iloc[0]["code"] == "1177"


def test_read_palexy_rejects_a_file_without_enough_columns(tmp_path):
    f = tmp_path / "bad.xlsx"
    pd.DataFrame({"a": [1]}).to_excel(f, index=False)
    with pytest.raises(ValueError):
        read_palexy(f)
