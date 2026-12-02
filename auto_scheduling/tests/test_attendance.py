"""Payroll attendance file (bảng chấm công HR) -> sched.actual_attendance rows [DECISION 01-Dec-2026]."""
from datetime import date

import pandas as pd
from auto_scheduling.backtest.attendance import is_pt_dept, payroll_period, period_of, read_attendance_pay, store_of

HEAD = ["Mã nhân viên", "Tên Nhân viên", "Phòng Ban", "Cost Center", "Vị trí", "Ngày", "Ngày lễ", "Mã ca", "Số giờ trong ca",
        "Giờ bắt đầu thực tế 1", "Giờ kết thúc thực tế 1", "Giờ công thực tế", "Công hưởng lương", "Nghỉ hưởng lương (Giờ)",
        "Giờ công đêm", "Ngày công ăn ca", "OT1 Ngày Thường Ca Ngày", "OT5 Ngày Lễ Ca Ngày", "Giờ công hưởng lương"]


def test_store_and_pt_from_department():
    assert store_of("PLH | 2184_3P | HCM - Celadon", None) == "2184" and is_pt_dept("PLH | 2184_3P | HCM - Celadon")
    assert store_of("PLH | 2184 | HCM - Celadon", None) == "2184" and not is_pt_dept("PLH | 2184 | HCM - Celadon")
    assert store_of("", "0002030001") == "2030"


def test_payroll_period():
    assert payroll_period("2026-11") == (date(2026, 10, 26), date(2026, 11, 25))
    assert payroll_period("2026-01") == (date(2025, 12, 26), date(2026, 1, 25))
    assert period_of(date(2026, 11, 25)) == "2026-11" and period_of(date(2026, 11, 26)) == "2026-12"
    assert period_of(date(2026, 12, 31)) == "2027-01"


def test_read_attendance_pay(tmp_path):
    rows = [
        ["6072141", "A", "PLH | 2184 | HCM - Celadon", "0002184001", "Giám sát ca", "2026-10-27", "", "1194", 8, "15:00:00", "23:02:00",
         7.5, 1, 0, 1, 1, 0, 0, 8],
        ["6072141", "A", "PLH | 2184 | HCM - Celadon", "0002184001", "Giám sát ca", "2026-10-26", "", "OFF", 0, "", "", 0, 0, 0, 0, 0, 0, 0, 0],
        ["6125284", "B", "PLH | 2184_3P | HCM - Celadon", "0002184001", "Nhân viên part-time", "2026-11-24", "X", "1180", 6, "22:00:00",
         "02:00:00", 4, 0.5, 0, 4, 1, 0, 4, 4],
    ]
    p = tmp_path / "cc.xlsx"
    pd.DataFrame(rows, columns=HEAD).to_excel(p, index=False)
    att, ros, rep = read_attendance_pay(p)
    assert rep.rows == 3 and rep.stores == {"2184"}
    a = att.set_index(["employee_id", "date"])
    ft = a.loc[("6072141", date(2026, 10, 27))]
    assert not ft["is_pt"] and ft["paid_days"] == 1 and ft["paid_hours"] == 8 and ft["meal_days"] == 1 and ft["start_min"] == 900
    pt = a.loc[("6125284", date(2026, 11, 24))]
    assert pt["is_pt"] and pt["is_holiday"] and pt["ot_hours"] == 4 and pt["end_min"] == 26 * 60     # past midnight
    r = ros.set_index(["employee_id", "date"])
    assert r.loc[("6072141", date(2026, 10, 26)), "day_type"] == "OFF" and r.loc[("6072141", date(2026, 10, 27)), "day_type"] == "Làm"
