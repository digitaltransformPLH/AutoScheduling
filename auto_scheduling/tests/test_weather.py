from datetime import date

from auto_scheduling.etl.weather import (
    CITY_COORDS,
    build_url,
    city_coords,
    fetch_city,
    normalize_city,
    parse_daily,
    split_range,
)

# every City value seen in dbo.dim_store_detail (30/11/2026)
DB_CITIES = ["T. Bình Dương", "T. Bình Thuận", "T. Dak Lak", "T. Đồng Nai", "T. Hưng Yên", "T. Khánh Hòa", "T. Lâm Đồng",
             "T. Long An", "T. Nghệ An", "T. Quảng Bình", "T. Quảng Ninh", "T. Thừa Thiên Huế", "T. Tiền Giang", "Thành phố Hà Nội",
             "Thành Phố Hồ Chí Minh", "TP. Cần Thơ", "TP. Đà Nẵng", "TP. Hà Nội", "TP. Hải Phòng", "TP. Hồ Chí Minh", "TP. Vũng Tàu"]


def test_normalize_city_strips_prefix_and_accents():
    assert normalize_city("TP. Hồ Chí Minh") == "ho chi minh"
    assert normalize_city("Thành Phố Hồ Chí Minh") == "ho chi minh"
    assert normalize_city("T. Đồng Nai") == "dong nai"
    assert normalize_city("  T. Thừa Thiên Huế ") == "thua thien hue"


def test_all_db_cities_have_coordinates():
    missing = [c for c in DB_CITIES if city_coords(c) is None]
    assert missing == []
    assert city_coords("TP. Hà Nội") == city_coords("Thành phố Hà Nội") == CITY_COORDS["ha noi"]


def test_split_range_archive_then_forecast_capped_ahead():
    today = date(2026, 12, 1)
    parts = split_range(date(2026, 8, 1), date(2027, 1, 31), today)
    assert [p[0] for p in parts] == ["archive", "forecast"]
    assert parts[0][2] < parts[1][1]
    assert parts[1][2] == date(2026, 12, 16)
    assert split_range(date(2026, 11, 2), date(2026, 11, 8), today) == [("forecast", date(2026, 11, 2), date(2026, 11, 8))]
    assert split_range(date(2027, 3, 1), date(2027, 3, 7), today) == []


def test_build_url_forecast_has_rain_probability():
    u = build_url("forecast", 10.7769, 106.7009, date(2026, 11, 2), date(2026, 11, 8))
    assert u.startswith("https://api.open-meteo.com/v1/forecast?")
    assert "precipitation_probability_max" in u and "start_date=2026-11-02" in u
    assert "precipitation_probability_max" not in build_url("archive", 1, 2, date(2026, 1, 1), date(2026, 1, 2))


def test_parse_daily_and_fetch_city_with_fake_api():
    payload = {"daily": {"time": ["2026-10-26", "2026-10-27"], "weather_code": [51, None], "temperature_2m_max": [33.14, 32.8],
                         "temperature_2m_min": [25.5, 25.4], "precipitation_sum": [0.3, 12.0]}}
    rows = parse_daily(payload, "TP. Hồ Chí Minh", 10.7, 106.7, "archive")
    assert [(r.day, r.code, r.t_max, r.precip_prob) for r in rows] == [(date(2026, 10, 26), 51, 33.1, None), (date(2026, 10, 27), None, 32.8, None)]

    calls = []

    def fake(url):
        calls.append(url)
        return payload

    got = fetch_city("TP. Hồ Chí Minh", date(2026, 10, 26), date(2026, 10, 27), date(2026, 12, 1), fetch=fake)
    assert len(calls) == 1 and "api.open-meteo.com" in calls[0]
    assert {r.source for r in got} == {"forecast"}
