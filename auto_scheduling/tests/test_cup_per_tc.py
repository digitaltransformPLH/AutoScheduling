"""Cup per TC window + fallback (R-08, R-09, AC-12–AC-14), golden store 2019 (AC-38) and special-day uplift
(R-10, AC-39, AC-40). Fixed fake data, no Databricks / DB."""
from datetime import date, timedelta

import pandas as pd
import pytest
from auto_scheduling.cup_sync import (
    CHAIN,
    baseline_days,
    compute_cup_per_tc,
    compute_uplift,
    cup_sql,
    day_sql,
    load_window,
    pick_uplift,
    same_weekday_window,
    special_day_cup_per_tc,
    uplift_days,
    uplift_events,
)

TODAY = date(2026, 12, 9)                    # Wed
MEGA_1111 = date(2026, 11, 11)
TEACHERS = "VIETNAMESE_TEACHERS_DAY"
AC14_WED = [date(2026, 12, 2), date(2026, 11, 25), date(2026, 11, 18), date(2026, 11, 4),
            date(2026, 10, 28), date(2026, 10, 21), date(2026, 10, 14), date(2026, 10, 7)]


def _special_days() -> pd.DataFrame:
    """Seed of migration 0023 (day = month MEGA, 20/11 SOCIAL before 26/10/2026) + forecast days (11/11, 20/11, 12/12/2026)."""
    rows = [(date(y, m, m), "MEGA", "MEGA") for y in (2024, 2025, 2026) for m in range(1, 13) if date(y, m, m) < date(2026, 10, 26)]
    rows += [(date(y, 11, 20), TEACHERS, "SOCIAL") for y in (2024, 2025)]
    rows += [(MEGA_1111, "MEGA", "MEGA"), (date(2026, 12, 12), "MEGA", "MEGA"), (date(2026, 11, 20), TEACHERS, "SOCIAL")]
    return pd.DataFrame(rows, columns=["Date", "EventKey", "DayType"])


SPECIAL = set(_special_days()["Date"])


def _rows(store, day, hour, channel, bills, cups):
    """Split an hour into its two 30-minute slots (the hour's ratio is what matters)."""
    b0, c0 = bills // 2, cups // 2
    return [{"store_id": store, "business_date": day, "slot_start_min": hour * 60, "channel": channel, "bills": b0, "cups": c0},
            {"store_id": store, "business_date": day, "slot_start_min": hour * 60 + 30, "channel": channel,
             "bills": bills - b0, "cups": cups - c0}]


def _cell(rows, channel, weekday, hour):
    return next(r for r in rows if r["Channel"] == channel and r["Weekday"] == weekday and r["Hour"] == hour)


# ---------------------------------------------------------------- AC-14 window
def test_ac14_cup_window_skips_mega_and_today():
    assert same_weekday_window(3, TODAY, SPECIAL) == AC14_WED
    assert same_weekday_window(3, TODAY, set())[3] == MEGA_1111            # without the special day it would be used
    assert same_weekday_window(2, TODAY, SPECIAL)[0] == date(2026, 12, 8)  # Tue: D-1 itself


def test_r10_baseline_days_skip_special():
    assert baseline_days(MEGA_1111, SPECIAL) == [date(2026, 11, 4), date(2026, 10, 28), date(2026, 10, 21), date(2026, 10, 14)]
    # 09/09/2026 (Wed): previous Wednesdays are normal
    assert baseline_days(date(2026, 9, 9), SPECIAL)[0] == date(2026, 9, 2)


# ---------------------------------------------------------------- AC-38 golden (cup per TC part)
def _golden_frame() -> pd.DataFrame:
    ins_b, ins_c = [14, 13, 14, 13, 14, 13, 14, 13], [17, 16, 17, 16, 17, 16, 16, 16]     # 108 / 131
    del_b, del_c = [7, 6, 6, 6, 7, 6, 6, 6], [18, 15, 15, 15, 16, 15, 15, 15]             # 50 / 124
    rows = []
    for i, day in enumerate(AC14_WED):
        rows += _rows("2019", day, 8, "INSTORE", ins_b[i], ins_c[i])
        rows += _rows("2019", day, 8, "DELIVERY", del_b[i], del_c[i])
    for noise in (TODAY, MEGA_1111, date(2026, 9, 30)):     # today, MEGA, 9th Wednesday: never in the window
        rows += _rows("2019", noise, 8, "INSTORE", 100, 500)
        rows += _rows("2019", noise, 8, "DELIVERY", 100, 500)
    return pd.DataFrame(rows)


def test_ac38_golden_2019_cup_per_tc_wed_0800():
    rows, issues = compute_cup_per_tc(_golden_frame(), "2019", TODAY, SPECIAL)
    ins, dlv = _cell(rows, "INSTORE", 3, 8), _cell(rows, "DELIVERY", 3, 8)
    assert (ins["Bills"], ins["Cups"], ins["CupPerTc"], ins["FallbackLevel"]) == (108, 131, 1.213, 0)
    assert (dlv["Bills"], dlv["Cups"], dlv["CupPerTc"], dlv["FallbackLevel"]) == (50, 124, 2.480, 0)
    assert ins["WindowStart"] == date(2026, 10, 7) and ins["WindowEnd"] == date(2026, 12, 8)
    assert ins["CellBills"] == 108
    assert not [i for i in issues if i.code == "CUP_PER_TC_MISSING"]
    # Both 30-minute slots 08:00 and 08:30 share the hour's ratio: there is one row per hour.
    assert len([r for r in rows if r["Weekday"] == 3 and r["Hour"] == 8]) == 2
    # CPCH / people of AC-38 (14.57 / 19.45 cups, 3 / 4 people) belong to P3 (T-26), not tested here.


# ---------------------------------------------------------------- AC-12 fallback
def _fallback_frame() -> pd.DataFrame:
    rows = []
    wed = same_weekday_window(3, TODAY, SPECIAL)
    # Delivery Wed 21h: 13 bills in the window -> L1 (Mon–Fri 21h = 93 bills / 206 cups)
    for i, day in enumerate(wed):
        rows += [{"store_id": "2019", "business_date": day, "slot_start_min": 21 * 60, "channel": "DELIVERY",
                  "bills": 2 if i < 5 else 1, "cups": 4}]
    for wd, bills in ((1, 20), (2, 20), (4, 20), (5, 20)):           # 80 more on Mon, Tue, Thu, Fri
        days = same_weekday_window(wd, TODAY, SPECIAL)
        per = [bills // 8 + (1 if k < bills % 8 else 0) for k in range(8)]
        for k, day in enumerate(days):
            rows += [{"store_id": "2019", "business_date": day, "slot_start_min": 21 * 60, "channel": "DELIVERY",
                      "bills": per[k], "cups": 0}]
    # cups of the group: 8*4 = 32 from Wed, add 174 on Mondays to reach 206
    mon = same_weekday_window(1, TODAY, SPECIAL)
    rows += [{"store_id": "2019", "business_date": mon[0], "slot_start_min": 21 * 60 + 30, "channel": "DELIVERY",
              "bills": 0, "cups": 174}]
    # Delivery Wed 08h: 50 bills -> L0
    for day in wed:
        rows += _rows("2019", day, 8, "DELIVERY", 6, 15)
    rows += _rows("2019", wed[0], 8, "DELIVERY", 2, 4)                # 50 bills / 124 cups
    # Sun 22h 10 bills, Sat 22h 10 bills (Sat–Sun 20 < 30), Mon 22h 15 -> whole week 35 >= 30 -> L2
    for wd, bills, cups in ((7, 10, 10), (6, 10, 10), (1, 15, 30)):
        rows += [{"store_id": "2019", "business_date": same_weekday_window(wd, TODAY, SPECIAL)[0],
                  "slot_start_min": 22 * 60, "channel": "DELIVERY", "bills": bills, "cups": cups}]
    # In-store: some bills so the channel exists; hour 3 has none -> L3
    for day in wed:
        rows += _rows("2019", day, 10, "INSTORE", 10, 14)
    return pd.DataFrame(rows)


def test_ac12_cup_per_tc_fallback_levels():
    frame = _fallback_frame()
    rows, _ = compute_cup_per_tc(frame, "2019", TODAY, SPECIAL)
    l1 = _cell(rows, "DELIVERY", 3, 21)
    assert (l1["FallbackLevel"], l1["CellBills"], l1["Bills"]) == (1, 13, 93)
    assert l1["CupPerTc"] == 2.215                                     # 206 / 93 ≈ 2,22
    assert l1["WindowStart"] == min(min(same_weekday_window(w, TODAY, SPECIAL)) for w in range(1, 6))
    l0 = _cell(rows, "DELIVERY", 3, 8)
    assert (l0["FallbackLevel"], l0["Bills"], l0["CupPerTc"]) == (0, 50, 2.480)
    l2 = _cell(rows, "DELIVERY", 7, 22)
    assert (l2["FallbackLevel"], l2["CellBills"], l2["Bills"]) == (2, 10, 35)
    l3 = _cell(rows, "DELIVERY", 7, 3)
    total = frame[frame.channel == "DELIVERY"]
    assert (l3["FallbackLevel"], l3["Bills"]) == (3, int(total.bills.sum()))
    assert _cell(rows, "INSTORE", 3, 3)["FallbackLevel"] == 3


def test_ac12_other_store_never_changes_the_ratio():
    frame = _fallback_frame()
    other = frame.copy()
    other["store_id"] = "2030"
    other["bills"] = other["bills"] * 40
    other["cups"] = other["cups"] * 90
    alone, _ = compute_cup_per_tc(frame, "2019", TODAY, SPECIAL)
    mixed, _ = compute_cup_per_tc(pd.concat([frame, other], ignore_index=True), "2019", TODAY, SPECIAL)
    assert alone == mixed


def test_ac13_low_bills_and_missing_channel():
    rows_in = _rows("2019", AC14_WED[0], 9, "INSTORE", 12, 15) + _rows("2019", AC14_WED[1], 14, "INSTORE", 8, 10)
    rows, issues = compute_cup_per_tc(pd.DataFrame(rows_in), "2019", TODAY, SPECIAL)
    ins = [r for r in rows if r["Channel"] == "INSTORE"]
    assert len(ins) == 7 * 24 and {r["FallbackLevel"] for r in ins} == {3}
    assert {r["CupPerTc"] for r in ins} == {1.25} and {r["Bills"] for r in ins} == {20}
    codes = {(i.code, i.message.split("kênh ")[1].split(":")[0]) for i in issues}
    assert ("LOW_BILLS", "INSTORE") in codes
    assert ("CUP_PER_TC_MISSING", "DELIVERY") in codes                  # 0 bills -> no row (Q-05 interim)
    assert not [r for r in rows if r["Channel"] == "DELIVERY"]


def test_r08_threshold_is_30_bills():
    rows_in = []
    for day in AC14_WED:
        rows_in += _rows("2019", day, 9, "INSTORE", 4, 6)        # 32 bills
        rows_in += _rows("2019", day, 10, "INSTORE", 3, 3)       # 24 bills -> falls back
    rows, _ = compute_cup_per_tc(pd.DataFrame(rows_in), "2019", TODAY, SPECIAL)
    assert _cell(rows, "INSTORE", 3, 9)["FallbackLevel"] == 0
    # 10h: Wed 24, Mon–Fri 24, whole week 24 (< 30) -> L3 = all 56 bills
    assert (_cell(rows, "INSTORE", 3, 10)["FallbackLevel"], _cell(rows, "INSTORE", 3, 10)["Bills"]) == (3, 56)


# ---------------------------------------------------------------- AC-39 / AC-40 uplift
def _daily(store, day, channel, bills, cups):
    return {"store_id": store, "business_date": day, "slot_start_min": -1, "channel": channel, "bills": bills, "cups": cups}


def _uplift_frame(events, per_day, stores_bills):
    """Every baseline day: cups / bill = 2.0. Event day i: 2.0 x per_day[channel][i]. Same bills each day."""
    rows = []
    for ev in events:
        for i, day in enumerate(ev.event_days):
            for store, bills in stores_bills.items():
                rows.append(_daily(store, day, ev.channel, bills, 2.0 * bills * per_day[(ev.event_key, ev.channel)][i]))
                for base in ev.baseline[day]:
                    rows.append(_daily(store, base, ev.channel, bills, 2.0 * bills))
    return pd.DataFrame(rows)


def test_ac39_mega_uplift_chain_and_store_choice():
    events = [e for e in uplift_events(_special_days(), TODAY) if e.event_type == "MEGA"]
    assert {e.channel for e in events} == {"INSTORE", "DELIVERY"}
    assert events[0].event_days == (date(2026, 8, 8), date(2026, 9, 9), date(2026, 10, 10), MEGA_1111)
    assert events[0].baseline[MEGA_1111] == (date(2026, 11, 4), date(2026, 10, 28), date(2026, 10, 21), date(2026, 10, 14))
    per_day = {("MEGA", "DELIVERY"): [1.095, 1.040, 1.078, 1.052], ("MEGA", "INSTORE"): [0.97, 0.99, 0.98, 0.98]}
    daily = _uplift_frame(events, per_day, {"2019": 100, "2030": 15})       # 400 and 60 Delivery bills on the 4 days
    rows = compute_uplift(daily, events, ["2019", "2030"])
    chain = {r["Channel"]: r for r in rows if r["StoreCode"] == CHAIN}
    assert chain["DELIVERY"]["Uplift"] == pytest.approx(1.066, abs=0.0005)
    assert chain["INSTORE"]["Uplift"] == pytest.approx(0.98, abs=0.0005)
    assert chain["DELIVERY"]["EventDates"] == "2026-08-08,2026-09-09,2026-10-10,2026-11-11"
    by_store = {(r["StoreCode"], r["Channel"]): r for r in rows}
    assert by_store[("2019", "DELIVERY")]["EventBills"] == 400 and by_store[("2030", "DELIVERY")]["EventBills"] == 60
    # choice: 400 bills -> STORE, 60 -> CHAIN
    rows_pick = [{**r, "Uplift": 1.10} if (r["StoreCode"], r["Channel"]) == ("2019", "DELIVERY") else r for r in rows]
    assert pick_uplift(rows_pick, "2019", "MEGA", "MEGA", "DELIVERY") == (1.10, "STORE")
    assert pick_uplift(rows_pick, "2030", "MEGA", "MEGA", "DELIVERY") == (1.066, "CHAIN")
    assert pick_uplift(rows_pick, "9999", "MEGA", "MEGA", "DELIVERY") == (1.066, "CHAIN")
    assert pick_uplift([], "2019", "SOCIAL", "TET", "DELIVERY") == (1.0, "NONE")     # no event history -> 1 (INFO, P3)
    # special day, Wed 08:00 Delivery normal 2.480 x 1.066
    assert special_day_cup_per_tc(2.480, 1.066) == 2.644


def test_ac40_social_teachers_day_years_per_channel():
    events = [e for e in uplift_events(_special_days(), TODAY) if e.event_type == "SOCIAL"]
    by = {e.channel: e for e in events}
    assert by["INSTORE"].event_key == TEACHERS
    assert by["INSTORE"].event_days == (date(2024, 11, 20), date(2025, 11, 20), date(2026, 11, 20))
    assert by["DELIVERY"].event_days == (date(2025, 11, 20), date(2026, 11, 20))
    per_day = {(TEACHERS, "INSTORE"): [1.056, 1.062, 1.059], (TEACHERS, "DELIVERY"): [1.098, 1.118]}
    rows = compute_uplift(_uplift_frame(events, per_day, {"2019": 50}), events, ["2019"])
    chain = {r["Channel"]: r["Uplift"] for r in rows if r["StoreCode"] == CHAIN}
    assert chain["INSTORE"] == pytest.approx(1.059, abs=0.0005)
    assert chain["DELIVERY"] == pytest.approx(1.108, abs=0.0005)


def test_r10_store_closed_on_an_event_day_skips_that_day():
    ev = next(e for e in uplift_events(_special_days(), TODAY) if e.event_type == "MEGA" and e.channel == "DELIVERY")
    rows = []
    for day in ev.event_days[1:]:                                   # closed on 08/08
        rows.append(_daily("2019", day, "DELIVERY", 50, 150))
        rows += [_daily("2019", b, "DELIVERY", 50, 100) for b in ev.baseline[day]]
    rows += [_daily("2019", b, "DELIVERY", 50, 500) for b in ev.baseline[ev.event_days[0]]]   # ignored
    out = compute_uplift(pd.DataFrame(rows), [ev], ["2019"])
    store = next(r for r in out if r["StoreCode"] == "2019")
    assert store["Uplift"] == 1.5 and store["EventDates"].count(",") == 2


def test_r10_no_events_before_as_of():
    assert uplift_events(_special_days(), date(2024, 1, 1)) == []
    assert uplift_events(pd.DataFrame(columns=["Date", "EventKey", "DayType"]), TODAY) == []


# ---------------------------------------------------------------- SQL + load range (T-08, T-11)
def test_sql_text_filters_sales_bills_and_drinks():
    sql, params = cup_sql(date(2026, 10, 1), date(2026, 12, 8), ["2019"])
    assert "TRANSACTION_TYPE = 'Đơn bán hàng'" in sql and "store_id IN ('2019')" in sql
    assert "'pc - extra'" in sql and "'%ahamove%'" in sql and "GROUP BY store_id, calday, transaction_id" in sql
    assert params == {"d0": "2026-10-01", "d1": "2026-12-08"}
    events = uplift_events(_special_days(), TODAY)
    dsql = day_sql(uplift_days(events))
    assert "calday IN ('2024-10-23'" in dsql and "{stores}" not in dsql and "store_id IN" not in dsql


def test_t11_load_range_first_time_and_incremental():
    need = date(2026, 9, 30)
    we = TODAY - timedelta(days=1)
    assert load_window({}, ["2019"], need, TODAY, 3, None, None, we) == (need, we)
    ranges = {"2019": (date(2026, 9, 28), date(2026, 12, 6))}
    assert load_window(ranges, ["2019"], need, TODAY, 3, None, None, we) == (date(2026, 12, 3), we)
    assert load_window(ranges, ["2019", "2030"], need, TODAY, 3, None, None, we)[0] == need   # 2030 never loaded
    assert load_window(ranges, ["2019"], need, TODAY, 3, None, TODAY, we)[1] == we              # never today
    assert load_window(ranges, ["2019"], need, TODAY, 3, date(2026, 11, 1), date(2026, 11, 7), we) == (
        date(2026, 11, 1), date(2026, 11, 7))


def test_big_order_slot_is_capped_so_it_does_not_lift_the_cell():
    """622 cups in 12 bills in one slot (20/10 Women's Day order) is cut to the cap; normal slots are unchanged."""
    import pandas as pd
    from auto_scheduling.cup_sync import cap_big_orders

    rows = [{"business_date": f"2026-11-{d:02d}", "slot_start_min": 600, "channel": "INSTORE", "bills": 20.0, "cups": 28.0}
            for d in range(1, 8)]
    rows.append({"business_date": "2026-10-20", "slot_start_min": 600, "channel": "INSTORE", "bills": 12.0, "cups": 622.0})
    out = cap_big_orders(pd.DataFrame(rows))
    assert (out["cups"].iloc[:7] == 28.0).all()                       # normal slots untouched
    assert out["cups"].iloc[7] == 12.0 * 6.0                          # cap = max(6.0, 3 x median 1.4)
    assert out["cups_raw"].iloc[7] == 622.0


def test_negative_cups_in_a_slot_are_stored_as_zero():
    """A slot whose cups net below zero (return lines) must not break the CHECK Cups >= 0 of sched.actual_cups_30min."""
    import pandas as pd
    from auto_scheduling.cup_sync import assign_channels

    raw = pd.DataFrame([{"store_id": "2171", "calday": "2026-12-14", "slot_start_min": 1140, "sale_type": "To Have In",
                         "is_ahm": False, "bills": 3, "cups": -1.0}])
    out, _ = assign_channels(raw, None)
    assert (out["cups"] >= 0).all() and (out["bills"] >= 0).all()
    assert out["cups"].iloc[0] == 0.0 and out["bills"].iloc[0] == 3
