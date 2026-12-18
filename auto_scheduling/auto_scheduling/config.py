"""Global constants (SPEC Section 3).

All constants live here. Store-level values (tcph_target, open/close staff, ...)
come from `ops_input` / `dim_store` and are resolved into `StoreParams`
(see `auto_scheduling.models`). `Config.with_overrides` gives a per-run copy.
"""
from __future__ import annotations

from dataclasses import dataclass, fields, replace
from pathlib import Path

PACKAGE_DIR = Path(__file__).resolve().parent
SERVICE_DIR = PACKAGE_DIR.parent
DATA_DIR = SERVICE_DIR / "data"
REPORTS_DIR = SERVICE_DIR / "reports"

VALID_LABOR_GROUPS = ("Regular", "Training", "NSO")
VALID_QUANTILES = ("tc_p50", "tc_p25", "tc_p75", "tc_p80", "tc_p90")
VALID_DEMAND_METHODS = ("cpch", "tcph")

# One internal slot grid for every demand method [DECISION 09-Dec-2026, spec 001]: slot key = start minute from 00:00
# (420 = 07:00, 450 = 07:30). Every per-slot sum that means hours is multiplied by SLOT_H (people-hours).
SLOT_MINUTES = 30
SLOT_H = SLOT_MINUTES / 60


@dataclass(frozen=True)
class Config:
    # --- time model ---
    slot_minutes: int = SLOT_MINUTES            # [DECISION 09-Dec-2026] 30-min grid (was 60, 11-Nov-2026); informational
    timezone: str = "Asia/Ho_Chi_Minh"
    setup_minutes: int = 30                     # [DECISION 05-Nov-2026] fixed for every store, not in dim_store
    clean_minutes: int = 30                     # 24h stores: 0 (SPEC 4.5)

    # --- shift rules ---
    ft_shift_hours: int = 8                     # 8 working hours, no break [DECISION 05-Nov-2026]
    ft_max_weekly_hours: int = 48
    ft_work_days_per_week: int = 6
    pt_min_hours: int = 4
    pt_max_hours: int = 8
    pt_regular_weekly_cap: float | None = None  # [DECISION 05-Nov-2026] HR/Legal to recheck
    special_pt_hours: int = 4
    special_pt_days_target: int = 5
    special_pt_weekly_max: int = 20
    min_rest_between_shifts: float | None = None  # [DECISION 05-Nov-2026] HR/Legal to recheck
    morning_shift_cutoff: str = "12:00"         # [PROPOSED] H17
    al_shift_start: str = "07:00"               # AL uploaded as 07:00-15:00 (code 1180), SPEC 7.2
    al_shift_end: str = "15:00"
    al_paid_hours: int = 8
    # Secondment day at the home store: a working day, never OFF; the hours belong to the receiving store and File 2
    # (uploaded by the home store) takes that day's shift from the receiving store's roster [DECISION 30-Nov-2026].
    # The home store's 48h / 6-day rules still count the day as one ft_shift_hours shift.

    # --- coverage / ops_input defaults (chain-wide) ---
    min_staff_per_slot: int = 2                 # [DECISION 05-Nov-2026]
    required_manager_per_slot: int = 1          # [DECISION 05-Nov-2026]
    open_staff: int = 2
    close_staff: int = 2
    # TCPH band = target x [1 - pct, 1 + pct], one value for the whole chain [DECISION 30-Nov-2026: +-5%];
    # the per-store dbo.ops_store_config.tcph_ceiling_mult is no longer used by the engine
    tcph_band_pct: float = 0.05
    # CPCH target = cpch_base + (ISB_store - 1) * cpch_step, ISB 1..3 -> 8..10 [DECISION 10-Dec-2026, was step 1.5 -> 8..11].
    # Band = target x [1 - pct, 1 + pct], same width as TCPH; .NET Scheduling:CpchBandPct must match (T-33).
    cpch_base: float = 8.0
    cpch_step: float = 1.0
    cpch_band_pct: float = 0.05
    # coverage first still keeps the daily / weekly CPCH inside [cpch_min, cpch_max] for every store
    # [DECISION 18-Dec-2026, Thanh]: above the coverage terms, below the MOD every slot. .NET web shows the same 8-10.
    cpch_min: float = 8.0
    cpch_max: float = 10.0
    cup_min_bills: int = 30                     # cell below this falls back inside the same store (R-09)
    max_manager_gap_fill_shifts: int = 2        # SPEC 4.4

    # --- optimizer ---
    tcph_priority: str = "band_first"           # [DECISION 12-Nov-2026]
    # CPCH runs cover the demand first and may leave the CPCH band [DECISION 10-Dec-2026, Thanh]
    cpch_priority: str = "coverage_first"
    demand_window_min: int = 30          # 30 = each 30-min slot has its own need; 60 = both slots of an hour share the hour's need (experiment)
    forecast_quantile: str = "tc_p50"
    # demand method of the run [DECISION 09-Dec-2026]: tcph = TC / tcph_target, cpch = cups / CPCH target (P3).
    # The platform reads it from sched.demand_method_setting (service.resolve_demand_method); edits keep the stored one.
    demand_method: str = "tcph"

    # --- planning window ---
    allow_past_weeks: bool = False              # True only for dev / back-test [DECISION 12-Nov-2026]

    def with_overrides(self, **kwargs) -> Config:
        """Copy with the given fields replaced; None values and unknown keys are ignored."""
        known = {f.name for f in fields(self)}
        clean = {k: v for k, v in kwargs.items() if k in known and v is not None}
        return replace(self, **clean)


DEFAULT_CONFIG = Config()
