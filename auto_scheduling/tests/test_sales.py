"""Actual sales CSV (Databricks plh_bill_detail_vw export) -> one row per store-day."""
from datetime import date

import pytest
from auto_scheduling.backtest.sales import query, read_sales


def test_read_sales_parses_databricks_export(tmp_path):
    f = tmp_path / "sales.csv"
    f.write_text("store_id,calday,bills,net_sales,net_sales_excl_vat\n"
                 "2189,2026-11-23,365,3.8535359E7,3.5680888E7\n"
                 "2030,2026-11-23,330,30856906,\n", encoding="utf-8")
    df = read_sales(f)
    assert list(df["store_id"]) == ["2189", "2030"]
    assert df.iloc[0]["date"] == date(2026, 11, 23) and df.iloc[0]["net_sales"] == 38535359
    assert df.iloc[1]["net_sales_excl_vat"] != df.iloc[1]["net_sales_excl_vat"]        # empty -> NaN (stored as NULL)


def test_read_sales_rejects_missing_columns_and_duplicates(tmp_path):
    f = tmp_path / "bad.csv"
    f.write_text("store_id,calday,bills\n2189,2026-11-23,1\n", encoding="utf-8")
    with pytest.raises(ValueError, match="thiếu cột"):
        read_sales(f)
    f.write_text("store_id,calday,bills,net_sales,net_sales_excl_vat\n2189,2026-11-23,1,5,4\n2189,2026-11-23,2,6,5\n", encoding="utf-8")
    with pytest.raises(ValueError, match="trùng"):
        read_sales(f)


def test_query_only_takes_numeric_store_codes():
    q = query(["2189", "2030"], date(2026, 10, 1), date(2026, 12, 2))
    assert "IN ('2189', '2030')" in q and "BETWEEN '2026-10-01' AND '2026-12-02'" in q
    with pytest.raises(ValueError):
        query(["2189' OR 1=1 --"], date(2026, 10, 1), date(2026, 10, 2))
