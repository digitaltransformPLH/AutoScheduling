"""Command line entry point (inputs always from SQL Server views sched.vw_engine_*, same as the web).

    python -m auto_scheduling load-inputs --stores 2189,2030 --week 2026-11-16 --tcph 2189=5.75
    python -m auto_scheduling run      --stores 2189,2184,2030 --week 2026-11-09
    python -m auto_scheduling check    --store 2184 --week 2026-11-09 --allow-past-weeks
    python -m auto_scheduling schedule --stores 2189,2184,2030 --week 2026-11-09 --allow-past-weeks --export-file2

Back-test (so sánh lịch SM với engine trên TC thực tế):
    python -m auto_scheduling backtest-template --stores 2184,2189,2030 --weeks 2026-10-26:2026-11-23 --out tc_template.xlsx
    python -m auto_scheduling load-actuals --tc tc_thuc_te.xlsx --file2 "File2_2184_*.xlsx" --attendance cham_cong.xlsx
    python -m auto_scheduling backtest --stores 2184,2189,2030 --weeks 2026-10-26:2026-11-23

Cup per TC (CPCH):
    python -m auto_scheduling sync-cup-per-tc --stores 2019 --as-of 2026-12-09

So sánh 3 cách xếp (Palexy / target / đủ người) trên số ly thực tế, kết quả hiện ở tab Backtest (chỉ Administrator):
    python -m auto_scheduling compare3 --store 2030 --week 2026-12-07 --palexy "Schedule_W50.xlsx" --user thanh

Cách tính nhu cầu (toàn chuỗi, sched.demand_method_setting; spec 001):
    python -m auto_scheduling demand-method                 # giá trị hiện tại + lịch sử
    python -m auto_scheduling demand-method --set tcph --user ops@phuclong.com.vn
    run / check / schedule / backtest: --demand-method tcph (thắng env SCHED_DEMAND_METHOD và bảng)

So sánh TCPH-30 với baseline TCPH-60 (spec 001 T-24, chụp bằng engine trước tag pre-30min-grid):
    python -m auto_scheduling backtest --stores 2189,2030 --weeks 2026-10-26:2026-11-16 \
        --compare-baseline reports/baseline_tcph60_week_20261026-20261116.parquet
"""
from __future__ import annotations

import argparse
import sys

from .config import DEFAULT_CONFIG, REPORTS_DIR
from .pipeline import RunResult, SqlSource, prepare_store_week, run_store_week
from .timeutil import WEEKDAYS, fmt_hhmm, to_date


def _paths(args) -> SqlSource:
    """SQL Server views; --availability-week (default SCHED_DEFAULT_AVAILABILITY_WEEK) = busy-data week reused (back-test)."""
    from .settings import get_settings

    aw = getattr(args, "availability_week", None) or get_settings().default_availability_week
    return SqlSource(availability_week=to_date(aw) if aw else None)


def _demand_method(args) -> str:
    """--demand-method > SCHED_DEMAND_METHOD > sched.vw_demand_method_current > cpch; SystemExit with the Vietnamese message
    when the value is invalid or this engine build cannot schedule with it (cpch before phase P3)."""
    from .inputs import demand_method as dm
    from .settings import get_settings

    engine = None
    if not getattr(args, "demand_method", None) and not get_settings().demand_method:
        from .db import get_engine
        engine = get_engine()
    raw, src = dm.resolve(getattr(args, "demand_method", None), get_settings().demand_method, engine)
    try:
        method = dm.validate(raw)
    except dm.DemandMethodError as exc:
        raise SystemExit(f"{exc} [nguồn: {src}]") from exc
    print(f"cách tính nhu cầu: {method.upper()} (nguồn: {src})")
    return method


def _cmd_demand_method(args) -> int:
    """Show / set the chain-wide demand method (sched.demand_method_setting, append-only)."""
    import getpass

    from .db import get_engine
    from .inputs import demand_method as dm

    eng = get_engine()
    if args.set:
        try:
            new_id = dm.set_method(eng, args.set, args.user or getpass.getuser(), args.note)
        except dm.DemandMethodError as exc:
            print(exc)
            return 2
        print(f"đã ghi cách tính {dm.normalise(args.set)} (Id {new_id}); áp dụng cho lần Tạo lịch tiếp theo")
        if dm.normalise(args.set) not in dm.READY_METHODS:
            print(f"CẢNH BÁO: {dm.not_ready_message(dm.normalise(args.set))}")
    cur = dm.read_current(eng)
    print(f"hiện tại: {cur or '(bảng trống -> ' + dm.DEFAULT_METHOD + ')'}")
    for h in dm.history(eng, 10):
        print(f"  #{h['Id']} {h['Method']} · {h['ChangedBy']} · {h['ChangedAt']:%d/%m/%Y %H:%M}" + (f" · {h['Note']}" if h["Note"] else ""))
    return 0


def _cmd_load_inputs(args) -> int:
    """Load Availability Files + OPS targets into the dbo input tables (owned by the ASP.NET app)."""
    from .config import DATA_DIR
    from .db import get_engine
    from .etl.load_inputs import load_store_workbook, upsert_ops_config
    from .inputs.availability_file import default_availability_path

    sys.stdout.reconfigure(encoding="utf-8")
    eng = get_engine()
    week = to_date(args.week) if args.week else None
    lines = [f"# DQ report · load-inputs · tuần lịch bận {week or '—'}", ""]
    for sid in [s.strip() for s in (args.stores or "").split(",") if s.strip()]:
        path = default_availability_path(DATA_DIR, sid)
        rep = load_store_workbook(eng, sid, path, None if args.employees_only else week)
        lines += rep.lines() + [""]
    if args.tcph:
        targets = {k.strip(): float(v) for k, v in (p.split("=") for p in args.tcph.split(","))}
        lines += ["## ops_store_config"] + [f"- {x}" for x in upsert_ops_config(eng, targets, delete_store_codes=tuple(
            s.strip() for s in (args.delete_config or "").split(",") if s.strip()))] + [""]
    out = DATA_DIR / "out" / "load_inputs"
    out.mkdir(parents=True, exist_ok=True)
    (out / "dq_report.md").write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(lines))
    print(f"report: {out / 'dq_report.md'}")
    return 0


def _cmd_run(args) -> int:
    """Platform run: SQL inputs -> engine -> sched.Schedule* (+ sched.engine_run log), same path as the web UI."""
    import os

    from .service import run_and_store
    from .settings import get_settings

    if args.demand_method:                     # --demand-method wins over SCHED_DEMAND_METHOD and the table (AC-02)
        os.environ["SCHED_DEMAND_METHOD"] = args.demand_method
        get_settings.cache_clear()
    aw = args.availability_week or get_settings().default_availability_week
    rc = 0
    for sid in [s.strip() for s in args.stores.split(",") if s.strip()]:
        out = run_and_store(sid, to_date(args.week), to_date(aw) if aw else None)
        print(f"store {sid} week {args.week}: run {out['run_id']} {out['status']} "
              + (f"· {out.get('assessment')} · {out.get('counts')}" if out["status"] == "done" else f"· {out.get('error')}"))
        rc |= out["status"] != "done"
    return rc


def _cmd_check(args) -> int:
    cfg = DEFAULT_CONFIG.with_overrides(allow_past_weeks=args.allow_past_weeks or None,
                                        forecast_quantile=args.quantile, demand_method=_demand_method(args))
    week = to_date(args.week)
    swi, issues = prepare_store_week(args.store, week, cfg, _paths(args))

    print(f"== store {args.store} week {week} (quantile {cfg.forecast_quantile}) ==")
    if swi is not None:
        s, cal = swi.store, swi.calendar
        print(f"hours {s.hours_label} | window {cal.window_hours:g}h | 30-min slots/day {len(cal.operating_slots)} | "
              f"tcph_target {s.tcph_target:g} (band {s.band_label})")
        print(f"employees {len(swi.employees)} (manager-group {sum(e.counts_as_mod for e in swi.employees)}, "
              f"FT {sum(e.employment_type == 'FT' for e in swi.employees)}, PT {sum(e.employment_type == 'PT' for e in swi.employees)}) "
              f"| busy rows {len(swi.busy)} | shift codes {len(swi.shift_codes)} | source {swi.employee_source}")
        d = swi.daily.copy()
        d.insert(1, "dow", [WEEKDAYS[x.weekday()] for x in d["date"]])
        cols = ["date", "dow", "day_type", "adtc", "required_staff_hours", "band_min_hours", "band_max_hours",
                "floor_hours", "max_achievable_tcph", "target_feasible", "peak_required"]
        print(d[cols].round(2).to_string(index=False))
        print("peak windows:", ", ".join(f"{w.date:%a} {fmt_hhmm(w.start_min)}-{fmt_hhmm(w.end_min)}" for w in swi.peak_windows) or "none")

        out_dir = REPORTS_DIR / f"check_{args.store}_{week:%Y%m%d}"
        out_dir.mkdir(parents=True, exist_ok=True)
        swi.demand.to_csv(out_dir / "slot_demand.csv", index=False)
        swi.daily.to_csv(out_dir / "daily_demand.csv", index=False)
        issues.to_frame().to_csv(out_dir / "issues.csv", index=False)
        print(f"outputs: {out_dir}")

    print(f"-- issues: {issues!r}")
    for i in issues:
        if i.severity != "INFO" or args.verbose:
            print(f"[{i.severity}] {i.code}: {i.message}")
    blocked = issues.has_critical()
    print("RESULT:", "BLOCKED (CRITICAL issues)" if blocked else "READY for optimizer")
    return 1 if blocked else 0


def print_run_summary(res: RunResult, verbose: bool = False) -> None:
    issues = res.issues
    print(f"\n== store {res.store_id} week {res.week_start} ==")
    if res.blocked:
        print("BLOCKED before optimising:")
        for i in issues:
            if i.severity == "CRITICAL":
                print(f"  [CRITICAL] {i.code}: {i.message}")
        return
    swi, k = res.swi, res.kpi
    s = swi.store
    print(f"hours {s.hours_label} | tcph_target {s.tcph_target:g} (band {s.band_label}) | "
          f"employees {len(swi.employees)} | source {swi.employee_source}")
    print(f"planning status: {k.planning_status} ({k.status_label}) | weekly TCPH {k.weekly_tcph if k.weekly_tcph is None else round(k.weekly_tcph, 2)} "
          f"{'in band' if k.tcph_in_band else 'OUT of band'} | utilization {k.utilization and round(k.utilization, 2)} ({k.utilization_status}) | "
          f"coverage {k.coverage_pct:.1f}% ({k.coverage_status}) | MOD coverage {k.manager_coverage_pct:.1f}% ({k.manager_coverage_status})")
    d = res.daily_kpi[res.daily_kpi["status"] == "OPEN"]
    cols = ["date", "weekday", "adtc", "labor_reg", "labor_train", "labor_nso", "tcph", "tcph_in_band", "band_min_hours", "band_max_hours",
            "required_hours", "scheduled_hours", "staff_gap_hours", "manager_gap_hours", "overstaff_hours"]
    print(d[cols].round(2).to_string(index=False))
    print("\nroster (hours/week):")
    print(res.grid.to_string(index=False))
    counts = {s_: sum(1 for i in issues if i.severity == s_) for s_ in ("CRITICAL", "WARNING", "INFO")}
    print(f"\nissues: {counts}")
    for i in issues:
        if i.severity == "CRITICAL" or (i.severity == "WARNING" and verbose) or (verbose and i.severity == "INFO"):
            print(f"  [{i.severity}] {i.code}: {i.message}")
    if not verbose:
        by_code = {}
        for i in issues:
            if i.severity == "WARNING":
                by_code.setdefault(i.code, []).append(i)
        for code, lst in by_code.items():
            print(f"  [WARNING] {code} x{len(lst)}: {lst[0].message}" + (" ..." if len(lst) > 1 else ""))
    if k.recommendations:
        print("recommendations:")
        for rec in k.recommendations:
            print(f"  - {rec['text']}")
    if res.file2_errors:
        print("File 2 BLOCKED:\n  " + "\n  ".join(res.file2_errors[:20]))
    print("outputs:")
    for name, p in res.files.items():
        print(f"  {name}: {p}")


def _cmd_schedule(args) -> int:
    cfg = DEFAULT_CONFIG.with_overrides(allow_past_weeks=args.allow_past_weeks or None, forecast_quantile=args.quantile,
                                        tcph_priority=args.priority, demand_method=_demand_method(args))
    week = to_date(args.week)
    stores = [s.strip() for s in args.stores.split(",") if s.strip()]
    rc = 0
    for sid in stores:
        res = run_store_week(sid, week, cfg, _paths(args), export_file2=args.export_file2)
        print_run_summary(res, verbose=args.verbose)
        if args.to_db:
            from .db import get_engine
            from .output.db_writer import write_run
            try:
                replaced, counts = write_run(res, cfg, engine=get_engine(args.db_conn))
                action = "replaced the previous roster" if replaced else "written"
                print(f"DB: store {sid} week {week} {action}: " + ", ".join(f"{t} {n}" for t, n in counts.items()))
            except Exception as exc:  # report and continue with the next store
                print(f"DB: write FAILED for store {sid}: {exc}")
                rc = 1
        if res.blocked or (res.kpi and res.kpi.planning_status == "CRITICAL"):
            rc = 1
    return rc


def _weeks(spec: str) -> list:
    """'2026-10-26:2026-11-23' (every Monday in between) or '2026-11-09,2026-11-16'."""
    from datetime import timedelta

    from .timeutil import monday_of
    if ":" in spec:
        a, b = (monday_of(to_date(x.strip())) for x in spec.split(":", 1))
        out = []
        while a <= b:
            out.append(a)
            a += timedelta(days=7)
        return out
    return [monday_of(to_date(x.strip())) for x in spec.split(",") if x.strip()]


def _files(patterns: list[str] | None) -> list:
    import glob
    from pathlib import Path
    out = []
    for p in patterns or []:
        hits = sorted(glob.glob(p))
        out += [Path(h) for h in hits] if hits else [Path(p)]
    return out


def _concat(frames):
    import pandas as pd
    frames = [f for f in frames if f is not None and not f.empty]
    return pd.concat(frames, ignore_index=True) if frames else None


def _cmd_load_actuals(args) -> int:
    """Actual TC / SM File 2 / attendance files -> sched.actual_tc_hourly / sched.actual_roster (replaces the same keys)."""
    import getpass

    from .backtest import actuals as act
    from .db import get_engine
    from .inputs.shift_codes import load_shift_codes
    from .inputs.sql_source import load_sql_shift_codes

    eng = get_engine()
    user = args.user or getpass.getuser()
    codes = load_shift_codes(load_sql_shift_codes(eng)).frame
    rc = 0
    jobs = [(f, "tc") for f in _files(args.tc)] + [(f, "file2") for f in _files(args.file2)] + \
        [(f, "att") for f in _files(args.attendance)]
    if not jobs:
        print("Không có file nào (--tc / --file2 / --attendance)")
        return 1
    for f, kind in jobs:
        try:
            if kind == "tc":
                df, rep = act.read_actual_tc(f)
                n = 0 if args.dry_run else act.save_actual_tc(eng, df, f.name, user)
            elif kind == "file2":
                df, rep = act.read_file2(f, codes)
                n = 0 if args.dry_run else act.save_actual_roster(eng, df, f.name, user)
            else:
                df, rep = act.read_attendance(f, args.store)
                n = 0 if args.dry_run else act.save_actual_roster(eng, df, f.name, user)
            print(("[thử] " if args.dry_run else f"[ghi {n}] ") + rep.line())
            for w in rep.warnings[:20]:
                print(f"   - {w}")
        except Exception as exc:  # report and continue with the next file
            print(f"[LỖI] {f.name}: {exc}")
            rc = 1
    return rc


def _cmd_compare_baseline(args) -> int:
    """Spec 001 T-24 / AC-31: the 30-min engine on the store-weeks of a TCPH-60 baseline -> Excel "TCPH 30 vs 60"."""
    from pathlib import Path

    from .backtest.compare_baseline import compare, read_baseline, run_current, save_snapshot, write_compare
    from .settings import get_settings

    method = _demand_method(args)
    if method != "tcph":
        raise SystemExit("--compare-baseline so sánh với baseline TCPH-60: chạy với --demand-method tcph")
    base = read_baseline(args.compare_baseline)
    wanted_stores = {s.strip() for s in args.stores.split(",") if s.strip()} - {"*"}
    weeks = set(_weeks(args.weeks))
    pairs = sorted({(r.store_id, r.week_start) for r in base["week"].itertuples(index=False)
                    if (not wanted_stores or r.store_id in wanted_stores) and r.week_start in weeks}, key=lambda x: (x[1], x[0]))
    if not pairs:
        print("Không có store-tuần nào của baseline khớp --stores / --weeks")
        return 1
    aw_s = args.availability_week or get_settings().default_availability_week
    snap = run_current(pairs, DEFAULT_CONFIG.with_overrides(demand_method=method), to_date(aw_s) if aw_s else None)
    sheets = compare(base, snap.frames())
    stamp = f"{pairs[0][1]:%Y%m%d}-{pairs[-1][1]:%Y%m%d}"
    for p in save_snapshot(snap, REPORTS_DIR, "tcph30", stamp):
        print(p)
    out = Path(args.out) if args.out else REPORTS_DIR / f"compare_tcph30_vs_tcph60_{stamp}.xlsx"
    print(f"báo cáo: {write_compare(sheets, out)}")
    print(sheets["Tổng hợp"].to_string(index=False))
    return 0


def _cmd_backtest(args) -> int:
    from pathlib import Path

    if args.compare_baseline:
        return _cmd_compare_baseline(args)

    from .backtest import actuals as act
    from .backtest.report import write_report
    from .backtest.runner import SCENARIOS, FileInputs, run_backtest
    from .db import get_engine
    from .inputs.shift_codes import load_shift_codes
    from .inputs.sql_source import load_sql_shift_codes
    from .settings import get_settings

    eng = get_engine()
    files = None
    if args.tc_file or args.file2_file or args.attendance_file:            # dry run on files, DB actuals ignored
        codes = load_shift_codes(load_sql_shift_codes(eng)).frame
        rosters = {}
        if args.file2_file:
            rosters["SM_PLAN"] = _concat([act.read_file2(f, codes)[0] for f in _files(args.file2_file)])
        if args.attendance_file:
            rosters["ATTENDANCE"] = _concat([act.read_attendance(f)[0] for f in _files(args.attendance_file)])
        files = FileInputs(tc=_concat([act.read_actual_tc(f)[0] for f in _files(args.tc_file)]), rosters=rosters)
    aw_s = args.availability_week or get_settings().default_availability_week
    aw = to_date(aw_s) if aw_s else None
    results = []
    bt_cfg = DEFAULT_CONFIG.with_overrides(demand_method=_demand_method(args))
    for week in _weeks(args.weeks):
        for sid in [s.strip() for s in args.stores.split(",") if s.strip()]:
            res = run_backtest(sid, week, bt_cfg, aw, eng, files)
            results.append(res)
            parts = [f"{SCENARIOS[k].split(' · ')[0]}: {sc.week['labor_hours']:g}h · đủ người {sc.week['coverage_pct']}% · "
                     f"TCPH {sc.week['tcph']}" for k, sc in res.cards.items()]
            print(f"{sid} {week:%d/%m}: " + " | ".join(parts) + (f"  [{'; '.join(res.notes)}]" if res.notes else ""))
    if not results:
        print("Không có store-tuần nào")
        return 1
    stores = "-".join(sorted({r.store_id for r in results}))
    out = Path(args.out) if args.out else \
        REPORTS_DIR / f"backtest_{stores}_{results[0].week_start:%Y%m%d}-{results[-1].week_start:%Y%m%d}.xlsx"
    print(f"báo cáo: {write_report(results, out)}")
    return 0


def _cmd_backtest_template(args) -> int:
    """Excel for the actual TC: one row per store x date x hour of the forecast, column 'TC' to fill (forecast shown)."""
    from pathlib import Path

    import pandas as pd
    from sqlalchemy import text

    from .db import get_engine
    weeks = _weeks(args.weeks)
    stores = [s.strip() for s in args.stores.split(",") if s.strip()]
    names = {f"s{i}": s for i, s in enumerate(stores)}
    with get_engine().connect() as conn:
        res = conn.execute(text(
            "SELECT store_id, forecast_date, hour, tc_p50 FROM sched.vw_engine_forecast "
            f"WHERE store_id IN ({', '.join(':' + k for k in names)}) AND week_start BETWEEN :w0 AND :w1 "
            "ORDER BY store_id, forecast_date, hour"),
            {**names, "w0": min(weeks), "w1": max(weeks)})
        df = pd.DataFrame([(r[0], r[1], int(r[2]), round(float(r[3]), 1), None) for r in res],
                          columns=["Mã CH", "Ngày", "Giờ", "TC forecast (tham khảo)", "TC"])
    out = Path(args.out)
    df.to_excel(out, index=False)
    print(f"{len(df)} dòng -> {out} (điền cột TC = số bill thực tế của giờ đó; giữ nguyên Mã CH / Ngày / Giờ)")
    return 0


def _cmd_sync_sap_cost(args) -> int:
    """Chi phí nhân sự (SAP 641170*) + doanh thu (511) theo store x tháng -> sched.sap_labor_cost_monthly [18-Dec-2026].
    Exit 3 khi lỗi Databricks."""
    import getpass

    from databricks.sdk.errors import DatabricksError

    from .db import get_engine
    from .sap_sync import sync_sap_cost

    stores = [s.strip() for s in args.stores.split(",") if s.strip()] if args.stores else None
    try:
        res = sync_sap_cost(get_engine(), args.user or getpass.getuser(), stores=stores, year_from=args.year_from,
                            year_to=args.year_to, dry_run=args.dry_run)
    except (DatabricksError, ValueError, RuntimeError, TimeoutError) as e:
        print(f"Không lấy được dữ liệu SAP từ Databricks: {str(e).split('. Config:')[0]}")
        return 3
    print(("[thử] " if res.dry_run else "") + f"SAP {res.year_from}–{res.year_to}: {res.rows} store-tháng")
    return 0


def _cmd_sync_actuals(args) -> int:
    """TC thực tế theo giờ + doanh thu theo ngày lấy thẳng từ Databricks (không qua CSV) tới D-1 [07-Dec-2026].
    Exit 2 khi ngày cuối (D-1) chưa có dữ liệu cho store nào (Task Scheduler chạy lại lúc 12:00), 3 khi lỗi Databricks."""
    import getpass

    from databricks.sdk.errors import DatabricksError

    from .actuals_sync import sync_actuals
    from .db import get_engine

    stores = [s.strip() for s in args.stores.split(",") if s.strip()] if args.stores else None
    try:
        res = sync_actuals(get_engine(), args.user or getpass.getuser(), stores=stores,
                           date_from=to_date(args.date_from) if args.date_from else None,
                           date_to=to_date(args.date_to) if args.date_to else None,
                           overlap_days=args.overlap, dry_run=args.dry_run)
    except (DatabricksError, ValueError, RuntimeError, TimeoutError) as e:
        print(f"Không lấy được dữ liệu từ Databricks: {str(e).split('. Config:')[0]}")
        print("Kiểm tra token / profile (SCHED_DATABRICKS_PROFILE hoặc DATABRICKS_HOST + DATABRICKS_TOKEN) và quyền đọc "
              "udp_sharing_data.wcm_to_plh_fin.plh_bill_detail_vw")
        return 3
    print(("[thử] " if res.dry_run else "") + f"{res.date_from:%d/%m/%Y}–{res.date_to:%d/%m/%Y} · {res.stores} store · "
          f"TC {res.tc_rows} dòng giờ · doanh thu {res.sales_rows} store-ngày")
    if res.missing_last_day:
        n = len(res.missing_last_day)
        print(f"Chưa có bill ngày {res.date_to:%d/%m} cho {n} store (đóng cửa hoặc dữ liệu về trễ): "
              + ", ".join(res.missing_last_day[:20]) + (" …" if n > 20 else ""))
        if n == res.stores:
            return 2
    return 0


def _cmd_sync_promotions(args) -> int:
    """SAGE -> sched.promotion (xóa nạp lại toàn bộ). Exit 3 khi không đọc được SAGE."""
    from .db import get_engine
    from .promo_sync import sync_promotions

    try:
        res = sync_promotions(get_engine(), to_date(args.since), dry_run=args.dry_run)
    except Exception as e:  # noqa: BLE001 - connection / driver errors differ
        print(f"Không đọc được SAGE: {str(e).splitlines()[0][:200]}")
        return 3
    print(("[thử] " if args.dry_run else "") + f"{res.rows} chương trình x kênh"
          + (f" · {res.first:%d/%m/%Y}–{res.last:%d/%m/%Y}" if res.first else ""))
    return 0


def _cmd_compare3(args) -> int:
    """Back-test 3 cách xếp của 1 store-tuần -> sched.backtest_compare (xem ở tab Backtest, chỉ Administrator)."""
    import getpass
    from pathlib import Path

    from .backtest.compare3 import compare3, save_compare3
    from .db import get_engine

    eng = get_engine()
    try:
        res = compare3(args.store, to_date(args.week), args.palexy, eng)
    except ValueError as exc:
        print(f"Lỗi: {exc}")
        return 2
    if not args.dry_run:
        save_compare3(eng, res, args.user or getpass.getuser(), Path(args.palexy).name)
    ws = res.payload["week_sum"]
    for code, name in (("palexy", "Palexy"), ("target", "Theo target"), ("coverage", "Đủ người")):
        w = ws[code]
        print(f"{name:12s} giờ công {w['wh']:.1f} · CPCH {w['cpch']} · TCPH {w['tcph']} · thiếu {w['gap']:.1f}h · dư {w['over']:.1f}h · phủ {w['cover']}%")
    for n in res.notes:
        print("Lưu ý:", n)
    print("[thử] không ghi DB" if args.dry_run else f"Đã lưu sched.backtest_compare {res.store} {res.week}")
    return 0


def _cmd_sync_cup_per_tc(args) -> int:
    """Cup per TC (ly đồ uống / bill) từ Databricks -> sched.actual_cups_30min, sched.cup_per_tc, sched.cup_uplift [09-Dec-2026].
    Exit 3 khi lỗi Databricks (không ghi gì), 4 khi có sale_type chưa ánh xạ kênh (vẫn ghi, sale_type đó bị bỏ) [PROPOSED]."""
    import getpass

    from databricks.sdk.errors import DatabricksError

    from .cup_sync import format_unmapped, sync_cup_per_tc
    from .db import get_engine

    stores = [s.strip() for s in args.stores.split(",") if s.strip()] if args.stores else None
    try:
        res = sync_cup_per_tc(get_engine(), args.user or getpass.getuser(), stores=stores,
                              date_from=to_date(args.date_from) if args.date_from else None,
                              date_to=to_date(args.date_to) if args.date_to else None,
                              as_of=to_date(args.as_of) if args.as_of else None,
                              overlap_days=args.overlap, uplift=not args.no_uplift, dry_run=args.dry_run)
    except (DatabricksError, ValueError, RuntimeError, TimeoutError) as e:
        print(f"Không lấy được dữ liệu từ Databricks: {str(e).split('. Config:')[0]}")
        print("Kiểm tra token / profile (SCHED_DATABRICKS_PROFILE hoặc DATABRICKS_HOST + DATABRICKS_TOKEN) và quyền đọc "
              "udp_sharing_data.wcm_to_plh_fin.plh_bill_detail_vw")
        return 3
    print(("[thử] " if res.dry_run else "") + f"as-of {res.as_of:%d/%m/%Y} (cửa sổ tới {res.window_end:%d/%m/%Y}) · "
          f"nạp bill {res.date_from:%d/%m/%Y}–{res.date_to:%d/%m/%Y} · {res.stores} store · {res.actual_rows} dòng 30 phút · "
          f"cup_per_tc {res.cup_rows} dòng · uplift {res.uplift_rows} dòng · ngày đặc biệt mới {res.special_added}"
          + (f" · run {res.run_id}" if res.run_id else ""))
    for issue in res.issues:
        print(f"WARNING {issue.code}: {issue.message}")
    if res.unmapped:
        print(f"WARNING sale_type chưa ánh xạ kênh (không tính, thêm vào sched.cup_sale_type_channel): {format_unmapped(res.unmapped)}")
        return 4
    return 0


def _cmd_load_sales(args) -> int:
    """Doanh thu thực tế theo ngày (CSV từ Databricks plh_bill_detail_vw) -> sched.actual_sales_daily."""
    import getpass

    from .backtest.sales import query, read_sales, save_sales

    if args.print_query:
        if not (args.stores and args.date_from and args.date_to):
            print("--print-query cần --stores, --from, --to")
            return 1
        print(query([s.strip() for s in args.stores.split(",") if s.strip()], to_date(args.date_from),
                    to_date(args.date_to)))
        return 0
    files = _files(args.file or [])
    if not files:
        print("Không có file nào (--file)")
        return 1
    from .db import get_engine

    eng = None if args.dry_run else get_engine()
    user = args.user or getpass.getuser()
    for f in files:
        df = read_sales(f)
        n = 0 if args.dry_run else save_sales(eng, df, f.name, user)
        print(("[thử] " if args.dry_run else f"[ghi {n}] ") + f"{f.name}: {len(df)} store-ngày")
        for s, g in df.groupby("store_id"):
            print(f"   {s}: {g['date'].min():%d/%m}–{g['date'].max():%d/%m} · {g['bills'].sum():,} bill · "
                  f"{g['net_sales'].sum() / 1e6:,.1f} triệu (gồm VAT)")
    return 0


def _cmd_load_attendance(args) -> int:
    """Payroll attendance (bảng chấm công HR) -> sched.actual_attendance (+ in/out times -> sched.actual_roster ATTENDANCE)."""
    import getpass

    from .backtest import actuals as act
    from .backtest.attendance import read_attendance_pay, save_attendance
    from .db import get_engine

    files = _files(args.file)
    if not files:
        print("Không có file nào (--file)")
        return 1
    eng = None if args.dry_run else get_engine()
    user = args.user or getpass.getuser()
    rc = 0
    for f in files:
        try:
            att, ros, rep = read_attendance_pay(f)
            n = 0 if args.dry_run else save_attendance(eng, att, f.name, user)
            if not args.dry_run:
                act.save_actual_roster(eng, ros, f.name, user)
            print(("[thử] " if args.dry_run else f"[ghi {n}] ") + rep.line())
            for s, g in att.groupby("store_id"):
                ft, pt = g[~g["is_pt"]], g[g["is_pt"]]
                print(f"   {s}: FT/QL {ft['employee_id'].nunique()} người · {ft['paid_days'].sum():g} công hưởng lương | "
                      f"PT {pt['employee_id'].nunique()} người · {pt['paid_hours'].sum():g} giờ hưởng lương | "
                      f"ăn ca {g['meal_days'].sum():g} ngày")
            for w in rep.warnings[:20]:
                print(f"   - {w}")
        except Exception as exc:  # report and continue with the next file
            print(f"[LỖI] {f.name}: {exc}")
            rc = 1
    if rc == 0 and not args.dry_run:
        print("chạy `labor-rates --sap-file …` để tính lại đơn giá COL theo chấm công")
    return rc


def _cmd_sync_attendance(args) -> int:
    """HR attendance workbooks from the synced SharePoint folder -> local cache (+ sched.actual_attendance with --load)."""
    import getpass
    from datetime import date as _date
    from pathlib import Path

    from .backtest import actuals as act
    from .backtest.attendance import is_adjustment, read_attendance_pay, save_attendance
    from .backtest.attendance_sync import find_source, save_manifest, sync_files
    from .settings import get_settings

    if args.year is None and not args.source and _date.today().month == 1:
        # the payroll file of December (26/11 - 25/12) sits in last year's folder: read it first (folder missing -> skipped)
        import copy
        prev = copy.copy(args)
        prev.year = _date.today().year - 1
        print(f"== năm {prev.year} (file kỳ lương tháng 12) ==")
        _cmd_sync_attendance(prev)
    year = args.year or _date.today().year
    src = Path(args.source) if args.source else (get_settings().attendance_dir or find_source(year))
    if not src or not Path(src).is_dir():
        print("Không thấy thư mục chấm công trên máy. Mở link SharePoint 'HR_Bang cham cong' > bấm 'Thêm lối tắt vào Tệp của tôi' "
              "(hoặc 'Đồng bộ'), đợi OneDrive đồng bộ xong rồi chạy lại; hoặc chỉ đường dẫn bằng --source / SCHED_ATTENDANCE_DIR.")
        return 1
    src = Path(src)
    cache = Path(args.cache) if args.cache else REPORTS_DIR / "attendance"
    print(f"nguồn: {src}\nbản sao: {cache}")
    items = sync_files(src, cache, args.pattern, args.force)
    stores = {s.strip() for s in (args.stores or "").split(",") if s.strip()}
    eng = None
    user = args.user or getpass.getuser()
    for it in items:
        if it.status in ("mới", "đã đổi") and args.load:
            try:
                att, ros, rep = read_attendance_pay(it.cached)
                if stores:
                    att, ros = att[att["store_id"].isin(stores)], ros[ros["store_id"].isin(stores)]
                it.rows, it.stores = len(att), sorted(att["store_id"].unique())
                if not args.dry_run and len(att):
                    if eng is None:
                        from .db import get_engine
                        eng = get_engine()
                    save_attendance(eng, att, it.source.name, user)
                    if not is_adjustment(it.source.name):       # roster rows are replaced per day: only monthly files
                        act.save_actual_roster(eng, ros, it.source.name, user)
                if rep.warnings:
                    it.message = f"{len(rep.warnings)} cảnh báo, vd: {rep.warnings[0]}"
            except Exception as exc:  # not an attendance workbook / unreadable: report, retry next time
                it.status, it.message = "lỗi", f"{type(exc).__name__}: {exc}"
        tag = {"mới": "[mới]", "đã đổi": "[đổi]", "không đổi": "[ = ]", "lỗi": "[LỖI]"}[it.status]
        extra = f" · {it.rows} dòng · store {', '.join(it.stores)}" if it.rows else ""
        print(f"{tag} {it.source.relative_to(src)}{extra}{(' · ' + it.message) if it.message else ''}")
    if not args.dry_run:
        save_manifest(cache, src, items)
    changed = sum(it.status in ("mới", "đã đổi") for it in items)
    print(f"{len(items)} file · {changed} mới/đổi" + ("" if args.load else " (thêm --load để nạp vào DB)")
          + ("; chạy `labor-rates --sap-file …` để tính lại đơn giá COL" if args.load and changed and not args.dry_run else ""))
    return 1 if any(it.status == "lỗi" for it in items) else 0


def _cmd_labor_rates(args) -> int:
    """SAP monthly labor cost (export of ACDOCA GL 641170*) -> sched.labor_cost_rate: FT cost per day, PT rate, avg ticket."""
    import getpass
    from pathlib import Path

    import pandas as pd
    from sqlalchemy import text

    from .backtest.actuals import _bump, _now_vn
    from .backtest.attendance import attendance_totals
    from .db import get_engine
    from .inputs.loaders import load_employees
    from .issues import IssueLog
    from .labor_cost import compute_rates, read_sap_monthly

    sap = read_sap_monthly(Path(args.sap_file))
    if args.months:
        m0, _, m1 = args.months.partition(":")
        sap = sap[sap["month"].between(int(m0), int(m1 or m0))]
    stores = [s.strip() for s in (args.stores or "").split(",") if s.strip()] or sorted(sap["store_id"].unique())
    sap = sap[sap["store_id"].isin(stores)]
    if sap.empty:
        print("Không có dòng SAP nào cho các store / tháng đã chọn")
        return 1
    eng = get_engine()
    year = to_date(args.effective_from).year
    headcount: dict[str, tuple[int, int]] = {}
    tickets: dict[str, float | None] = {}
    with eng.connect() as conn:
        for s in stores:
            res = conn.execute(text("SELECT employee_id, store_id, name, position, employment_type, labor_group, status "
                                    "FROM sched.vw_engine_employee WHERE store_id = :s"), {"s": s})
            emps = load_employees(pd.DataFrame(res.fetchall(), columns=list(res.keys())), IssueLog(), store_id=s)
            headcount[s] = (sum(e.is_fixed for e in emps), sum(not e.is_fixed for e in emps))
            # average ticket = SAP revenue / bills (sched.actual_tc_hourly) over the months that have both
            bills = {int(r[0]): float(r[1]) for r in conn.execute(text(
                "SELECT MONTH(BusinessDate), SUM(Tc) FROM sched.vw_actual_tc_hourly WHERE StoreCode = :s AND YEAR(BusinessDate) = :y "
                "GROUP BY MONTH(BusinessDate)"), {"s": s, "y": year})}
            rows = sap[(sap["store_id"] == s) & sap["month"].isin(bills) & (sap["total_cost"] > 0)]
            n = sum(bills[m] for m in rows["month"])
            tickets[s] = float(rows["revenue"].sum() / n) if n else None
    over = {}
    for part in (args.pt_rate or "").split(","):
        if "=" in part:
            k, v = part.split("=", 1)
            over[k.strip()] = float(v)
    att = {} if args.no_attendance else attendance_totals(eng, stores, args.period)
    g = compute_rates(sap, headcount, args.pt_hours_per_week, over, args.ft_scope, att)
    months = f"T{sap['month'].min()}-T{sap['month'].max()}/{year}"
    print(f"Chi phí FT/QL bình quân chuỗi: {g.attrs['chain_ft_daily']:,.0f} đ/người/ngày "
          f"({'đang dùng' if args.ft_scope == 'chain' else 'tham khảo'})")
    print(f"Đơn giá giờ PT bình quân chuỗi: {g.attrs['chain_pt_rate']:,.0f} đ/giờ (giả định {args.pt_hours_per_week:g} giờ/PT/tuần)")
    rows = []
    def _n(v):
        return None if v != v else v                    # NaN -> None
    for r in g.itertuples(index=False):
        t = tickets.get(r.store_id)
        a = att.get(r.store_id)
        if a and r.hourly == r.hourly:
            basis = (f"COL đầy đủ SAP ACDOCA 641170* {months} ({r.months} tháng) ÷ {r.paid_hours:g} giờ công hưởng lương FT + PT "
                     f"(chấm công kỳ {a['period']}, {a['start']:%d/%m}–{a['end']:%d/%m}) = đơn giá giờ chung")
        elif a:
            basis = (f"COL đầy đủ SAP ACDOCA 641170* {months} ({r.months} tháng) chia theo chấm công kỳ {a['period']} "
                     f"({a['start']:%d/%m}–{a['end']:%d/%m}): FT/QL {r.ft_days:g} công, PT {r.pt_hours:g} giờ, ăn ca {r.meal_days:g} ngày"
                     + ("" if r.meal_daily == r.meal_daily else " (file SAP không có cột Ăn ca: ăn ca nằm trong đơn giá FT)"))
        else:
            basis = (f"SAP ACDOCA 641170* {months} ({r.months} tháng); FT/QL {'bình quân chuỗi' if args.ft_scope == 'chain' else 'theo store'}"
                     f" ({r.ft_n} người ở store, 26 ngày/tháng); PT {r.pt_n} người, "
                     f"đơn giá {r.pt_rate_source}" + (f" ({args.pt_hours_per_week:g}h/PT/tuần)" if r.pt_rate_source != "nhập tay" else ""))
        basis += "; bill/doanh thu: sched.actual_tc_hourly" if t else "; chưa có giá trị bill"
        md = _n(r.meal_daily)
        rows.append({"s": r.store_id, "e": to_date(args.effective_from), "fd": round(r.ft_daily), "pr": round(r.pt_rate),
                     "t": None if t is None else round(t), "fm": round(r.ft_monthly), "pm": round(r.pt_monthly), "fn": int(r.ft_n),
                     "pn": int(r.pt_n), "b": basis[:500], "md": None if md is None else round(md),
                     "mm": None if _n(r.meal_monthly) is None else round(r.meal_monthly), "fdays": _n(r.ft_days),
                     "ph": _n(r.pt_hours), "mdays": _n(r.meal_days),
                     "hc": None if _n(r.hourly) is None else round(r.hourly), "tph": _n(r.paid_hours)})
        if a and r.hourly == r.hourly:
            print(f"{r.store_id} [{r.source}]: đơn giá giờ chung {r.hourly:,.0f} đ/giờ "
                  f"({(r.total_cost / r.months) / 1e6:,.1f} tr/tháng ÷ {r.paid_hours:g} giờ công FT + PT) · "
                  f"giá trị bill {'-' if t is None else f'{t:,.0f} đ'}")
        elif a:
            print(f"{r.store_id} [{r.source}]: FT/QL {r.ft_daily:,.0f} đ/công ({r.ft_monthly / 1e6:,.1f} tr/tháng ÷ {r.ft_days:g} công) · "
                  f"PT {r.pt_rate:,.0f} đ/giờ ({r.pt_monthly / 1e6:,.1f} tr ÷ {r.pt_hours:g} giờ) · "
                  f"ăn ca {'-' if md is None else f'{md:,.0f} đ/ngày'} · giá trị bill {'-' if t is None else f'{t:,.0f} đ'}")
        else:
            print(f"{r.store_id} [chưa có chấm công]: FT/QL {r.ft_daily:,.0f} đ/người/ngày (riêng store {r.ft_daily_store:,.0f}: "
                  f"{r.ft_n} người, {r.ft_monthly / 1e6:,.1f} tr/tháng) · "
                  f"PT {r.pt_rate:,.0f} đ/giờ ({r.pt_n} người, {r.pt_monthly / 1e6:,.1f} tr/tháng) · "
                  f"giá trị bill {'-' if t is None else f'{t:,.0f} đ'}")
    if args.dry_run:
        print("[thử] không ghi DB")
        return 0
    user = args.user or getpass.getuser()
    with eng.begin() as conn:
        for x in rows:
            conn.execute(text("DELETE FROM sched.labor_cost_rate WHERE StoreCode = :s AND EffectiveFrom = :e"), x)
            conn.execute(text("INSERT INTO sched.labor_cost_rate (StoreCode, EffectiveFrom, FtDailyCost, PtHourlyRate, AvgTicket, "
                              "FtMonthlyCost, PtMonthlyCost, FtHeadcount, PtHeadcount, Basis, LoadedAt, LoadedBy, MealDailyCost, "
                              "MealMonthlyCost, FtPaidDays, PtPaidHours, MealDays, HourlyCost, PaidHours) "
                              "VALUES (:s, :e, :fd, :pr, :t, :fm, :pm, :fn, :pn, :b, :at, :u, :md, :mm, :fdays, :ph, :mdays, :hc, :tph)"),
                         {**x, "at": _now_vn(), "u": user})
        _bump(conn, user, f"labor_cost_rate {len(rows)} stores")
    print(f"đã ghi {len(rows)} store vào sched.labor_cost_rate (áp dụng từ {args.effective_from}); chạy lại lịch để có chi phí ước tính")
    return 0


def _cmd_weather(args) -> int:
    """Open-Meteo daily weather for the cities of the stores -> sched.weather_daily (Roster tuần page, display only)."""
    import getpass
    from datetime import date, timedelta

    from sqlalchemy import bindparam, text

    from .backtest.actuals import _bump, _now_vn
    from .db import get_engine
    from .etl.weather import city_coords, fetch_city, write_weather

    today = date.today()
    d0 = to_date(args.date_from) if args.date_from else today - timedelta(days=today.weekday() + 42)
    d1 = to_date(args.date_to) if args.date_to else today + timedelta(days=15)
    stores = [s.strip() for s in (args.stores or "").split(",") if s.strip()]
    eng = get_engine()
    with eng.connect() as conn:
        if stores:
            res = conn.execute(text("SELECT StoreCode, City FROM dbo.dim_store_detail WHERE StoreCode IN :s").bindparams(
                bindparam("s", expanding=True)), {"s": stores})
        else:  # stores that can be / have been scheduled
            res = conn.execute(text("SELECT d.StoreCode, d.City FROM dbo.dim_store_detail d JOIN sched.vw_store_list l "
                                    "ON l.StoreCode = d.StoreCode WHERE l.ReadyToSchedule = 1 OR l.ScheduledWeeks > 0"))
        cities = sorted({(r[1] or "").strip() for r in res if (r[1] or "").strip()})
    unknown = [c for c in cities if city_coords(c) is None]
    for c in unknown:
        print(f"! chưa có tọa độ cho tỉnh/thành {c!r} (thêm vào CITY_COORDS trong etl/weather.py)")
    rows = []
    for c in (c for c in cities if c not in unknown):
        try:
            got = fetch_city(c, d0, d1, today)
        except RuntimeError as e:  # no network: nothing written, exit 3 (Task Scheduler log, next Monday re-reads 6 weeks)
            print(f"{c}: {e}")
            return 3
        rows += got
        print(f"{c}: {len(got)} ngày ({d0} → {min(d1, today + timedelta(days=15))})")
    if args.dry_run:
        print(f"[thử] {len(rows)} dòng, không ghi DB")
        return 0
    user = args.user or getpass.getuser()
    with eng.begin() as conn:
        n = write_weather(conn, rows, user, _now_vn())
        _bump(conn, user, f"weather_daily {n} rows")
    print(f"đã ghi {n} dòng vào sched.weather_daily ({len(cities) - len(unknown)} tỉnh/thành)")
    return 0 if not unknown else 2


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(prog="auto_scheduling")
    sub = p.add_subparsers(dest="cmd", required=True)

    li = sub.add_parser("load-inputs", help="load Availability Files + OPS targets into dbo input tables (SQL Server)")
    li.add_argument("--stores", default="", help="stores whose data/Availability File {store}.xlsx is loaded, e.g. 2189,2030")
    li.add_argument("--week", default=None, help="Monday of the availability week, e.g. 2026-11-16")
    li.add_argument("--employees-only", action="store_true", help="only upsert dim_employee")
    li.add_argument("--tcph", default="", help="OPS targets, e.g. 2189=5.75,2184=6.08,2030=5.64")
    li.add_argument("--delete-config", default="", help="store codes whose ops_store_config row is removed (test rows)")
    li.set_defaults(func=_cmd_load_inputs)

    ru = sub.add_parser("run", help="platform run: SQL inputs -> engine -> sched tables (logged in sched.engine_run)")
    ru.add_argument("--stores", required=True)
    ru.add_argument("--week", required=True, help="week_start, Monday YYYY-MM-DD")
    ru.add_argument("--availability-week", default=None, help="busy-data week reused for back-test (default SCHED_DEFAULT_AVAILABILITY_WEEK)")
    ru.add_argument("--demand-method", default=None, help="cpch / tcph (mặc định: SCHED_DEMAND_METHOD, rồi sched.demand_method_setting)")
    ru.set_defaults(func=_cmd_run)

    dmp = sub.add_parser("demand-method", help="xem / đổi cách tính nhu cầu toàn chuỗi (sched.demand_method_setting)")
    dmp.add_argument("--set", default=None, help="cpch / tcph: ghi 1 dòng mới (áp dụng cho lần Tạo lịch tiếp theo)")
    dmp.add_argument("--user", default=None, help="ChangedBy (email)")
    dmp.add_argument("--note", default=None, help="ghi chú")
    dmp.set_defaults(func=_cmd_demand_method)

    def common(sp):
        sp.add_argument("--week", required=True, help="week_start, Monday YYYY-MM-DD")
        sp.add_argument("--allow-past-weeks", action="store_true", help="dev / back-test only")
        sp.add_argument("--quantile", default=None, help="tc_p50 (default) / tc_p75 / ...")
        sp.add_argument("--availability-week", default=None,
                        help="Monday of the busy-data week reused for the schedule week (back-test); default SCHED_DEFAULT_AVAILABILITY_WEEK")
        sp.add_argument("-v", "--verbose", action="store_true", help="also print WARNING/INFO issues")
        sp.add_argument("--demand-method", default=None, help="cpch / tcph (mặc định: SCHED_DEMAND_METHOD, rồi sched.demand_method_setting)")

    c = sub.add_parser("check", help="load + validate inputs and build demand for one store-week")
    c.add_argument("--store", required=True)
    common(c)
    c.set_defaults(func=_cmd_check)

    s = sub.add_parser("schedule", help="full flow: pre-flight + greedy + validation + outputs for store-weeks")
    s.add_argument("--stores", required=True, help="comma-separated store ids, e.g. 2189,2184,2030")
    s.add_argument("--priority", choices=["band_first", "coverage_first"], default=None)
    s.add_argument("--export-file2", action="store_true", help="also write File 2 (Upload Phan Cong); back-test weeks get a warning")
    s.add_argument("--to-db", action="store_true",
                   help="write the suggested roster to SQL Server tables Schedule* (replaces the store-week if it exists)")
    s.add_argument("--db-conn", default=None, help="ADO.NET or ODBC connection string (default: SCHED_SQL_CONN in .env)")
    common(s)
    s.set_defaults(func=_cmd_schedule)

    la = sub.add_parser("load-actuals", help="back-test: actual TC / SM File 2 / attendance -> sched.actual_*")
    la.add_argument("--tc", nargs="*", help="file(s) TC thực tế theo giờ (xlsx/csv; glob ok)")
    la.add_argument("--file2", nargs="*", help="File 2 Upload Phân Công SM đã upload (glob ok)")
    la.add_argument("--attendance", nargs="*", help="file chấm công (Mã NV, Ngày, Giờ vào, Giờ ra)")
    la.add_argument("--store", default=None, help="Mã CH cho file chấm công không có cột Mã CH")
    la.add_argument("--user", default=None, help="LoadedBy (email)")
    la.add_argument("--dry-run", action="store_true", help="chỉ đọc và báo cáo, không ghi DB")
    la.set_defaults(func=_cmd_load_actuals)

    bt = sub.add_parser("backtest", help="so sánh lịch SM (A), chấm công (A2), engine (B), engine + TC thực tế (C) -> Excel")
    bt.add_argument("--stores", required=True)
    bt.add_argument("--weeks", required=True, help="2026-10-26:2026-11-23 or 2026-11-09,2026-11-16")
    bt.add_argument("--availability-week", default=None, help="tuần lịch bận dùng lại khi chưa có lịch bận đúng tuần")
    bt.add_argument("--out", default=None, help="đường dẫn file Excel")
    bt.add_argument("--tc-file", nargs="*", help="đọc TC thực tế từ file thay vì DB (chạy thử)")
    bt.add_argument("--file2-file", nargs="*", help="đọc File 2 SM từ file thay vì DB (chạy thử)")
    bt.add_argument("--attendance-file", nargs="*", help="đọc chấm công từ file thay vì DB (chạy thử)")
    bt.add_argument("--demand-method", default=None, help="cpch / tcph (mặc định: SCHED_DEMAND_METHOD, rồi sched.demand_method_setting)")
    bt.add_argument("--compare-baseline", default=None,
                    help="file reports/baseline_tcph60_week_<kỳ>.parquet: so sánh engine 30 phút với baseline TCPH-60 (spec 001 T-24)")
    bt.set_defaults(func=_cmd_backtest)

    lr = sub.add_parser("labor-rates", help="đơn giá chi phí nhân sự (SAP 641170* theo tháng) -> sched.labor_cost_rate")
    lr.add_argument("--sap-file", required=True, help="Excel chi phí theo tháng (Mã CH, Tháng, Doanh thu, Thời vụ, Ăn ca, Tổng CP nhân viên)")
    lr.add_argument("--stores", default=None, help="mặc định: mọi store trong file")
    lr.add_argument("--months", default=None, help="tháng dùng tính bình quân, vd 1:10 (mặc định: mọi tháng trong file)")
    lr.add_argument("--effective-from", default="2026-01-01", help="ngày áp dụng (engine lấy đơn giá mới nhất <= tuần xếp lịch)")
    lr.add_argument("--pt-hours-per-week", type=float, default=20.0, help="giả định giờ/PT/tuần khi chưa có giờ PT thực tế")
    lr.add_argument("--ft-scope", choices=("chain", "store"), default="chain",
                    help="chi phí FT/QL bình quân chuỗi (mặc định) hay riêng từng store")
    lr.add_argument("--pt-rate", default=None, help="đơn giá giờ PT nhập tay, vd 2184=32000,2030=30000")
    lr.add_argument("--period", default=None,
                    help="kỳ chấm công dùng chia COL, vd 2026-11 = 26/10–25/11 (mặc định: kỳ mới nhất của từng store)")
    lr.add_argument("--no-attendance", action="store_true", help="bỏ qua chấm công (cách ước tính cũ: số người x 26 ngày, 20h/PT/tuần)")
    lr.add_argument("--user", default=None, help="LoadedBy (email)")
    lr.add_argument("--dry-run", action="store_true", help="chỉ tính và in, không ghi DB")
    lr.set_defaults(func=_cmd_labor_rates)

    sa = sub.add_parser("sync-attendance", help="lấy file chấm công HR từ thư mục SharePoint đã đồng bộ OneDrive (+ nạp DB)")
    sa.add_argument("--source", default=None,
                    help="thư mục đã đồng bộ (mặc định: SCHED_ATTENDANCE_DIR, hoặc tự tìm 'HR_Bang cham cong' trong OneDrive)")
    sa.add_argument("--year", type=int, default=None, help="thư mục năm, vd 2026 (mặc định: năm nay)")
    sa.add_argument("--pattern", default="*.xls*", help="lọc tên file, vd \"*2184*.xlsx\"")
    sa.add_argument("--cache", default=None, help="nơi lưu bản sao (mặc định auto_scheduling/reports/attendance, không commit)")
    sa.add_argument("--load", action="store_true", help="nạp file mới / đã đổi vào sched.actual_attendance")
    sa.add_argument("--stores", default=None, help="chỉ nạp các store này, vd 2184,2189,2030")
    sa.add_argument("--force", action="store_true", help="lấy lại mọi file kể cả không đổi")
    sa.add_argument("--user", default=None, help="LoadedBy (email)")
    sa.add_argument("--dry-run", action="store_true", help="đọc thử, không ghi DB / manifest")
    sa.set_defaults(func=_cmd_sync_attendance)

    la = sub.add_parser("load-attendance", help="bảng chấm công HR (theo NV-ngày) -> sched.actual_attendance (chia COL, COL thực tế)")
    la.add_argument("--file", nargs="+", required=True, help="file chấm công .xlsx (glob được)")
    la.add_argument("--user", default=None, help="LoadedBy (email)")
    la.add_argument("--dry-run", action="store_true", help="chỉ đọc và in, không ghi DB")
    la.set_defaults(func=_cmd_load_attendance)

    ls = sub.add_parser("load-sales", help="(dự phòng) doanh thu thực tế từ CSV; bình thường dùng sync-actuals -> sched.actual_sales_daily")
    ls.add_argument("--file", nargs="+", default=None, help="CSV store_id,calday,bills,net_sales,net_sales_excl_vat (glob được)")
    ls.add_argument("--print-query", action="store_true", help="in câu SQL Databricks để xuất CSV (cần --stores --from --to)")
    ls.add_argument("--stores", default=None, help="vd 2189,2184,2030 (cho --print-query)")
    ls.add_argument("--from", dest="date_from", default=None, help="YYYY-MM-DD (cho --print-query)")
    ls.add_argument("--to", dest="date_to", default=None, help="YYYY-MM-DD (cho --print-query)")
    ls.add_argument("--user", default=None, help="LoadedBy (email)")
    ls.add_argument("--dry-run", action="store_true", help="chỉ đọc và in, không ghi DB")
    ls.set_defaults(func=_cmd_load_sales)

    sy = sub.add_parser("sync-actuals", help="TC thực tế theo giờ + doanh thu theo ngày lấy thẳng từ Databricks tới D-1 "
                                             "-> sched.actual_tc_hourly / sched.actual_sales_daily (chạy hằng ngày)")
    sy.add_argument("--stores", default=None, help="mặc định: tất cả store đang hoạt động")
    sy.add_argument("--from", dest="date_from", default=None, help="mặc định: ngày đã nạp gần nhất − --overlap")
    sy.add_argument("--to", dest="date_to", default=None, help="mặc định: hôm qua (D-1, giờ VN); không bao giờ lấy hôm nay")
    sy.add_argument("--overlap", type=int, default=3, help="lấy lại N ngày trước ngày đã nạp (bill về trễ), mặc định 3")
    sy.add_argument("--user", default=None, help="LoadedBy (email)")
    sy.add_argument("--dry-run", action="store_true", help="chỉ query Databricks và in, không ghi DB")
    sy.set_defaults(func=_cmd_sync_actuals)

    ss = sub.add_parser("sync-sap-cost", help="chi phí nhân sự SAP (641170*) + doanh thu (511) theo store x tháng từ Databricks "
                                               "-> sched.sap_labor_cost_monthly (COL % tháng đã qua của trang Báo cáo)")
    ss.add_argument("--stores", default=None, help="mặc định: tất cả store có số SAP")
    ss.add_argument("--year-from", dest="year_from", type=int, default=None, help="mặc định: năm của tháng trước")
    ss.add_argument("--year-to", dest="year_to", type=int, default=None, help="mặc định: năm hiện tại")
    ss.add_argument("--user", default=None, help="LoadedBy (email)")
    ss.add_argument("--dry-run", action="store_true", help="chỉ query Databricks và in, không ghi DB")
    ss.set_defaults(func=_cmd_sync_sap_cost)

    c3 = sub.add_parser("compare3", help="so sánh 3 cách xếp (Palexy / target / đủ người) trên ly thực tế -> sched.backtest_compare")
    c3.add_argument("--store", required=True)
    c3.add_argument("--week", required=True, help="week_start, Monday YYYY-MM-DD")
    c3.add_argument("--palexy", required=True, help="file Excel lịch Palexy của tuần đó")
    c3.add_argument("--user", default=None, help="CreatedBy")
    c3.add_argument("--dry-run", action="store_true", help="chấm và in, không ghi DB")
    c3.set_defaults(func=_cmd_compare3)

    sc = sub.add_parser("sync-cup-per-tc", help="cup per TC (ly đồ uống / bill) theo store x kênh x thứ x giờ + uplift ngày đặc biệt "
                                                "từ Databricks -> sched.cup_per_tc / sched.cup_uplift (chạy thứ 2 hằng tuần)")
    sc.add_argument("--stores", default=None, help="mặc định: tất cả store đang hoạt động")
    sc.add_argument("--from", dest="date_from", default=None,
                    help="ngày đầu nạp bill (mặc định: ngày đã nạp − --overlap, hoặc đầu cửa sổ 8 tuần nếu store chưa đủ dữ liệu)")
    sc.add_argument("--to", dest="date_to", default=None, help="ngày cuối nạp bill (mặc định: --as-of − 1; không bao giờ lấy hôm nay)")
    sc.add_argument("--as-of", dest="as_of", default=None,
                    help="tính như ngày này (mặc định hôm nay, giờ VN): cửa sổ 8 ngày cùng thứ <= as-of − 1, snapshot WindowEnd = as-of − 1")
    sc.add_argument("--overlap", type=int, default=3, help="lấy lại N ngày trước ngày đã nạp (bill về trễ), mặc định 3")
    sc.add_argument("--no-uplift", action="store_true", help="không tính lại uplift ngày đặc biệt (query toàn chuỗi)")
    sc.add_argument("--user", default=None, help="ComputedBy / LoadedBy (email)")
    sc.add_argument("--dry-run", action="store_true", help="chỉ query Databricks và in, không ghi DB")
    sc.set_defaults(func=_cmd_sync_cup_per_tc)

    sp = sub.add_parser("sync-promotions", help="chương trình khuyến mãi từ SAGE (dbo.zlo_raw_promotion) -> sched.promotion (cần SCHED_SAGE_CONN)")
    sp.add_argument("--since", default="2026-01-01", help="lấy chương trình kết thúc từ ngày này, mặc định 2026-01-01")
    sp.add_argument("--dry-run", action="store_true", help="chỉ đọc SAGE và in, không ghi DB")
    sp.set_defaults(func=_cmd_sync_promotions)

    we = sub.add_parser("weather", help="thời tiết theo ngày (Open-Meteo) cho tỉnh/thành của các store -> sched.weather_daily")
    we.add_argument("--stores", default=None, help="mặc định: store đã/đang xếp lịch được")
    we.add_argument("--from", dest="date_from", default=None, help="mặc định: thứ Hai 6 tuần trước")
    we.add_argument("--to", dest="date_to", default=None, help="mặc định: hôm nay + 15 ngày (giới hạn của API dự báo)")
    we.add_argument("--user", default=None, help="LoadedBy (email)")
    we.add_argument("--dry-run", action="store_true", help="chỉ gọi API và in, không ghi DB")
    we.set_defaults(func=_cmd_weather)

    tt = sub.add_parser("backtest-template", help="Excel mẫu để điền TC thực tế theo giờ (kèm forecast tham khảo)")
    tt.add_argument("--stores", required=True)
    tt.add_argument("--weeks", required=True)
    tt.add_argument("--out", required=True)
    tt.set_defaults(func=_cmd_backtest_template)

    args = p.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
