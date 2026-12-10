"""sync-actuals: actual TC / sales straight from Databricks up to D-1 [DECISION 07-Dec-2026] (fake Databricks client)."""
from datetime import date
from types import SimpleNamespace

import auto_scheduling.actuals_sync as sync
import pandas as pd
import pytest
from auto_scheduling.actuals_sync import SALES_SQL, TC_SQL, run_sql, sync_window, to_sales_frame, to_tc_frame

TODAY = date(2026, 12, 7)


def test_window_runs_to_yesterday_with_overlap():
    assert sync_window(date(2026, 12, 3), TODAY, 3, None, None) == (date(2026, 11, 30), date(2026, 12, 6))
    assert sync_window(None, TODAY, 3, None, None) == (sync.DEFAULT_START, date(2026, 12, 6))       # never loaded
    assert sync_window(date(2026, 12, 3), TODAY, 3, None, TODAY)[1] == date(2026, 12, 6)         # never today
    assert sync_window(None, TODAY, 3, date(2026, 12, 1), date(2026, 12, 2)) == (date(2026, 12, 1), date(2026, 12, 2))


def test_frames_match_the_savers():
    tc = to_tc_frame(pd.DataFrame([["2184", "2026-12-06", "7", "12", "30", "4"], ["2184", "2026-12-06", "7", "3", "8", "1"]],
                                  columns=["store_id", "calday", "hour", "bills", "cups", "food"]))
    assert tc.to_dict("records") == [{"store_id": "2184", "date": date(2026, 12, 6), "hour": 7, "tc": 15.0, "cups": 38.0, "food": 5.0}]
    old = to_tc_frame(pd.DataFrame([["2184", "2026-12-06", "7", "12"]], columns=["store_id", "calday", "hour", "bills"]))
    assert pd.isna(old.iloc[0].cups) and pd.isna(old.iloc[0].food)
    sales = to_sales_frame(pd.DataFrame([["2184", "2026-12-06", "512", "38000000", None]],
                                        columns=["store_id", "calday", "bills", "net_sales", "net_sales_excl_vat"]))
    r = sales.iloc[0]
    assert (r.store_id, r.date, r.bills, r.net_sales) == ("2184", date(2026, 12, 6), 512, 38000000.0) and pd.isna(r.net_sales_excl_vat)


def test_store_filter_only_digits():
    assert "IN ('2184', '2030')" in TC_SQL.format(stores=sync._store_filter(["2184", "2030"]))
    assert "{stores}" not in SALES_SQL.format(stores="")
    with pytest.raises(ValueError):
        sync._store_filter(["2184' OR 1=1 --"])


class FakeStatements:
    """execute -> RUNNING once, then SUCCEEDED with 2 chunks."""

    def __init__(self, cols, chunks):
        from databricks.sdk.service.sql import StatementState
        self.S = StatementState
        self.cols, self.chunks, self.calls = cols, chunks, []

    def _resp(self, state):
        return SimpleNamespace(statement_id="st1", status=SimpleNamespace(state=state, error=None),
                               manifest=SimpleNamespace(schema=SimpleNamespace(columns=[SimpleNamespace(name=c) for c in self.cols]),
                                                        total_chunk_count=len(self.chunks)),
                               result=SimpleNamespace(data_array=self.chunks[0]))

    def execute_statement(self, **kw):
        self.calls.append(kw)
        return self._resp(self.S.RUNNING)

    def get_statement(self, sid):
        return self._resp(self.S.SUCCEEDED)

    def get_statement_result_chunk_n(self, sid, i):
        return SimpleNamespace(data_array=self.chunks[i])


def test_run_sql_polls_and_reads_every_chunk(monkeypatch):
    monkeypatch.setattr(sync.time, "sleep", lambda s: None)
    st = FakeStatements(["store_id", "calday"], [[["2184", "2026-12-05"]], [["2184", "2026-12-06"]]])
    df = run_sql(SimpleNamespace(statement_execution=st), "wh", "SELECT 1", {"d0": "2026-12-05", "d1": "2026-12-06"})
    assert df["calday"].tolist() == ["2026-12-05", "2026-12-06"]
    assert [p.name for p in st.calls[0]["parameters"]] == ["d0", "d1"]


def test_sync_actuals_saves_and_reports_missing_last_day(monkeypatch):
    saved = {}
    monkeypatch.setattr(sync, "active_stores", lambda e: ["2184", "2030"])
    monkeypatch.setattr(sync, "last_loaded", lambda e: date(2026, 12, 3))
    monkeypatch.setattr(sync, "warehouse_id", lambda c: "wh")
    monkeypatch.setattr(sync, "save_actual_tc", lambda e, df, f, u: saved.setdefault("tc", df))
    monkeypatch.setattr(sync, "save_sales", lambda e, df, f, u: saved.setdefault("sales", df))

    def fake_sql(client, wh, sql, params):
        assert params == {"d0": "2026-11-30", "d1": "2026-12-06"} and "IN ('2184', '2030')" in sql
        if "hour" in sql:
            return pd.DataFrame([["2184", "2026-12-06", 8, 20], ["9999", "2026-12-06", 8, 5]], columns=["store_id", "calday", "hour", "bills"])
        return pd.DataFrame([["2184", "2026-12-06", 500, 4.0e7, 3.7e7]],
                            columns=["store_id", "calday", "bills", "net_sales", "net_sales_excl_vat"])

    monkeypatch.setattr(sync, "run_sql", fake_sql)
    res = sync.sync_actuals(None, "test", client=object(), today=TODAY)
    assert (res.date_from, res.date_to, res.tc_rows, res.sales_rows) == (date(2026, 11, 30), date(2026, 12, 6), 1, 1)
    assert set(saved["tc"]["store_id"]) == {"2184"}                     # store outside the scope dropped
    assert res.missing_last_day == ["2030"]
