"""Back-test: score the SM's real rosters and the engine's rosters on the same actual demand.

* `actuals`  - read actual TC / File 2 (SM plan) / attendance files, store them in sched.actual_*
* `evaluate` - score one roster of a store-week against a demand (actual TC, else forecast)
* `runner`   - scenarios A (SM plan), A2 (attendance), B (engine + forecast), C (engine + actual TC)
* `report`   - Excel report (Vietnamese)
"""
