"""TCPH-30 vs TCPH-60 (spec 001 T-24, AC-31, AC-35): the same store-weeks scheduled by the 30-min engine and by the
60-min engine before the switch (baseline captured at git tag `pre-30min-grid` into reports/baseline_tcph60_*.parquet).

Nothing is written to sched.Schedule*: the engine runs in memory. Employee ids are hashed (sha1, 10 chars) in both
snapshots, so the files hold no names / codes and shifts can still be matched one to one.

Baseline files (one parquet per frame, same stamp): baseline_tcph60_{week,roster,coverage,daily,issues}_<stamp>.parquet.
  week     : store_id, week_start, runtime_s, optimise_s, blocked, tcph_target / floor / ceiling, weekly_tcph, tcph_in_band,
             coverage_pct, manager_coverage_pct, n_critical, n_warning, ...
  roster   : store_id, week_start, emp (hash), date, start_min, end_min, hours, labor_group, employment_type, is_fixed, ...
  coverage : engine slot_coverage (60 min: slot = hour; 30 min: slot = start minute, hour = slot // 60)
  daily    : engine daily_kpi
"""
from __future__ import annotations

import hashlib
import time
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

import pandas as pd

from ..config import SLOT_H, Config
from ..pipeline import SqlSource, run_store_week

FRAMES = ("week", "roster", "coverage", "daily", "issues")


def emp_hash(eid) -> str:
    return hashlib.sha1(str(eid).encode()).hexdigest()[:10]


@dataclass
class Snapshot:
    week: list[dict] = field(default_factory=list)
    roster: list[dict] = field(default_factory=list)
    coverage: list[pd.DataFrame] = field(default_factory=list)
    daily: list[pd.DataFrame] = field(default_factory=list)
    issues: list[dict] = field(default_factory=list)

    def frames(self) -> dict[str, pd.DataFrame]:
        return {"week": pd.DataFrame(self.week), "roster": pd.DataFrame(self.roster),
                "coverage": pd.concat(self.coverage, ignore_index=True) if self.coverage else pd.DataFrame(),
                "daily": pd.concat(self.daily, ignore_index=True) if self.daily else pd.DataFrame(),
                "issues": pd.DataFrame(self.issues)}


def capture(snap: Snapshot, res, runtime_s: float, optimise_s: float | None = None) -> None:
    """Add one engine RunResult to the snapshot (same layout as the baseline files)."""
    s, w = res.store_id, res.week_start
    st = res.swi.store if res.swi else None
    row = {"store_id": s, "week_start": w, "runtime_s": round(runtime_s, 2), "optimise_s": optimise_s, "blocked": res.roster is None,
           "tcph_target": st.tcph_target if st else None, "tcph_floor": st.tcph_floor if st else None,
           "tcph_ceiling": st.tcph_ceiling if st else None, "is_24h": st.is_24h if st else None,
           "hours_label": st.hours_label if st else None}
    if res.kpi:
        k = res.kpi
        row.update(weekly_tcph=k.weekly_tcph, tcph_in_band=k.tcph_in_band, coverage_pct=k.coverage_pct,
                   manager_coverage_pct=k.manager_coverage_pct, demand_labor_hours=k.demand_labor_hours,
                   scheduled_labor_hours=k.scheduled_labor_hours, skill_coverage_pct=k.skill_coverage_pct,
                   planning_status=k.planning_status)
    row["n_critical"] = sum(i.severity == "CRITICAL" for i in res.issues)
    row["n_warning"] = sum(i.severity == "WARNING" for i in res.issues)
    snap.week.append(row)
    for i in res.issues:
        snap.issues.append({"store_id": s, "week_start": w, "code": i.code, "severity": i.severity, "date": i.date})
    if res.roster is None:
        return
    for sh in res.roster.all_shifts():
        e = res.roster.emps[sh.employee_id]
        snap.roster.append({"store_id": s, "week_start": w, "emp": emp_hash(sh.employee_id), "date": sh.date, "start_min": sh.start_min,
                            "end_min": sh.end_min, "hours": sh.hours, "labor_group": e.labor_group, "employment_type": e.employment_type,
                            "is_fixed": e.is_fixed, "is_manager": e.is_manager, "tags": "|".join(sorted(sh.tags))})
    c = res.coverage.drop(columns=[x for x in ("skill_note",) if x in res.coverage.columns]).copy()
    c["week_start"] = w
    snap.coverage.append(c)
    d = res.daily_kpi.copy()
    d["week_start"] = w
    snap.daily.append(d)


def baseline_paths(week_file: str | Path) -> dict[str, Path]:
    p = Path(week_file)
    if "_week_" not in p.name:
        raise ValueError(f"{p.name}: expected the baseline 'week' file (baseline_tcph60_week_<stamp>.parquet)")
    return {f: p.with_name(p.name.replace("_week_", f"_{f}_")) for f in FRAMES}


def read_baseline(week_file: str | Path) -> dict[str, pd.DataFrame]:
    out = {}
    for f, p in baseline_paths(week_file).items():
        df = pd.read_parquet(p)
        for c in ("week_start", "date"):
            if c in df.columns:
                df[c] = pd.to_datetime(df[c]).dt.date
        if "store_id" in df.columns:
            df["store_id"] = df["store_id"].astype(str)
        out[f] = df
    return out


def run_current(pairs: list[tuple[str, date]], cfg: Config, availability_week: date | None, log=print) -> Snapshot:
    from .. import pipeline

    snap = Snapshot()
    timing: dict[str, float] = {}
    orig = pipeline.optimise

    def timed(*a, **k):
        t0 = time.perf_counter()
        try:
            return orig(*a, **k)
        finally:
            timing["t"] = time.perf_counter() - t0

    pipeline.optimise = timed
    try:
        for store, week in pairs:
            timing.clear()
            t0 = time.perf_counter()
            res = run_store_week(store, week, cfg.with_overrides(allow_past_weeks=True), SqlSource(availability_week=availability_week),
                                 write_outputs=False)
            rt = time.perf_counter() - t0
            capture(snap, res, rt, round(timing.get("t", 0.0), 2))
            k = res.kpi
            log(f"{store} {week:%d/%m}: {rt:.1f}s" + (f" · TCPH {k.weekly_tcph:.2f} · đủ người {k.coverage_pct:.1f}%" if k and k.weekly_tcph
                                                       else " · không xếp được"))
    finally:
        pipeline.optimise = orig
    return snap


# ----------------------------------------------------------------------------- comparison
def _hourly(cov: pd.DataFrame, grid30: bool) -> pd.DataFrame:
    """Coverage per hour. 60-min rows as is; 30-min rows rolled up like ScheduleHourlyCoverage (Q-15: needed = max,
    scheduled = min, TC = sum)."""
    if cov.empty:
        return cov
    if not grid30:
        out = cov.rename(columns={"slot": "hour"})
        return out[["store_id", "week_start", "date", "hour", "forecast_tc", "required_staff", "scheduled_staff", "scheduled_manager"]]
    g = cov.groupby(["store_id", "week_start", "date", "hour"], as_index=False).agg(
        forecast_tc=("forecast_tc", "sum"), required_staff=("required_staff", "max"), scheduled_staff=("scheduled_staff", "min"),
        scheduled_manager=("scheduled_manager", "min"))
    return g


def _gap_stats(cov: pd.DataFrame, slot_h: float) -> pd.DataFrame:
    """Per store-week: people-hours missing, hours with a gap / without MOD (on the run's own grid)."""
    if cov.empty:
        return pd.DataFrame(columns=["store_id", "week_start"])
    c = cov.assign(gap_h=cov["staff_gap"] * slot_h, gap_slot_h=(cov["staff_gap"] > 0) * slot_h,
                   nomod_h=(cov["scheduled_manager"] < 1) * slot_h, req_h=cov["required_staff"] * slot_h,
                   peak_gap_h=cov["staff_gap"].where(cov["required_staff"] > 2, 0) * slot_h)
    return c.groupby(["store_id", "week_start"], as_index=False)[["gap_h", "gap_slot_h", "nomod_h", "req_h", "peak_gap_h"]].sum()


def _shift_diff(r60: pd.DataFrame, r30: pd.DataFrame) -> pd.DataFrame:
    """Per store-week: shifts that differ (employee-day with a shift in only one roster or another start / end)."""
    key = ["store_id", "week_start", "emp", "date"]
    a = r60[key + ["start_min", "end_min"]] if len(r60) else pd.DataFrame(columns=key + ["start_min", "end_min"])
    b = r30[key + ["start_min", "end_min"]] if len(r30) else pd.DataFrame(columns=key + ["start_min", "end_min"])
    m = a.merge(b, on=key, how="outer", suffixes=("_60", "_30"))
    m["diff"] = ~((m["start_min_60"] == m["start_min_30"]) & (m["end_min_60"] == m["end_min_30"]))
    m["same"] = ~m["diff"]
    out = m.groupby(["store_id", "week_start"], as_index=False).agg(shifts_60=("start_min_60", "count"),
                                                                   shifts_30=("start_min_30", "count"),
                                                                   shifts_diff=("diff", "sum"), shifts_same=("same", "sum"))
    return out


def _labor(r: pd.DataFrame) -> pd.DataFrame:
    if r.empty:
        return pd.DataFrame(columns=["store_id", "week_start", "reg_h", "nso_train_h", "ft_h", "pt_h"])
    x = r.assign(reg=r["hours"].where(r["labor_group"] == "Regular", 0.0), other=r["hours"].where(r["labor_group"] != "Regular", 0.0),
                 ft=r["hours"].where(r["is_fixed"], 0.0), pt=r["hours"].where(~r["is_fixed"].astype(bool), 0.0))
    return x.groupby(["store_id", "week_start"], as_index=False).agg(reg_h=("reg", "sum"), nso_train_h=("other", "sum"),
                                                                    ft_h=("ft", "sum"), pt_h=("pt", "sum"))


def compare(base: dict[str, pd.DataFrame], cur: dict[str, pd.DataFrame]) -> dict[str, pd.DataFrame]:
    """-> sheets: "TCPH 30 vs 60" (one row per store-week), "Tổng hợp", "Theo ngày", "Theo giờ", "Ghi chú"."""
    k = ["store_id", "week_start"]
    wk60, wk30 = base["week"], cur["week"]
    keys = wk30[k].merge(wk60[k], on=k)
    w = keys.merge(wk60.add_suffix("_60").rename(columns={"store_id_60": "store_id", "week_start_60": "week_start"}), on=k, how="left")
    w = w.merge(wk30.add_suffix("_30").rename(columns={"store_id_30": "store_id", "week_start_30": "week_start"}), on=k, how="left")
    lab = _labor(base["roster"]).merge(_labor(cur["roster"]), on=k, how="outer", suffixes=("_60", "_30"))
    gaps = _gap_stats(base["coverage"], 1.0).merge(_gap_stats(cur["coverage"], SLOT_H), on=k, how="outer", suffixes=("_60", "_30"))
    diff = _shift_diff(base["roster"], cur["roster"])
    viol60 = base["issues"][base["issues"]["severity"] == "CRITICAL"].groupby(k).size().rename("violations_60")
    viol30 = cur["issues"][cur["issues"]["severity"] == "CRITICAL"].groupby(k).size().rename("violations_30")
    w = w.merge(lab, on=k, how="left").merge(gaps, on=k, how="left").merge(diff, on=k, how="left")
    w = w.merge(viol60.reset_index(), on=k, how="left").merge(viol30.reset_index(), on=k, how="left")
    for c in ("violations_60", "violations_30"):
        w[c] = w[c].fillna(0).astype(int)

    def band_label(row, sfx):
        t = row.get(f"weekly_tcph{sfx}")
        if t is None or t != t:
            return "—"
        lo, hi = row.get("tcph_floor_60"), row.get("tcph_ceiling_60")
        return "trong band" if lo - 1e-9 <= t <= hi + 1e-9 else ("thấp" if t < lo else "cao")

    rows = []
    for r in w.to_dict("records"):
        rt60, rt30 = r.get("runtime_s_60"), r.get("runtime_s_30")
        rows.append({
            "Store": r["store_id"], "Tuần": r["week_start"], "Giờ mở cửa": r.get("hours_label_30"),
            "TCPH target": r.get("tcph_target_30"),
            "Không xếp được (60 / 30)": f"{'có' if r.get('blocked_60') else 'không'} / {'có' if r.get('blocked_30') else 'không'}",
            "Giờ Regular 60": r.get("reg_h_60"), "Giờ Regular 30": r.get("reg_h_30"),
            "Chênh giờ Regular": _sub(r.get("reg_h_30"), r.get("reg_h_60")),
            "Giờ NSO/Training 60": r.get("nso_train_h_60"), "Giờ NSO/Training 30": r.get("nso_train_h_30"),
            "Giờ FT/QL 60": r.get("ft_h_60"), "Giờ FT/QL 30": r.get("ft_h_30"), "Giờ PT 60": r.get("pt_h_60"), "Giờ PT 30": r.get("pt_h_30"),
            "TCPH tuần 60": _r2(r.get("weekly_tcph_60")), "TCPH tuần 30": _r2(r.get("weekly_tcph_30")),
            "Band 60": band_label(r, "_60"), "Band 30": band_label(r, "_30"),
            "% đủ người 60": _r1(r.get("coverage_pct_60")), "% đủ người 30": _r1(r.get("coverage_pct_30")),
            "Người-giờ cần 60": r.get("req_h_60"), "Người-giờ cần 30": r.get("req_h_30"),
            "Người-giờ thiếu 60": r.get("gap_h_60"), "Người-giờ thiếu 30": r.get("gap_h_30"),
            "Thiếu giờ cao điểm 60": r.get("peak_gap_h_60"), "Thiếu giờ cao điểm 30": r.get("peak_gap_h_30"),
            "Giờ có slot thiếu người 60": r.get("gap_slot_h_60"), "Giờ có slot thiếu người 30": r.get("gap_slot_h_30"),
            "Giờ không có MOD 60": r.get("nomod_h_60"), "Giờ không có MOD 30": r.get("nomod_h_30"),
            "Vi phạm (lỗi) 60": r["violations_60"], "Vi phạm (lỗi) 30": r["violations_30"],
            "Cảnh báo 60": r.get("n_warning_60"), "Cảnh báo 30": r.get("n_warning_30"),
            "Số ca 60": r.get("shifts_60"), "Số ca 30": r.get("shifts_30"), "Ca giống hệt": r.get("shifts_same"),
            "Ca khác nhau": r.get("shifts_diff"),
            "Thời gian chạy 60 (s)": rt60, "Thời gian chạy 30 (s)": rt30,
            "Tỷ lệ thời gian 30/60": round(rt30 / rt60, 2) if rt60 and rt30 else None,
        })
    per_sw = pd.DataFrame(rows)

    ok = per_sw[(per_sw["Không xếp được (60 / 30)"] == "không / không")]
    total = {
        "Store-tuần so sánh": len(per_sw), "Store-tuần xếp được cả 2": len(ok),
        "Giờ Regular 60": ok["Giờ Regular 60"].sum(), "Giờ Regular 30": ok["Giờ Regular 30"].sum(),
        "Chênh giờ Regular": ok["Chênh giờ Regular"].sum(),
        "TCPH trong band 60 (store-tuần)": int((ok["Band 60"] == "trong band").sum()),
        "TCPH trong band 30 (store-tuần)": int((ok["Band 30"] == "trong band").sum()),
        "Người-giờ thiếu 60": ok["Người-giờ thiếu 60"].sum(), "Người-giờ thiếu 30": ok["Người-giờ thiếu 30"].sum(),
        "Giờ không có MOD 60": ok["Giờ không có MOD 60"].sum(), "Giờ không có MOD 30": ok["Giờ không có MOD 30"].sum(),
        "Vi phạm (lỗi) 60": int(ok["Vi phạm (lỗi) 60"].sum()), "Vi phạm (lỗi) 30": int(ok["Vi phạm (lỗi) 30"].sum()),
        "Ca khác nhau": int(ok["Ca khác nhau"].sum()), "Tổng số ca 30": int(ok["Số ca 30"].sum()),
        "Thời gian chạy 60 TB (s)": round(per_sw["Thời gian chạy 60 (s)"].mean(), 2),
        "Thời gian chạy 30 TB (s)": round(per_sw["Thời gian chạy 30 (s)"].mean(), 2),
        "Thời gian chạy 30 max (s)": per_sw["Thời gian chạy 30 (s)"].max(),
        "Tỷ lệ 30/60 max": per_sw["Tỷ lệ thời gian 30/60"].max(),
        "AC-35 (≤ 60 s và ≤ 2.5× / store-tuần)": "ĐẠT" if (per_sw["Thời gian chạy 30 (s)"].max() <= 60
                                                       and (per_sw["Tỷ lệ thời gian 30/60"].dropna() <= 2.5).all()) else "KHÔNG ĐẠT",
    }
    summary = pd.DataFrame([{"Chỉ số": a, "Giá trị": b} for a, b in total.items()])

    dcols = ["store_id", "week_start", "date", "adtc", "labor_reg", "tcph", "tcph_in_band", "required_hours", "staff_gap_hours"]
    d60 = base["daily"][[c for c in dcols if c in base["daily"].columns]]
    d60 = d60[d60["date"].notna() & d60.get("adtc", pd.Series(dtype=float)).notna()]
    d30 = cur["daily"][[c for c in dcols if c in cur["daily"].columns]]
    d30 = d30[d30["adtc"].notna()]
    days = d60.merge(d30, on=["store_id", "week_start", "date"], how="outer", suffixes=(" 60", " 30"))
    days = days.rename(columns={"store_id": "Store", "week_start": "Tuần", "date": "Ngày"}).round(2)

    h60 = _hourly(base["coverage"], grid30=False)
    h30 = _hourly(cur["coverage"], grid30=True)
    hours = h60.merge(h30, on=["store_id", "week_start", "date", "hour"], how="outer", suffixes=(" 60", " 30"))
    hours = hours.rename(columns={"store_id": "Store", "week_start": "Tuần", "date": "Ngày", "hour": "Giờ"}).round(2)

    notes = pd.DataFrame({"Ghi chú": [
        "60 = engine lưới 60 phút trước khi chuyển (tag git pre-30min-grid, forecast giờ sched.vw_engine_forecast).",
        "30 = engine lưới 30 phút (forecast 30 phút sched.vw_engine_forecast_30min), cùng cách tính TCPH, cùng input nhân viên / lịch bận.",
        "Người cần mỗi slot: 60 = TC giờ / target; 30 = TC 30 phút / target / 0,5. Làm tròn 0,5 lên, tối thiểu 2 người, MOD nằm trong số người.",
        "Người-giờ thiếu / Giờ không có MOD: tính trên lưới của từng bản (60: mỗi giờ = 1h; 30: mỗi slot = 0,5h). "
        "Lưới 60 tính ca 06:30–14:30 phủ cả giờ 14:00–15:00 (dư nửa giờ bàn giao), lưới 30 tính đúng từng nửa giờ.",
        "Theo giờ: bản 30 gộp 2 nửa giờ như ScheduleHourlyCoverage (cần = max, có = min, TC = tổng).",
        "Ca khác nhau = nhân viên-ngày có ca ở 1 bản mà không có ở bản kia, hoặc giờ bắt đầu / kết thúc khác. Mã nhân viên được băm (không có tên).",
        "Thời gian chạy = run_store_week trong bộ nhớ (đọc input + xếp + kiểm tra), cùng máy dev; không ghi sched.Schedule*.",
    ]})
    return {"TCPH 30 vs 60": per_sw, "Tổng hợp": summary, "Theo ngày": days, "Theo giờ": hours, "Ghi chú": notes}


def write_compare(sheets: dict[str, pd.DataFrame], out: Path) -> Path:
    out.parent.mkdir(parents=True, exist_ok=True)
    with pd.ExcelWriter(out, engine="openpyxl") as xw:
        for name, df in sheets.items():
            df.to_excel(xw, sheet_name=name[:31], index=False)
            ws = xw.book[name[:31]]
            ws.freeze_panes = "A2"
            for col in ws.columns:
                width = max((len(str(c.value)) for c in col if c.value is not None), default=0)
                ws.column_dimensions[col[0].column_letter].width = max(8, min(48, width + 2))
    return out


def save_snapshot(snap: Snapshot, out_dir: Path, prefix: str, stamp: str) -> list[Path]:
    paths = []
    for name, df in snap.frames().items():
        df = df.copy()
        for col in df.columns:
            if df[col].dtype == object:
                df[col] = df[col].map(lambda v: v if v is None or isinstance(v, (str, bool, int, float)) else str(v))
        p = out_dir / f"{prefix}_{name}_{stamp}.parquet"
        df.to_parquet(p, index=False)
        paths.append(p)
    return paths


def _sub(a, b):
    return None if a is None or b is None or a != a or b != b else round(float(a) - float(b), 1)


def _r1(v):
    return None if v is None or v != v else round(float(v), 1)


def _r2(v):
    return None if v is None or v != v else round(float(v), 2)
