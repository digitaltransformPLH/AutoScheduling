"""Skill check from the Proficiency Chart [DECISION 30-Nov-2026]."""
from auto_scheduling.issues import IssueLog
from auto_scheduling.optimizer.greedy import optimise
from auto_scheduling.optimizer.preflight import build_templates
from auto_scheduling.validation.skills import STATIONS, assign, evaluate_skills, required_stations
from test_optimizer import make_swi, team_a

ALL3 = {s: 3 for s in STATIONS}


def test_required_stations_by_headcount():
    assert required_stations(1) == ("CASHIER",)
    assert required_stations(2) == ("CASHIER", "TOPPING")
    assert required_stations(5) == ("CASHIER", "TOPPING", "PRESENTER")
    assert required_stations(6) == STATIONS and required_stations(9) == STATIONS


def test_assign_prefers_level3_in_priority_order():
    # A is level 3 everywhere, B only on Topping: A must go to Cashier, B to Topping
    a, b = ALL3, {"TOPPING": 3}
    placed = assign([b, a], 2)
    assert placed["CASHIER"] == 3 and placed["TOPPING"] == 3
    # one strong person, Cashier wins over Topping
    placed = assign([{"CASHIER": 3, "TOPPING": 3}, {"CASHIER": 1, "TOPPING": 1}], 2)
    assert placed["CASHIER"] == 3 and placed["TOPPING"] == 1
    # missing station = level 1
    assert assign([{}], 1)["CASHIER"] == 1


def _roster(cfg):
    swi, issues = make_swi(cfg, team_a())
    r = optimise(swi, build_templates(swi.calendar, swi.shift_codes, cfg, issues), cfg, issues)
    return r


def test_evaluate_skills_gaps_and_coverage(cfg):
    r = _roster(cfg)
    log = IssueLog()
    full = evaluate_skills(r, {e: dict(ALL3) for e in r.emps}, log)
    assert full.checked and full.coverage_pct == 100.0 and not any(full.notes.values())
    log = IssueLog()
    weak = {e: dict(ALL3) for e in r.emps}
    for e in weak:
        weak[e]["CASHIER"] = 1                         # nobody can run the Cashier
    res = evaluate_skills(r, weak, log)
    assert res.coverage_pct < 100 and "SKILL_GAP" in log.codes("WARNING")
    assert all("Cashier lv1" in n for n in res.notes.values() if n)


def test_evaluate_skills_skipped_without_data(cfg):
    r = _roster(cfg)
    log = IssueLog()
    assert not evaluate_skills(r, None, log).checked
    res = evaluate_skills(r, {}, log)
    assert not res.checked and res.coverage_pct is None and "SKILL_DATA_MISSING" in log.codes("INFO")


def test_employee_gap_note_points_at_the_weak_employee(cfg):
    r = _roster(cfg)
    prof = {e: dict(ALL3) for e in r.emps}
    for e in prof:
        prof[e]["CASHIER"] = 1                         # whoever stands at the Cashier is below level 3
    res = evaluate_skills(r, prof, IssueLog())
    assert res.employee_gaps
    for (eid, d), g in res.employee_gaps.items():
        assert set(g) == {"CASHIER"}
        note, slots = res.employee_note(eid, d)
        assert note.startswith("Cashier lv1 lúc") and all(x.isdigit() for x in slots.split(","))
    idle = next(e for e in r.emps if not any(k[0] == e for k in res.employee_gaps))
    assert res.employee_note(idle, r.open_dates[0]) == (None, None)


def test_ranges_label():
    from auto_scheduling.validation.skills import _ranges
    assert _ranges([8, 9, 10, 14]) == "08h–11h, 14h–15h"


def test_borrowed_employee_chart_alone_does_not_trigger_check(cfg):
    from auto_scheduling.inputs.sql_source import Secondment
    from auto_scheduling.pipeline import borrowed_employees
    from conftest import WEEK
    borrowed = borrowed_employees([Secondment("B1", "Mượn A", "Crew member", "PT", "Regular", "9999", "T001", [WEEK])], "T001", IssueLog())
    swi, issues = make_swi(cfg, team_a() + borrowed)
    r = optimise(swi, build_templates(swi.calendar, swi.shift_codes, cfg, issues), cfg, issues)
    log = IssueLog()
    res = evaluate_skills(r, {"B1": dict(ALL3)}, log)
    assert not res.checked and "SKILL_DATA_MISSING" in log.codes("INFO")


# ------------------------------------------------------------------ skill while scheduling [DECISION 03-Dec-2026]
def test_station_gaps_unstaffed_counts_as_level1():
    from auto_scheduling.validation.skills import station_gaps
    assert station_gaps([ALL3, ALL3], 2) == (0, 0)
    assert station_gaps([{"CASHIER": 2}], 2) == (1, 1)            # Cashier lv2, Topping unstaffed (lv1)
    assert station_gaps([], 0) == (0, 0)


def _run(cfg, prof):
    from auto_scheduling.validation.rules import validate_roster
    swi, issues = make_swi(cfg, team_a())
    swi.proficiency = prof
    r = optimise(swi, build_templates(swi.calendar, swi.shift_codes, cfg, issues), cfg, issues)
    validate_roster(r, swi.shift_codes, cfg, issues)
    return swi, r, issues


def _cashier_only_pt3():
    prof = {e.employee_id: dict(ALL3) for e in team_a()}
    for e in prof:
        if e != "PT3":
            prof[e]["CASHIER"] = 1                     # only PT3 runs the Cashier at level 3
    return prof


def test_optimizer_uses_the_chart_band_first(cfg):
    prof = _cashier_only_pt3()
    _, base, _ = _run(cfg, None)                       # no chart: skill ignored while scheduling
    swi, r, issues = _run(cfg, prof)
    assert "SKILL" in {t for s in r.all_shifts() for t in s.tags}
    assert evaluate_skills(r, prof, IssueLog()).coverage_pct > evaluate_skills(base, prof, IssueLog()).coverage_pct
    assert not issues.codes("CRITICAL")
    for e in r.emps.values():                          # FT / managers: still 6 days x 8h, skill only picks the window
        if e.is_fixed:
            sh = [s for s in r.all_shifts() if s.employee_id == e.employee_id]
            assert len(sh) + len(r.al.get(e.employee_id, ())) == 6 and all(s.hours == 8 for s in sh)
    band = [i for i in issues if i.code == "TCPH_OUT_OF_BAND"]
    _, _, base_issues = _run(cfg, None)
    assert len(band) <= len([i for i in base_issues if i.code == "TCPH_OUT_OF_BAND"])


def test_optimizer_without_store_chart_is_unchanged(cfg):
    _, base, _ = _run(cfg, None)
    for prof in ({}, {"OTHER": dict(ALL3)}):           # empty chart / chart of nobody in the store
        _, r, _ = _run(cfg, prof)
        assert [(s.employee_id, s.date, s.start_min, s.end_min) for s in r.all_shifts()] == \
               [(s.employee_id, s.date, s.start_min, s.end_min) for s in base.all_shifts()]


def test_skill_gain_needs_band_and_headcount(cfg):
    """Objective.delta drops a skill gain that puts more people on the floor than required."""
    from auto_scheduling.optimizer.greedy import GreedyScheduler
    prof = _cashier_only_pt3()
    swi, issues = make_swi(cfg, team_a())
    swi.proficiency = prof
    g = GreedyScheduler(swi, build_templates(swi.calendar, swi.shift_codes, cfg, issues), cfg, issues)
    r, d = g.r, g.r.open_dates[0]
    dem = g.demand[d]
    h = dem.hours[0]
    s, e = h * 60, h * 60 + 4 * 60
    # fill the first hours up to the required headcount with weak cashiers, then PT3 is one person too many
    for emp in ("PT1", "PT2", "PT4", "FT1", "FT2", "SS", "ASM", "SM")[:dem.required[h]]:
        r.add(emp, d, s, e + 4 * 60 if r.emps[emp].is_fixed else e)
    extra = [r.make_shift("PT3", d, s, e)]
    gain = -g.obj.skill_delta(d, extra)
    assert gain > 0                                               # PT3 would close the Cashier gap ...
    assert g.obj.day(d, extra).excess > g.obj.day(d).excess       # ... as one person more than required
    raw = g.obj.day(d, extra).total - g.obj.day(d).total
    assert abs(g.obj.delta(d, extra) - (raw + gain)) < 1e-6        # ... so the gain is dropped
