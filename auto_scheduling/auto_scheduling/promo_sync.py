"""Promotions from SAGE (dbo.zlo_raw_promotion) -> sched.promotion [DECISION 10-Dec-2026, Thanh].

Connection: SCHED_SAGE_CONN in .env (ADO style, read only). The SAGE table has one row per promotion x article, dates as text,
status in bby_status_text (ACTIVATED / DEACTIVATED / PLANNED). We keep one row per promotion x order type x site group.
"""
from __future__ import annotations

import os
import re
import urllib.parse
from dataclasses import dataclass
from datetime import date

from sqlalchemy import Engine, create_engine, text

# POS order type (same codes as sched.actual / fact_sales_store_channel_detail_day) -> (name, 1P / 3P)
CHANNELS: dict[str, tuple[str, str]] = {
    "10": ("Dine in", "1P"),
    "20": ("GrabFood", "3P"),
    "21": ("BeFood", "3P"),
    "22": ("Zalo Mini App", "3P"),
    "23": ("Xanh Ngon", "3P"),
    "30": ("ShopeeFood", "3P"),
    "60": ("Delivery PL (app)", "1P"),
    "70": ("Call center", "1P"),
    "80": ("Website", "1P"),
    "81": ("PL Rewards", "1P"),
}
STANDING = re.compile(r"VIP|Diamond|Member|Birthday|ZB03|Discount|Giảm giá 3-10|Giảm giá 5-15|Vòng quay", re.I)
ODBC_KEYS = (("Data Source=", "Server="), ("Initial Catalog=", "Database="), ("User ID=", "UID="), ("Password=", "PWD="),
             ("Encrypt=True", "Encrypt=yes"), ("TrustServerCertificate=True", "TrustServerCertificate=yes"),
             ("Trust Server Certificate=True", "TrustServerCertificate=yes"))


def sage_engine() -> Engine:
    conn = os.environ.get("SCHED_SAGE_CONN")
    if not conn:
        from dotenv import dotenv_values

        from .settings import REPO_ROOT

        conn = dotenv_values(REPO_ROOT / ".env").get("SCHED_SAGE_CONN")
    if not conn:
        raise RuntimeError("Thiếu SCHED_SAGE_CONN trong .env (kết nối SQL Server SAGE, chỉ đọc)")
    for a, b in ODBC_KEYS:
        conn = conn.replace(a, b)
    return create_engine("mssql+pyodbc:///?odbc_connect=" + urllib.parse.quote_plus("Driver={ODBC Driver 18 for SQL Server};" + conn))


def kind_of(description: str | None) -> str:
    return "standing" if description and STANDING.search(description) else "campaign"


@dataclass
class PromoSyncResult:
    rows: int
    first: date | None
    last: date | None


_SQL = text("""
SELECT promotion, order_type, site_group, MAX(promotion_description) AS d, MIN(on_sale_from) AS f, MAX(on_sale_to) AS t,
       MAX(bby_status_text) AS s
FROM dbo.zlo_raw_promotion
WHERE order_type IN ('10','20','21','22','23','30','60','70','80','81')
  AND promotion NOT LIKE 'Test%' AND on_sale_to >= :since AND on_sale_from < '2100-01-01' AND bby_status_text IN ('ACTIVATED','DEACTIVATED')
GROUP BY promotion, order_type, site_group""")


_ITEMS_SQL = text("""
SELECT DISTINCT promotion, order_type, site_group, article_description, material_grouping, quantity, discount_type,
       material_grouping_2, quantity_2, condition_value, get_unit, get_value_currency, time_start, time_end
FROM dbo.zlo_raw_promotion
WHERE order_type IN ('10','20','21','22','23','30','60','70','80','81')
  AND promotion NOT LIKE 'Test%' AND on_sale_to >= :since AND on_sale_from < '2100-01-01' AND bby_status_text IN ('ACTIVATED','DEACTIVATED')""")
GROUP_NAME = {"NUOC": "nước", "BANH": "bánh"}


def _money(v: float) -> str:
    return f"{v / 1000:g}K" if v >= 1000 else f"{v:g}"


def _names(items: list[str], limit: int = 3) -> str:
    items = sorted({re.sub(r"\s*\((L|M|S)\)\s*$", "", i or "").strip() for i in items if i})
    return ", ".join(items[:limit]) + (f" … (+{len(items) - limit})" if len(items) > limit else "")


def detail_of(description: str, rows: list[tuple]) -> str:
    text_ = _detail_core(description, rows)
    win = {(str(r[9])[:5], str(r[10])[:5]) for r in rows if r[9] and r[10] and str(r[9])[:5] != str(r[10])[:5]}
    if len(win) == 1:
        a, b = next(iter(win))
        text_ += f" · Khung giờ {a}–{b}"
    return text_


def _detail_core(description: str, rows: list[tuple]) -> str:
    """Plain Vietnamese summary of an offer from its SAGE article rows: ZG03 = % off the GET item (100% = free), ZG01 = fixed price.
    rows: (article, buy group, buy qty, discount type, get group, get qty, discount value, unit, price)."""
    arts = [r[0] for r in rows]
    zg03 = [r for r in rows if r[3] == "ZG03"]
    zg01 = [r for r in rows if r[3] == "ZG01"]
    m = re.search(r"mua\s*(\d+)\s*t[ặa]ng\s*(\d+)", description, re.I)
    if zg03:
        pct = max(float(r[6] or 0) for r in zg03 if r[7] == "%") if any(r[7] == "%" for r in zg03) else 0
        buy = m.group(1) if m else str(int(float(zg03[0][2] or 1)))
        get = m.group(2) if m else str(int(float(zg03[0][5] or 1)))
        what = f"{get} ly" + (" miễn phí" if pct >= 100 else f" giảm {pct:g}%")
        return f"Mua {buy} ly tặng {what}. Áp dụng: {_names(arts)}"
    if zg01:
        groups = {r[4] for r in zg01 if r[4] in GROUP_NAME}
        if groups:      # combo of one item per group (e.g. 1 bánh + 1 nước)
            parts, total = [], 0.0
            for g in sorted(groups):
                gr = [r for r in zg01 if r[4] == g]
                q = int(float(gr[0][5] or 1))
                price = max(float(r[8] or 0) for r in gr)
                parts.append(f"{q} {GROUP_NAME[g]}")
                total += q * price
            return f"Combo {' + '.join(parts)} giá {_money(total)}. " + "; ".join(
                f"{GROUP_NAME[g].capitalize()}: {_names([r[0] for r in zg01 if r[4] == g])}" for g in sorted(groups))
        distinct = {r[0]: float(r[8] or 0) for r in zg01}
        mt = re.search(r"(\d+(?:[.,]\d+)?)\s*k", description, re.I)
        total = float(mt.group(1).replace(",", ".")) * 1000 if mt else sum(distinct.values())
        if len(distinct) == 1:
            return f"{_names(arts)} đồng giá {_money(total)}"
        bakery = [a for a in distinct if re.match(r"\s*b[áa]nh", a, re.I)]
        drinks = [a for a in distinct if a not in bakery]
        if bakery and drinks:       # mixed: pick one bakery item + one drink
            return (f"Combo 1 bánh + 1 nước giá {_money(total)}. Bánh: {_names(bakery, 2)}; Nước: {_names(drinks, 3)}")
        return f"Combo {len(distinct)} ly giá {_money(total)}: {_names(arts, 6)}"
    return _names(arts, 4)


def build_details(since: date) -> dict[tuple, str]:
    with sage_engine().connect() as c:
        rows = c.execute(_ITEMS_SQL, {"since": f"{since:%Y-%m-%d}"}).fetchall()
    by: dict[tuple, list[tuple]] = {}
    for pid, ot, site, art, mg, q, dt, mg2, q2, cv, gu, gc, ts, te in rows:
        by.setdefault((str(pid)[:20], ot, str(site)[:40]), []).append((art, mg, q, dt, mg2, q2, cv, gu, gc, ts, te))
    return by


def read_sage(since: date) -> list[dict]:
    with sage_engine().connect() as c:
        rows = c.execute(_SQL, {"since": f"{since:%Y-%m-%d}"}).fetchall()
    items = build_details(since)
    out = []
    for pid, ot, site, desc, f, t, status in rows:
        if (desc or "").lower().startswith("test") or ot not in CHANNELS:
            continue
        name, grp = CHANNELS[ot]
        out.append({"PromotionId": str(pid)[:20], "OrderType": ot, "ChannelName": name, "ChannelGroup": grp,
                    "SiteGroup": str(site)[:40], "Description": (desc or "")[:300], "Kind": kind_of(desc), "Status": status,
                    "Detail": detail_of(desc or "", items.get((str(pid)[:20], ot, str(site)[:40]), []))[:600],
                    "OnSaleFrom": date.fromisoformat(str(f)[:10]), "OnSaleTo": date.fromisoformat(str(t)[:10])})
    return out


def sync_promotions(engine: Engine, since: date = date(2026, 1, 1), dry_run: bool = False) -> PromoSyncResult:
    rows = read_sage(since)
    if rows and not dry_run:
        with engine.begin() as c:
            c.execute(text("DELETE FROM sched.promotion"))
            c.execute(text("INSERT INTO sched.promotion (PromotionId, OrderType, ChannelName, ChannelGroup, SiteGroup, Description, Kind, "
                           "Status, OnSaleFrom, OnSaleTo, Detail) VALUES (:PromotionId, :OrderType, :ChannelName, :ChannelGroup, :SiteGroup, "
                           ":Description, :Kind, :Status, :OnSaleFrom, :OnSaleTo, :Detail)"), rows)
    return PromoSyncResult(len(rows), min((r["OnSaleFrom"] for r in rows), default=None), max((r["OnSaleTo"] for r in rows), default=None))
