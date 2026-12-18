"""Channel map (R-11), drink-cup count (R-08) and the sync flow (R-12) of sync-cup-per-tc. Window / fallback / uplift:
test_cup_per_tc.py."""
from contextlib import contextmanager
from datetime import date
from pathlib import Path

import auto_scheduling.cup_sync as cs
import pandas as pd
import pytest
from auto_scheduling.cup_sync import (
    SALE_TYPE_CHANNEL,
    aggregate_bill_lines,
    assign_channels,
    classify_sale_type,
    format_unmapped,
    is_drink_line,
    slot_start_min_from_caltime,
)

DAY = date(2026, 11, 11)
SQL_PATH = Path(__file__).resolve().parents[2] / "db" / "sql" / "0023_cpch_inputs.sql"


def _line(**kw):
    base = {
        "transaction_id": "B1", "transaction_type": "Đơn bán hàng", "sale_type": "to have in",
        "store_id": "2189", "business_date": DAY, "slot_start_min": 600,
        "uom": None, "sub_category": None, "category": None, "product_name": None, "quantity": 1,
    }
    base.update(kw)
    return base


def test_ac15_channel_mapping_trims_and_splits_ahm():
    assert classify_sale_type(" Delivery - Grab ", False) == "DELIVERY"
    assert classify_sale_type("zalo mini app", False) == "INSTORE"
    assert classify_sale_type("zalo mini app", True) == "DELIVERY"
    assert classify_sale_type("pl rewards", False) == "INSTORE"
    assert classify_sale_type("qa", False) == "EXCLUDED"
    assert classify_sale_type(None, False) == "EXCLUDED"
    assert classify_sale_type("  ", False) == "EXCLUDED"
    assert classify_sale_type("shopee food", False) == "UNMAPPED"


def test_r11_seed_lists_every_mapped_sale_type():
    sql = SQL_PATH.read_text(encoding="utf-8")
    for sale_type in SALE_TYPE_CHANNEL:
        assert f"N'{sale_type}'" in sql


def test_ac11_drink_line_keeps_null_subcategory_and_drops_extra():
    assert is_drink_line("LY", None) is True
    assert is_drink_line("ly", "PC - Trà") is True
    assert is_drink_line("LY", "PC - Extra") is False
    assert is_drink_line("PHA", "PC - Trà") is False
    assert is_drink_line("CAI", None) is False
    assert is_drink_line("EA", None) is False


def test_cup_count_ac10_food_only_bill_stays_in_denominator():
    lines = [
        _line(transaction_id="B1", product_name="Trà sữa", uom="LY", sub_category="PC - Trà", quantity=2),
        _line(transaction_id="B1", product_name="Bánh mì", uom="CAI", sub_category="PC - Bánh"),
        _line(transaction_id="B1", product_name="Topping", uom="PHA", sub_category="PC - Topping"),
        _line(transaction_id="B2", product_name="Bánh mì", uom="CAI"),
        _line(transaction_id="B3", sale_type="zalo mini app", product_name="Trà", uom="LY", sub_category="PC - Trà", quantity=1),
        _line(transaction_id="B3", sale_type="zalo mini app", product_name="Phí ship Ahamove", uom="EA", category="Vận chuyển"),
        _line(transaction_id="B4", sale_type="zalo mini app", product_name="Trà", uom="LY", sub_category="PC - Trà", quantity=3),
        _line(transaction_id="B5", transaction_type="Đơn trả hàng", product_name="Trà", uom="LY", quantity=1),
        _line(transaction_id="B6", sale_type="qa", product_name="Trà", uom="LY", quantity=4),
    ]
    frame, unmapped = aggregate_bill_lines(lines)
    assert unmapped == {}
    instore = frame[frame.channel == "INSTORE"].iloc[0]
    delivery = frame[frame.channel == "DELIVERY"].iloc[0]
    assert (int(instore.bills), instore.cups) == (3, 5.0)          # B1, B2, B4
    assert round(instore.cups / instore.bills, 3) == 1.667
    assert (int(delivery.bills), delivery.cups) == (1, 1.0)        # B3 only


def test_cup_count_ac11_two_drink_lines():
    lines = [
        _line(transaction_id="B", product_name="Trà", uom="LY", sub_category="PC - Trà", quantity=1),
        _line(transaction_id="B", product_name="FGS", uom="LY", sub_category=None, category=None, quantity=1),
        _line(transaction_id="B", product_name="Topping thạch konjac", uom="PHA", quantity=1),
        _line(transaction_id="B", product_name="Đào (3 miếng)", uom="LY", sub_category="PC - Extra", quantity=1),
        _line(transaction_id="B", product_name="Bánh", uom="CAI", quantity=1),
        _line(transaction_id="B", product_name="Phí dịch vụ AHM - 16k", uom="EA", quantity=1),
    ]
    frame, _ = aggregate_bill_lines(lines)
    # "Phí dịch vụ AHM" contains "ahm", but `to have in` is not AHM_SPLIT, so the bill stays In-store.
    assert frame.iloc[0].channel == "INSTORE"
    assert frame.iloc[0].cups == 2.0


def test_ac15_ahm_keyword_does_not_move_instore_sale_type():
    lines = [_line(product_name="Phí dịch vụ AHM - 16k", uom="EA")]
    frame, _ = aggregate_bill_lines(lines)
    assert frame.iloc[0].channel == "INSTORE"
    assert frame.iloc[0].bills == 1 and frame.iloc[0].cups == 0.0


def test_ac15_assign_channels_reports_unmapped_and_merges_split_types():
    raw = pd.DataFrame([
        ["2189", "2026-11-11", 600, " Delivery - Grab ", 0, 2, 5],
        ["2189", "2026-11-11", 600, "shopee food", 0, 120, 300],
        ["2189", "2026-11-11", 600, "qa", 0, 4, 1],
        ["2189", "2026-11-11", 600, "zalo mini app", 0, 3, 4],
        ["2189", "2026-11-11", 600, "zalo mini app", 1, 1, 2],
    ], columns=["store_id", "calday", "slot_start_min", "sale_type", "is_ahm", "bills", "cups"])
    frame, unmapped = assign_channels(raw)
    assert format_unmapped(unmapped) == "shopee food: 120"
    by = {(r.channel): (int(r.bills), r.cups) for r in frame.itertuples()}
    assert by["DELIVERY"] == (3, 7.0)   # grab 2 + zalo AHM 1
    assert by["INSTORE"] == (3, 4.0)    # zalo pickup


def test_r08_caltime_to_slot():
    assert slot_start_min_from_caltime(73000) == 7 * 60 + 30
    assert slot_start_min_from_caltime("101500") == 10 * 60
    assert slot_start_min_from_caltime("104500") == 10 * 60 + 30


def test_ac15_ahamove_product_moves_zalo_bill_to_delivery():
    lines = [_line(sale_type="zalo mini app", product_name="Trà", uom="LY", quantity=2),
             _line(sale_type="zalo mini app", product_name="Phí ship Ahamove", uom="EA")]
    frame, _ = aggregate_bill_lines(lines)
    assert frame.iloc[0].channel == "DELIVERY" and frame.iloc[0].cups == 2.0


def test_r11_mapping_from_db_table_wins():
    assert classify_sale_type("shopee food", False, {"shopee food": "DELIVERY"}) == "DELIVERY"


# ---------------------------------------------------------------- sync flow with a fake Databricks + DB (AC-15, AC-17)
class _FakeEngine:
    @contextmanager
    def begin(self):
        yield None


def _patch_db(monkeypatch, calls, raw_slot, raw_day=None, fail=False):
    special = pd.DataFrame([(date(2026, 11, 11), "MEGA", "MEGA")], columns=["Date", "EventKey", "DayType"])
    monkeypatch.setattr(cs, "load_sale_type_map", lambda e: dict(SALE_TYPE_CHANNEL))
    monkeypatch.setattr(cs, "add_forecast_special_days", lambda e: calls.append("special") or 0)
    monkeypatch.setattr(cs, "load_special_days", lambda e: special)
    monkeypatch.setattr(cs, "loaded_range", lambda e, s: {})
    monkeypatch.setattr(cs, "warehouse_id", lambda c: "wh")
    monkeypatch.setattr(cs, "read_actual_cups", lambda e, s, d0, d1: pd.DataFrame(
        columns=["business_date", "slot_start_min", "channel", "bills", "cups"]))
    monkeypatch.setattr(cs, "_start_run", lambda *a: calls.append("start") or 7)
    monkeypatch.setattr(cs, "_finish_run", lambda e, rid, st, msg, *a: calls.append(("finish", st, a[-1] if a else None)))
    monkeypatch.setattr(cs, "_save_store", lambda e, s, new, d0, d1, rows, we, u, now: calls.append(("store", s, len(new), len(rows))))
    monkeypatch.setattr(cs, "_save_uplift", lambda e, rows, now: calls.append(("uplift", len(rows))))
    import auto_scheduling.backtest.actuals as act
    monkeypatch.setattr(act, "_bump", lambda c, u, d: calls.append("bump"))

    def run_sql(client, wh, sql, params):
        if fail:
            raise RuntimeError("Databricks query failed: boom")
        if "calday IN" in sql:
            return raw_day
        # the slot query runs one week at a time: return only the rows of that chunk, as Databricks does
        day = pd.to_datetime(raw_slot["calday"]).dt.date.astype(str)
        return raw_slot[(day >= params["d0"]) & (day <= params["d1"])]
    monkeypatch.setattr(cs, "run_sql", run_sql)


RAW_COLS = ["store_id", "calday", "slot_start_min", "sale_type", "is_ahm", "bills", "cups"]


def test_ac17_sync_writes_one_transaction_per_store_and_logs(monkeypatch):
    calls = []
    raw = pd.DataFrame([["2019", "2026-12-02", 480, "to have in", 0, 40, 50],
                        ["2019", "2026-12-02", 480, "delivery - grab", 0, 35, 80],
                        ["2019", "2026-12-02", 480, "shopee food", 0, 120, 300]], columns=RAW_COLS)
    day = pd.DataFrame([["2019", d, "delivery - grab", 0, 10, 25] for d in
                        ("2026-11-11", "2026-11-04", "2026-10-28", "2026-10-21", "2026-10-14")],
                       columns=["store_id", "calday", "sale_type", "is_ahm", "bills", "cups"])
    _patch_db(monkeypatch, calls, raw, day)
    res = cs.sync_cup_per_tc(_FakeEngine(), "ops@x", stores=["2019"], client=object(), today=date(2026, 12, 9))
    assert res.window_end == date(2026, 12, 8) and res.date_to == date(2026, 12, 8)
    assert res.date_from == date(2026, 10, 7)            # first load: earliest window day (Wed, 11/11 skipped)
    assert format_unmapped(res.unmapped) == "shopee food: 120"
    assert ("store", "2019", 2, 2 * 7 * 24) in calls
    assert ("uplift", 2) in calls                         # store 2019 + chain, Delivery only
    assert calls.index("start") < calls.index(("store", "2019", 2, 336)) and "bump" in calls
    assert calls[-1] == ("finish", "done", "shopee food: 120")
    wed8 = res.cup_frame[(res.cup_frame.Weekday == 3) & (res.cup_frame.Hour == 8)].set_index("Channel")
    assert wed8.loc["INSTORE", "CupPerTc"] == 1.25 and wed8.loc["DELIVERY", "CupPerTc"] == round(80 / 35, 3)


def test_ac17_databricks_error_writes_nothing(monkeypatch):
    calls = []
    _patch_db(monkeypatch, calls, pd.DataFrame(columns=RAW_COLS), fail=True)
    with pytest.raises(RuntimeError):
        cs.sync_cup_per_tc(_FakeEngine(), "ops@x", stores=["2019"], client=object(), today=date(2026, 12, 9))
    assert [c for c in calls if c != "special"] == []


def test_ac15_cli_exit_4_on_unmapped_and_3_on_databricks_error(monkeypatch, capsys):
    from auto_scheduling import cli, db
    monkeypatch.setattr(db, "get_engine", lambda: _FakeEngine())
    res = cs.CupSyncResult(date(2026, 12, 9), date(2026, 12, 8), date(2026, 12, 5), date(2026, 12, 8), 1,
                           unmapped={"shopee food": 120})
    monkeypatch.setattr(cs, "sync_cup_per_tc", lambda *a, **k: res)
    assert cli.main(["sync-cup-per-tc", "--stores", "2019"]) == 4
    assert "WARNING sale_type chưa ánh xạ" in capsys.readouterr().out
    res.unmapped = {}
    assert cli.main(["sync-cup-per-tc", "--stores", "2019"]) == 0

    def boom(*a, **k):
        raise RuntimeError("Databricks query failed")
    monkeypatch.setattr(cs, "sync_cup_per_tc", boom)
    assert cli.main(["sync-cup-per-tc", "--stores", "2019"]) == 3


def test_date_chunks_cover_range_one_week_each():
    from datetime import date

    from auto_scheduling.cup_sync import date_chunks
    got = date_chunks(date(2026, 10, 1), date(2026, 10, 16))
    assert got == [(date(2026, 10, 1), date(2026, 10, 7)), (date(2026, 10, 8), date(2026, 10, 14)),
                   (date(2026, 10, 15), date(2026, 10, 16))]
    assert date_chunks(date(2026, 10, 2), date(2026, 10, 2)) == [(date(2026, 10, 2), date(2026, 10, 2))]


def test_weather_fetch_retries_then_raises(monkeypatch):
    import urllib.request

    import pytest
    from auto_scheduling.etl import weather
    calls, waits = [], []

    def boom(*a, **k):
        calls.append(1)
        raise OSError("timeout")
    monkeypatch.setattr(urllib.request, "urlopen", boom)
    with pytest.raises(RuntimeError):
        weather.fetch_json("http://x", sleep=waits.append)
    assert len(calls) == len(weather.RETRY_WAIT_S) + 1
    assert waits == list(weather.RETRY_WAIT_S)
