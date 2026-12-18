"""Daily weather per store city from Open-Meteo (no API key) -> sched.weather_daily (shown on the Roster tuần page).

Stores only have a province / city name (dbo.dim_store_detail.City), so each city maps to the coordinates of its main town.
Recent / upcoming days come from the forecast API (≤ 16 days ahead, ≤ 92 days back), older days from the archive API.
Weather is display-only: the engine does not use it (holiday / double-day effects are already in Giang's forecast).
"""
from __future__ import annotations

import json
import time
import unicodedata
import urllib.parse
import urllib.request
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, timedelta

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
TIMEZONE = "Asia/Ho_Chi_Minh"
FORECAST_PAST_DAYS = 85   # forecast API keeps ~92 days of past data; older dates use the archive API
FORECAST_AHEAD_DAYS = 15  # forecast API: today + 15 days

# normalised city name (no accents, no "tp."/"t."/"thanh pho"/"tinh") -> (lat, lon) of the main town
CITY_COORDS: dict[str, tuple[float, float]] = {
    "ho chi minh": (10.7769, 106.7009),
    "ha noi": (21.0285, 105.8542),
    "binh duong": (10.9804, 106.6519),
    "binh thuan": (10.9289, 108.1021),
    "dak lak": (12.6667, 108.0378),
    "dong nai": (10.9574, 106.8427),
    "hung yen": (20.6464, 106.0511),
    "khanh hoa": (12.2388, 109.1967),
    "lam dong": (11.9404, 108.4583),
    "long an": (10.5354, 106.4134),
    "nghe an": (18.6796, 105.6813),
    "quang binh": (17.4689, 106.6223),
    "quang ninh": (20.9517, 107.0800),
    "thua thien hue": (16.4637, 107.5909),
    "hue": (16.4637, 107.5909),
    "tien giang": (10.3600, 106.3600),
    "can tho": (10.0452, 105.7469),
    "da nang": (16.0544, 108.2022),
    "hai phong": (20.8449, 106.6881),
    "vung tau": (10.3460, 107.0843),
    "ba ria vung tau": (10.3460, 107.0843),
    "ba ria": (10.4963, 107.1686),
    "ben tre": (10.2415, 106.3759),
    "tay ninh": (11.3101, 106.0983),
    "binh phuoc": (11.5349, 106.8823),
    "vinh long": (10.2537, 105.9722),
    "dong thap": (10.4938, 105.6882),
    "an giang": (10.3866, 105.4352),
    "kien giang": (10.0125, 105.0809),
    "hau giang": (9.7845, 105.4701),
    "soc trang": (9.6025, 105.9739),
    "tra vinh": (9.9347, 106.3453),
    "bac lieu": (9.2941, 105.7278),
    "ca mau": (9.1769, 105.1524),
    "ninh thuan": (11.5653, 108.9886),
    "phu yen": (13.0955, 109.3209),
    "binh dinh": (13.7820, 109.2190),
    "quang ngai": (15.1214, 108.8044),
    "quang nam": (15.5736, 108.4740),
    "quang tri": (16.8163, 107.1003),
    "ha tinh": (18.3428, 105.9057),
    "thanh hoa": (19.8067, 105.7852),
    "gia lai": (13.9833, 108.0000),
    "kon tum": (14.3545, 108.0076),
    "dak nong": (12.0045, 107.6871),
    "ninh binh": (20.2506, 105.9745),
    "nam dinh": (20.4388, 106.1621),
    "thai binh": (20.4463, 106.3366),
    "ha nam": (20.5835, 105.9230),
    "hai duong": (20.9373, 106.3146),
    "bac ninh": (21.1861, 106.0763),
    "bac giang": (21.2731, 106.1946),
    "vinh phuc": (21.3089, 105.6049),
    "phu tho": (21.3227, 105.4019),
    "thai nguyen": (21.5942, 105.8482),
    "lao cai": (22.4856, 103.9707),
}

_PREFIXES = ("thanh pho ", "tinh ", "tp. ", "tp ", "t. ")

def normalize_city(city: str) -> str:
    s = unicodedata.normalize("NFKD", (city or "").replace("Đ", "D").replace("đ", "d"))
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower().strip()
    s = " ".join(s.replace("-", " ").split())
    for p in _PREFIXES:
        if s.startswith(p):
            s = s[len(p):].strip()
            break
    return s


def city_coords(city: str) -> tuple[float, float] | None:
    return CITY_COORDS.get(normalize_city(city))


@dataclass(frozen=True)
class WeatherDay:
    city: str
    day: date
    lat: float
    lon: float
    code: int | None
    t_max: float | None
    t_min: float | None
    precip_mm: float | None
    precip_prob: int | None
    source: str


def split_range(start: date, end: date, today: date) -> list[tuple[str, date, date]]:
    """[(source, from, to)]: archive for dates older than FORECAST_PAST_DAYS, forecast for the rest (capped at today + 15)."""
    end = min(end, today + timedelta(days=FORECAST_AHEAD_DAYS))
    if start > end:
        return []
    cut = today - timedelta(days=FORECAST_PAST_DAYS)
    out: list[tuple[str, date, date]] = []
    if start < cut:
        out.append(("archive", start, min(end, cut - timedelta(days=1))))
    if end >= cut:
        out.append(("forecast", max(start, cut), end))
    return out


def build_url(source: str, lat: float, lon: float, start: date, end: date) -> str:
    daily = ["weather_code", "temperature_2m_max", "temperature_2m_min", "precipitation_sum"]
    if source == "forecast":
        daily.append("precipitation_probability_max")
    q = {"latitude": f"{lat:.4f}", "longitude": f"{lon:.4f}", "daily": ",".join(daily), "timezone": TIMEZONE,
         "start_date": start.isoformat(), "end_date": end.isoformat()}
    return f"{FORECAST_URL if source == 'forecast' else ARCHIVE_URL}?{urllib.parse.urlencode(q)}"


def parse_daily(payload: dict, city: str, lat: float, lon: float, source: str) -> list[WeatherDay]:
    d = payload.get("daily") or {}
    days = d.get("time") or []

    def col(name: str) -> list:
        v = d.get(name)
        return v if isinstance(v, list) and len(v) == len(days) else [None] * len(days)

    code, tmax, tmin, pr, pp = (col(n) for n in ("weather_code", "temperature_2m_max", "temperature_2m_min", "precipitation_sum",
                                                   "precipitation_probability_max"))
    out = []
    for i, ds in enumerate(days):
        out.append(WeatherDay(city, date.fromisoformat(ds), lat, lon,
                              None if code[i] is None else int(code[i]),
                              None if tmax[i] is None else round(float(tmax[i]), 1),
                              None if tmin[i] is None else round(float(tmin[i]), 1),
                              None if pr[i] is None else round(float(pr[i]), 1),
                              None if pp[i] is None else int(pp[i]), source))
    return out


# the Monday task runs right after logon / wake: the network (VPN, Wi-Fi) may need a few minutes, so wait up to ~5 min
# (weather 14-Dec-2026 failed with WinError 10060 after 3 quick tries)
RETRY_WAIT_S = (5, 15, 30, 60, 90, 120)


def fetch_json(url: str, retries: int = len(RETRY_WAIT_S) + 1, timeout: float = 30.0, sleep=time.sleep) -> dict:
    last: Exception | None = None
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "auto-scheduling-weather/1.0"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # network / HTTP error: retry with backoff
            last = e
            if i < retries - 1:
                sleep(RETRY_WAIT_S[min(i, len(RETRY_WAIT_S) - 1)])
    raise RuntimeError(f"Open-Meteo không phản hồi: {last}")


def fetch_city(city: str, start: date, end: date, today: date | None = None, fetch=fetch_json) -> list[WeatherDay]:
    xy = city_coords(city)
    if xy is None:
        raise KeyError(city)
    out: list[WeatherDay] = []
    for source, a, b in split_range(start, end, today or date.today()):
        out += parse_daily(fetch(build_url(source, xy[0], xy[1], a, b)), city, xy[0], xy[1], source)
    return out


def write_weather(conn, rows: Iterable[WeatherDay], user: str, now) -> int:
    from sqlalchemy import text

    rows = list(rows)
    for r in rows:
        conn.execute(text("DELETE FROM sched.weather_daily WHERE City = :c AND WeatherDate = :d"), {"c": r.city, "d": r.day})
    if rows:
        conn.execute(text("INSERT INTO sched.weather_daily (City, WeatherDate, Latitude, Longitude, WeatherCode, TempMax, TempMin, "
                          "PrecipMm, PrecipProbMax, Source, LoadedAt, LoadedBy) "
                          "VALUES (:c, :d, :la, :lo, :w, :tx, :tn, :p, :pp, :s, :at, :u)"),
                     [{"c": r.city, "d": r.day, "la": r.lat, "lo": r.lon, "w": r.code, "tx": r.t_max, "tn": r.t_min,
                       "p": r.precip_mm, "pp": r.precip_prob, "s": r.source, "at": now, "u": user} for r in rows])
    return len(rows)
