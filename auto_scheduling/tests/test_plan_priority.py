"""Plan priority (both on CPCH): target = band first, coverage = coverage first; stored on ScheduleWeeks.PlanPriority (migration 0030)."""
from auto_scheduling.config import DEFAULT_CONFIG
from auto_scheduling.edit import stored_config
from auto_scheduling.output.db_writer import PRIORITY_CODE, WEEK_COLS
from auto_scheduling.service import PRIORITY_FROM_CODE, VARIANTS


def test_codes_are_inverse_and_cover_the_variants():
    assert {PRIORITY_FROM_CODE[c]: c for c in PRIORITY_FROM_CODE} == PRIORITY_CODE
    assert [(c, p) for c, p, _ in VARIANTS] == [("target", "band_first"), ("coverage", "coverage_first")]
    assert WEEK_COLS[-1] == "PlanPriority"


def test_stored_priority_is_kept_by_edit_and_update():
    base = DEFAULT_CONFIG.with_overrides(demand_method="cpch")
    assert stored_config(base, {"DemandMethod": "cpch", "PlanPriority": "target"}).cpch_priority == "band_first"
    assert stored_config(base, {"DemandMethod": "cpch", "PlanPriority": "coverage"}).cpch_priority == "coverage_first"
    # schedules made before the choice existed keep the engine default (coverage first)
    assert stored_config(base, {"DemandMethod": "cpch"}).cpch_priority == DEFAULT_CONFIG.cpch_priority == "coverage_first"


def _payload(sched_a, sched_b, need=2):
    from datetime import date
    wk = {"StoreCode": "9", "WeekStart": date(2026, 12, 14), "LaborHours": 10.0, "WeeklyCpch": 8.4, "CpchTarget": 8.0, "CpchInTarget": True,
          "StaffCoveragePct": 90.0, "ManagerCoveragePct": 100.0, "ErrorCount": 0, "WarningCount": 1, "Assessment": "Tốt"}
    slots = [{"WorkDate": date(2026, 12, 14), "SlotStartMin": 420, "NeededStaff": need, "ScheduledStaff": s, "ForecastCups": 10.0, "LaborHours": 1.0}
             for s in (sched_a, sched_b)]
    return {"ScheduleWeeks": [wk], "ScheduleSlotCoverage": slots,
            "ScheduleDailySummary": [{"WorkDate": date(2026, 12, 14), "RegularHours": 2.0}]}


def test_summary_gap_from_rows():
    from auto_scheduling.output.versions import summarize
    s = summarize(_payload(1, 4), "target")
    assert s["underHours"] == 0.5 and s["overHours"] == 1.0   # 1 slot short by 1, 1 slot over by 2, 0.5 h per slot
    assert s["cpchBandMin"] == 7.6 and s["cpchBandMax"] == 8.4
    assert s["days"][0]["scheduledHours"] == 2.5 and s["days"][0]["cpch"] == 10.0
    assert s["label"] == "Xếp theo target"
