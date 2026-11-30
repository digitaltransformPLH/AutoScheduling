"""Excel report of a back-test run (Vietnamese): verdict B vs A, all scenarios, days, gaps, violations, forecast."""
from __future__ import annotations

from datetime import date
from pathlib import Path

import pandas as pd
from openpyxl import load_workbook
from openpyxl.styles import Alignment, Font, PatternFill

from .evaluate import METRICS
from .runner import SCENARIOS, StoreWeekBacktest

# pass criteria of engine (B) vs SM plan (A), agreed before the run
CRITERIA = [
    ("labor_hours", "Giờ công engine ≤ SM", lambda b, a: b <= a + 1e-9),
    ("coverage_pct", "% đủ người engine ≥ SM", lambda b, a: b >= a - 1e-9),
    ("no_mod_hours", "Giờ không có quản lý engine ≤ SM", lambda b, a: b <= a),
    ("days_in_band", "Ngày TCPH trong khoảng engine ≥ SM", lambda b, a: b >= a),
    ("violations", "Engine không vi phạm quy định", lambda b, a: b == 0),
]
LABEL = {k: v for k, v, _ in METRICS}
GOOD, BAD, HEAD = PatternFill("solid", fgColor="E3EED3"), PatternFill("solid", fgColor="F8DCD5"), PatternFill("solid", fgColor="0F5B3A")

METHOD = [
    "PHƯƠNG PHÁP",
    "Mỗi lịch được chấm trên cùng một nhu cầu: TC thực tế theo giờ (nếu chưa nạp thì dùng forecast và ghi rõ).",
    "Số người cần mỗi giờ = TC / TCPH target, làm tròn 0.5 lên, tối thiểu 2 người — cùng công thức engine dùng để xếp.",
    "A  = lịch SM đã xếp (File 2 Upload Phân Công đã upload).",
    "A2 = chấm công thực tế (giờ vào/ra): tham chiếu những gì thật sự xảy ra (đổi ca, nghỉ đột xuất).",
    "B  = engine xếp với forecast có trước tuần đó — đúng như khi chạy pilot.",
    "C  = engine xếp với TC thực tế — mức trần; B kém xa C nghĩa là sai số đến từ forecast, không phải cách xếp.",
    "TCPH = TC / giờ công (Regular + Training, không tính NSO). Khoảng target = target × [0.95, 1.05].",
    "Giờ-người thiếu / dư: so số người có mặt mỗi giờ với số người cần. Giờ cao điểm = giờ cần nhiều hơn mức tối thiểu.",
    "Vi phạm: FT/quản lý > 48 giờ hoặc > 6 ngày/tuần, ca PT ngoài 4–8 giờ, trùng lịch bận, ca ngoài giờ mở cửa (kể cả 30' setup/dọn).",
    "Skill: % giờ quầy bắt buộc có nhân viên level 3 theo Proficiency Chart hiện tại (không phải tại thời điểm tuần đó).",
    "Tiêu chí đạt (B so với A) được chốt trước khi chạy: xem sheet Kết luận.",
]


def _rows_summary(results: list[StoreWeekBacktest]) -> pd.DataFrame:
    rows = []
    for res in results:
        for key, sc in res.cards.items():
            row = {"Store": res.store_id, "Tuần": res.week_start, "Phương án": SCENARIOS[key], "Chấm theo": sc.demand_basis}
            for k, label, _ in METRICS:
                v = sc.week.get(k)
                row[label] = ("Có" if v else "Không") if isinstance(v, bool) else v
            row["Ghi chú"] = sc.note
            rows.append(row)
    return pd.DataFrame(rows)


def _total(cards) -> dict:
    """Totals over several store-weeks of one scenario (hours summed, % re-weighted)."""
    w = [c.week for c in cards]
    if not w:
        return {}
    req = sum(x["req_hours"] for x in w)
    cov = sum((x["coverage_pct"] or 0) * x["req_hours"] / 100 for x in w)
    lab = sum(x["labor_hours"] for x in w)
    tc = sum(x["tc"] for x in w)
    return {"labor_hours": lab, "tc": tc, "tcph": round(tc / lab, 2) if lab else None,
            "coverage_pct": round(100 * cov / req, 1) if req else None,
            **{k: sum(x[k] for x in w) for k in ("gap_hours", "peak_gap_hours", "over_hours", "no_mod_hours", "violations",
                                                 "days_in_band", "open_close_short_days")}}


def _verdict(results: list[StoreWeekBacktest]) -> tuple[pd.DataFrame, pd.DataFrame]:
    rows = []
    for res in results:
        a, b = res.cards.get("A"), res.cards.get("B")
        if not (a and b):
            continue
        row = {"Store": res.store_id, "Tuần": res.week_start, "Chấm theo": b.demand_basis}
        passed = 0
        for k, label, fn in CRITERIA:
            ok = fn(b.week[k] or 0, a.week[k] or 0)
            passed += ok
            row[label] = f"{'ĐẠT' if ok else 'KHÔNG'} (B {b.week[k]} / A {a.week[k]})"
        row["Số tiêu chí đạt"] = f"{passed}/{len(CRITERIA)}"
        rows.append(row)
    per_week = pd.DataFrame(rows)

    totals = []
    by_key: dict[str, list] = {}
    for res in results:
        if "A" in res.cards and "B" in res.cards:        # only store-weeks where A and B can be compared
            for key, sc in res.cards.items():
                by_key.setdefault(key, []).append(sc)
    keys = [k for k in ("A", "A2", "B", "C") if k in by_key]
    labels = [("labor_hours", "Giờ công"), ("tc", "TC"), ("tcph", "TCPH"), ("coverage_pct", "% đủ người"), ("gap_hours", "Giờ-người thiếu"),
              ("peak_gap_hours", "Thiếu giờ cao điểm"), ("over_hours", "Giờ-người dư"), ("no_mod_hours", "Giờ không quản lý"),
              ("days_in_band", "Ngày TCPH trong khoảng"), ("open_close_short_days", "Ngày thiếu mở/đóng"), ("violations", "Vi phạm")]
    tot = {k: _total(by_key[k]) for k in keys}
    for k, label in labels:
        row = {"Chỉ số": label, **{SCENARIOS[x]: tot[x].get(k) for x in keys}}
        if "A" in tot and "B" in tot and isinstance(tot["A"].get(k), (int, float)) and isinstance(tot["B"].get(k), (int, float)):
            av, bv = tot["A"][k], tot["B"][k]
            row["B − A"] = round(bv - av, 2)
            row["B so với A %"] = round(100 * (bv - av) / av, 1) if av else None
        totals.append(row)
    return per_week, pd.DataFrame(totals)


def write_report(results: list[StoreWeekBacktest], path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    per_week, totals = _verdict(results)
    notes = [{"Store": r.store_id, "Tuần": r.week_start, "Ghi chú": n} for r in results for n in r.notes]
    days = [{"Store": r.store_id, "Tuần": r.week_start, "Phương án": SCENARIOS[k], **d} for r in results for k, sc in r.cards.items() for d in sc.days]
    gaps = [{"Store": r.store_id, "Phương án": SCENARIOS[k], **g} for r in results for k, sc in r.cards.items() for g in sc.gaps]
    viol = [{"Store": r.store_id, "Tuần": r.week_start, "Phương án": SCENARIOS[k], **v} for r in results for k, sc in r.cards.items()
            for v in sc.violations]
    fc_days = [{"Store": r.store_id, **d} for r in results for d in r.forecast_days]
    fc_week = [{"Store": r.store_id, "Tuần": r.week_start, "TC forecast": r.forecast_week["forecast"], "TC thực tế": r.forecast_week["actual"],
                "Lệch tuần %": r.forecast_week["bias_pct"], "WAPE theo giờ %": r.forecast_week["wape_hour_pct"]}
               for r in results if r.forecast_week]
    head = pd.DataFrame({"Back-test lịch tự động": [
        f"Store: {', '.join(sorted({r.store_id for r in results}))}",
        f"Tuần: {', '.join(sorted({f'{r.week_start:%d/%m/%Y}' for r in results}))}",
        f"Tạo lúc: {date.today():%d/%m/%Y}",
        "So sánh engine (B) với lịch SM (A) trên cùng nhu cầu; tổng hợp chỉ gồm các store-tuần có cả A và B.",
    ]})
    with pd.ExcelWriter(path, engine="openpyxl") as xw:
        head.to_excel(xw, sheet_name="Kết luận", index=False, startrow=0)
        start = len(head) + 2
        if not totals.empty:
            totals.to_excel(xw, sheet_name="Kết luận", index=False, startrow=start)
            start += len(totals) + 3
        if not per_week.empty:
            per_week.to_excel(xw, sheet_name="Kết luận", index=False, startrow=start)
        else:
            pd.DataFrame({"": ["Chưa có store-tuần nào có cả lịch SM (A) và engine (B) — nạp File 2 bằng load-actuals"]}).to_excel(
                xw, sheet_name="Kết luận", index=False, startrow=start)
        _rows_summary(results).to_excel(xw, sheet_name="Tổng hợp", index=False)
        pd.DataFrame(days).to_excel(xw, sheet_name="Theo ngày", index=False)
        pd.DataFrame(gaps or [{"": "Không có giờ thiếu người"}]).to_excel(xw, sheet_name="Giờ thiếu người", index=False)
        pd.DataFrame(viol or [{"": "Không có vi phạm"}]).to_excel(xw, sheet_name="Vi phạm", index=False)
        if fc_week:
            pd.DataFrame(fc_week).to_excel(xw, sheet_name="Forecast", index=False)
            pd.DataFrame(fc_days).to_excel(xw, sheet_name="Forecast", index=False, startrow=len(fc_week) + 3)
        else:
            pd.DataFrame({"": ["Chưa có TC thực tế để đo sai số forecast"]}).to_excel(xw, sheet_name="Forecast", index=False)
        pd.DataFrame(notes or [{"Ghi chú": "Đủ dữ liệu"}]).to_excel(xw, sheet_name="Dữ liệu thiếu", index=False)
        pd.DataFrame({"": METHOD}).to_excel(xw, sheet_name="Phương pháp", index=False, header=False)
    _style(path)
    return path


def _style(path: Path) -> None:
    wb = load_workbook(path)
    for ws in wb.worksheets:
        for col in ws.columns:
            width = max((len(str(c.value)) for c in col if c.value is not None), default=8)
            ws.column_dimensions[col[0].column_letter].width = min(max(10, width + 2), 60)
        for row in ws.iter_rows():
            if ws.title == "Kết luận" and row[0].value in ("Chỉ số", "Store"):
                for c in row:
                    if c.value is not None:
                        c.font = Font(bold=True)
                        c.fill = PatternFill("solid", fgColor="DDE9F0")
            for c in row:
                v = c.value
                if isinstance(v, str) and v.startswith("ĐẠT"):
                    c.fill = GOOD
                elif isinstance(v, str) and v.startswith("KHÔNG ("):
                    c.fill = BAD
                if ws.title != "Phương pháp" and c.row == 1 and v is not None:
                    c.font = Font(bold=True, color="FFFFFF")
                    c.fill = HEAD
                    c.alignment = Alignment(wrap_text=True, vertical="top")
        ws.freeze_panes = "A2" if ws.title not in ("Kết luận", "Phương pháp") else None
    wb.save(path)
