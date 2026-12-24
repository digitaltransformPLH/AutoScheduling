"""Skill check from the Proficiency Chart [DECISION 30-Nov-2026]."""
from dataclasses import replace

from auto_scheduling.issues import IssueLog
from auto_scheduling.optimizer.greedy import optimise
from auto_scheduling.optimizer.preflight import build_templates
from auto_scheduling.validation.skills import MOD, STATIONS, assign, evaluate_skills, required_stations
from test_optimizer import make_swi, team_a

ALL3 = {s: 3 for s in STATIONS}


def test_combos_by_headcount_skill_picks_the_person():
    """Fixed combos for 2–6 people. One person covers the whole combo. Level 3 beats 1. n < 2 is blank.
    Seven people still cover the six stations and nobody gets a seventh. No extra headcount."""
    from auto_scheduling.validation.skills import assign_people, combos_for

    assert combos_for(0) == () and combos_for(1) == (("CASHIER",),)       # 1 FT / PT + the MOD manager [18-Dec-2026]
    assert combos_for(2) == (("CASHIER", "BREAD"), ("TEA_COFFEE", "TOPPING", "PRESENTER", "LOBBY"))
    assert combos_for(3) == (("CASHIER", "BREAD"), ("TEA_COFFEE", "TOPPING"), ("PRESENTER", "LOBBY"))
    assert combos_for(4) == (("CASHIER",), ("TOPPING",), ("BREAD", "TEA_COFFEE"), ("PRESENTER", "LOBBY"))
    assert combos_for(5) == (("CASHIER",), ("TOPPING",), ("BREAD",), ("TEA_COFFEE",), ("PRESENTER", "LOBBY"))
    assert combos_for(6) == combos_for(9) == tuple((s,) for s in ("CASHIER", "TOPPING", "BREAD", "TEA_COFFEE", "PRESENTER", "LOBBY"))

    def owners(n, levels):
        placed = assign_people(levels, n)
        groups = []
        for combo in combos_for(n):
            who = {placed[s][1] for s in combo}
            assert len(who) == 1
            groups.append(who.pop())
        assert len(groups) == len(set(groups)) == len(combos_for(n))
        assert {s for s, p in placed.items() if p} == set(required_stations(n))
        return placed

    for n in (2, 3, 4, 5, 6):
        owners(n, [{} for _ in range(n)])
    placed = owners(2, [{"CASHIER": 1}, {"CASHIER": 3}])
    assert placed["CASHIER"][1] == placed["BREAD"][1] == 1
    assert placed["CASHIER"][0] == 3
    assert placed["TOPPING"][1] != 1
    one = assign_people([dict(ALL3)], 1)
    assert one["CASHIER"] == (3, 0) and all(v is None for s, v in one.items() if s != "CASHIER")
    placed = assign_people([dict(ALL3) for _ in range(7)], 7)
    who = {p[1] for p in placed.values() if p}
    assert len(who) == 6 and all(placed[s] for s in STATIONS)


def test_required_stations_by_headcount():
    assert required_stations(0) == () and required_stations(1) == ("CASHIER",)
    assert set(required_stations(2)) == set(STATIONS)
    assert required_stations(2)[:2] == ("CASHIER", "BREAD")
    assert set(required_stations(5)) == set(STATIONS)
    assert set(required_stations(6)) == set(STATIONS) and set(required_stations(9)) == set(STATIONS)


def test_assign_prefers_level3_in_priority_order():
    # A is level 3 everywhere, B only on Topping: A must go to Cashier, B to Topping
    a, b = ALL3, {"TOPPING": 3}
    placed = assign([b, a], 2)
    assert placed["CASHIER"] == 3 and placed["TOPPING"] == 3
    # one strong person, Cashier wins over Topping
    placed = assign([{"CASHIER": 3, "TOPPING": 3}, {"CASHIER": 1, "TOPPING": 1}], 2)
    assert placed["CASHIER"] == 3 and placed["TOPPING"] == 1
    # one FT / PT person (next to the MOD manager): Cashier
    assert assign([{}], 1)["CASHIER"] == 1 and assign([{}], 1)["TOPPING"] is None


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
    assert not res.checked and res.coverage_pct is None and not res.assignments
    assert "SKILL_DATA_MISSING" in log.codes("INFO")


def test_station_plan_one_code_or_ranges():
    from datetime import date

    from auto_scheduling.validation.skills import SkillResult

    d = date(2026, 11, 9)
    res = SkillResult()
    res.assignments[("E", d)] = {420: "CASHIER", 450: "CASHIER"}
    assert res.station_plan("E", d) == "CASHIER"
    res.assignments[("E", d)] = {420: "CASHIER", 450: "CASHIER", 480: "TOPPING"}
    assert res.station_plan("E", d) == "CASHIER@07:00-08:00;TOPPING@08:00-08:30"
    assert res.station_plan("nobody", d) is None


def test_evaluate_skills_assigns_one_station_without_adding_people(cfg):
    from collections import defaultdict

    r = _roster(cfg)
    prof = {e: dict(ALL3) for e in r.emps}
    res = evaluate_skills(r, prof, IssueLog())
    assert res.assignments
    present: dict[tuple, set[str]] = defaultdict(set)
    for sh in r.all_shifts():
        if sh.is_paid_leave:
            continue
        for off, h in r.cal.covered_slots(sh.start_min, sh.end_min):
            present[(sh.date, h + off * 1440)].add(sh.employee_id)
    by_slot: dict[tuple, list[tuple[str, str]]] = defaultdict(list)
    for (eid, d), slots in res.assignments.items():
        for minute, station in slots.items():
            parts = station.split(",")
            assert eid in present[(d, minute)]
            # managers stand at MOD only, FT / PT at the six stations only [DECISION 18-Dec-2026]
            assert parts == [MOD] if r.emps[eid].counts_as_mod else (parts and all(p in STATIONS for p in parts))
            by_slot[(d, minute)].append((eid, station))
        # one combo for the whole shift
        assert len(set(slots.values())) == 1
        plan = res.station_plan(eid, d)
        assert plan and ";" not in plan and all(p in STATIONS or p == MOD for p in plan.split(","))
    assert by_slot
    mods = {e for e, emp in r.emps.items() if emp.counts_as_mod}
    for key, rows in by_slot.items():
        on_floor = present[key] - mods
        n = len(on_floor)
        rows = [x for x in rows if x[0] not in mods]
        owners = [e for e, _ in rows]
        codes = [p for _, station in rows for p in station.split(",")]
        assert len(owners) == len(set(owners))
        assert len(owners) <= n
        if n < 1:
            assert rows == []
        else:
            assert len(owners) <= min(6, n)
            assert set(codes) <= set(required_stations(n)) | set(STATIONS)
    assert evaluate_skills(r, None, IssueLog()).assignments == {}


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
    from auto_scheduling.timeutil import slot_ranges
    assert slot_ranges([480, 510, 540, 600, 840]) == "08:00–09:30, 10:00–10:30, 14:00–14:30"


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
    # one person against a 2-person pattern: Cashier lv2, the other five stations lv1 (unstaffed or Bread)
    assert station_gaps([{"CASHIER": 2}], 2) == (5, 1)
    assert station_gaps([], 0) == (0, 0)


def _run(cfg, prof):
    from auto_scheduling.validation.rules import validate_roster
    swi, issues = make_swi(cfg, [replace(e, labor_group="NSO", is_special_pt=e.employment_type == "PT") if e.employee_id == "TR1" else e
                                 for e in team_a()])     # 4 regular PT + 2 special ones, as before 24-Dec-2026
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


def _combo_gaps(r, prof):
    """Level-1 + level-2 station gaps over every operating slot, per-slot combo placement (what the optimizer minimises)."""
    from collections import defaultdict
    from datetime import timedelta

    from auto_scheduling.validation.skills import station_gaps
    present = defaultdict(list)
    for sh in r.all_shifts():
        if sh.is_paid_leave:
            continue
        for off, h in r.cal.covered_slots(sh.start_min, sh.end_min):
            present[(sh.date + timedelta(days=off), h)].append(sh.employee_id)
    total = 0
    for ids in present.values():
        lv1, lv2 = station_gaps([prof.get(e, {}) for e in sorted(ids)], len(ids))
        total += lv1 + lv2
    return total


def test_optimizer_uses_the_chart_band_first(cfg):
    prof = _cashier_only_pt3()
    _, base, _ = _run(cfg, None)                       # no chart: skill ignored while scheduling
    swi, r, issues = _run(cfg, prof)
    assert "SKILL" in {t for s in r.all_shifts() for t in s.tags}
    # the optimizer still scores skill per slot with the headcount combos (optimizer.skill), so compare on that measure
    assert _combo_gaps(r, prof) < _combo_gaps(base, prof)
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


def test_station_plans_for_saved_shifts_do_not_add_people():
    """People already on the roster get one station for the shift, by arrival order. No chart -> nothing. One person -> nothing.
    Shift times stay as given. Seven people: the 7th takes Tea/Coffee Prep."""
    from datetime import date

    from auto_scheduling.validation.skills import SHIFT_PRIORITY, station_plans_for_shifts

    d = date(2026, 12, 14)
    ids = [f"E{i}" for i in range(6)]
    shifts = [(i, d, 7 * 60, 15 * 60) for i in ids]
    plans = station_plans_for_shifts(shifts, {i: dict(ALL3) for i in ids}, set(ids), 7 * 60, 22 * 60)
    assert set(plans) == {(i, d) for i in ids}
    assert set(plans.values()) == set(SHIFT_PRIORITY)
    assert shifts[0][2:] == (7 * 60, 15 * 60)
    assert station_plans_for_shifts(shifts, {}, set(ids), 7 * 60, 22 * 60) == {}
    assert station_plans_for_shifts(shifts, {ids[0]: dict(ALL3)}, set(ids[1:]), 7 * 60, 22 * 60) == {}
    assert station_plans_for_shifts(shifts[:1], {ids[0]: dict(ALL3)}, {ids[0]}, 7 * 60, 22 * 60) == {}
    four = ids[:4]
    short = station_plans_for_shifts(
        [(i, d, 7 * 60, 15 * 60) for i in four], {i: {s: 1 for s in STATIONS} for i in four}, set(four), 7 * 60, 22 * 60)
    # arrival order: the first four of Cashier > Tea/Coffee > Topping > Presenter > Bread > Lobby
    assert set(short.values()) == set(SHIFT_PRIORITY[:4])
    seven = [f"E{i}" for i in range(7)]
    over = station_plans_for_shifts(
        [(i, d, 7 * 60, 15 * 60) for i in seven], {i: dict(ALL3) for i in seven}, set(seven), 7 * 60, 22 * 60)
    assert len(over) == 7 and set(over.values()) == set(SHIFT_PRIORITY)      # the 7th gets Tea/Coffee Prep
    assert sorted(over.values()).count("TEA_COFFEE") == 2


def test_skill_gain_needs_band_and_headcount(cfg):
    """Objective.delta drops a skill gain that puts more people on the floor than required."""
    from auto_scheduling.optimizer.greedy import GreedyScheduler
    prof = _cashier_only_pt3()
    swi, issues = make_swi(cfg, team_a())
    swi.proficiency = prof
    g = GreedyScheduler(swi, build_templates(swi.calendar, swi.shift_codes, cfg, issues), cfg, issues)
    r, d = g.r, g.r.open_dates[0]
    dem = g.demand[d]
    h = dem.slots[0]
    s, e = h, h + 4 * 60
    # fill the first hours up to the required headcount with weak cashiers, then PT3 is one person too many
    for emp in ("PT1", "PT2", "PT4", "FT1", "FT2", "SS", "ASM", "SM")[:dem.required[h]]:
        r.add(emp, d, s, e + 4 * 60 if r.emps[emp].is_fixed else e)
    extra = [r.make_shift("PT3", d, s, e)]
    gain = -g.obj.skill_delta(d, extra)
    assert gain > 0                                               # PT3 would close the Cashier gap ...
    assert g.obj.day(d, extra).excess > g.obj.day(d).excess       # ... as one person more than required
    raw = g.obj.day(d, extra).total - g.obj.day(d).total
    assert abs(g.obj.delta(d, extra) - (raw + gain)) < 1e-6        # ... so the gain is dropped


def test_station_per_shift_arrival_order_and_priority():
    """Early starters take Cashier > Tea/Coffee > Topping > Presenter > Bread > Lobby; later ones take what is still free."""
    from datetime import date

    from auto_scheduling.validation.skills import SHIFT_PRIORITY, assign_station_per_shift

    d = date(2026, 12, 14)

    def slots(a, b):
        return [(d, m) for m in range(a, b, 30)]

    shifts = {("E1", d): slots(420, 900), ("E2", d): slots(420, 900), ("E3", d): slots(420, 900),
              ("E4", d): slots(780, 1320)}
    prof = {k: dict(ALL3) for k in ("E1", "E2", "E3", "E4")}
    out = assign_station_per_shift(shifts, prof)
    assert set(out[(e, d)] for e in ("E1", "E2", "E3")) == set(SHIFT_PRIORITY[:3])        # opening team: no Lobby
    # a later arrival alone on the floor after 15:00 (next to the MOD) must hold Cashier [18-Dec-2026]
    assert out[("E4", d)] == "CASHIER"
    # the strongest Cashier takes Cashier among people starting together
    prof2 = {"E1": {"CASHIER": 1}, "E2": {"CASHIER": 3}, "E3": {"CASHIER": 1}}
    out2 = assign_station_per_shift({k: slots(420, 900) for k in (("E1", d), ("E2", d), ("E3", d))}, prof2)
    assert out2[("E2", d)] == "CASHIER"


def test_station_pre_open_arrival_takes_cashier_and_barista():
    """Two people who come before opening are placed first (Cashier, Tea/Coffee); the 07:00 group gets Topping next, not Presenter."""
    from datetime import date

    from auto_scheduling.validation.skills import assign_station_per_shift

    d = date(2026, 12, 14)
    sl = [(d, m) for m in range(420, 900, 30)]
    keys = [("A", d), ("B", d), ("C", d), ("D", d)]
    out = assign_station_per_shift({k: sl for k in keys}, {k[0]: dict(ALL3) for k in keys},
                                   {("A", d): 390, ("B", d): 390, ("C", d): 420, ("D", d): 420})
    assert {out[("A", d)], out[("B", d)]} == {"CASHIER", "TEA_COFFEE"}
    assert {out[("C", d)], out[("D", d)]} == {"TOPPING", "PRESENTER"}


def _extra_shifts(n, a=420, b=900):
    from datetime import date

    d = date(2026, 12, 14)
    keys = [(f"E{i:02d}", d) for i in range(n)]
    return keys, {k: [(d, m) for m in range(a, b, 30)] for k in keys}


def test_station_beyond_six_people_all_get_one_in_extra_order():
    """7th person onward still get a station: Tea/Coffee, Topping, Cashier, Presenter, Bread, Lobby, then around again."""
    from auto_scheduling.validation.skills import EXTRA_ORDER, SHIFT_PRIORITY, assign_station_per_shift

    for n in (7, 8, 12, 13):
        keys, shifts = _extra_shifts(n)
        out = assign_station_per_shift(shifts, {k[0]: dict(ALL3) for k in keys})
        assert set(out) == set(keys)                                    # nobody left without a station
        assert set(out[k] for k in keys[:6]) == set(SHIFT_PRIORITY)     # first six: one each
        extra = sorted(out[k] for k in keys[6:])
        want = sorted(EXTRA_ORDER[i % 6] for i in range(n - 6))
        assert extra == want


def test_station_seventh_and_eighth_are_tea_coffee_then_topping():
    from auto_scheduling.validation.skills import assign_station_per_shift

    keys, shifts = _extra_shifts(6)
    from datetime import date

    d = date(2026, 12, 14)
    shifts[("L1", d)] = [(d, m) for m in range(450, 900, 30)]
    shifts[("L2", d)] = [(d, m) for m in range(480, 900, 30)]
    out = assign_station_per_shift(shifts, {k[0]: dict(ALL3) for k in shifts}, {("L1", d): 450, ("L2", d): 480})
    assert out[("L1", d)] == "TEA_COFFEE"
    assert out[("L2", d)] == "TOPPING"


def test_station_cashier_and_barista_never_left_unheld_when_a_shift_can_take_it():
    """2019 Thu 10/12: the 14:00 FT must take Cashier (the 11:00 Cashier leaves at 15:00) so 15:00-17:30 still has a Cashier."""
    from datetime import date

    from auto_scheduling.validation.skills import assign_station_per_shift

    d = date(2026, 12, 10)

    def sl(a, b):
        return [(d, m) for m in range(a, b, 30)]

    spans = {"A": (390, 870), "B": (390, 630), "C": (450, 870), "D": (510, 930), "E": (540, 900), "F": (660, 900),
             "G": (840, 1320), "H": (870, 1350), "I": (1050, 1350)}
    shifts = {(k, d): sl(*v) for k, v in spans.items()}
    out = assign_station_per_shift(shifts, {k: dict(ALL3) for k in spans}, {(k, d): v[0] for k, v in spans.items()})
    for m in range(390, 1350, 30):
        here = [k for k, v in spans.items() if v[0] <= m < v[1]]
        if len(here) >= 2:
            held = {out[(k, d)] for k in here}
            assert "CASHIER" in held, m
            assert held & {"TEA_COFFEE", "TOPPING"}, m


def test_station_plans_for_shifts_manager_is_mod():
    """[DECISION 18-Dec-2026] A manager gets MOD for the whole shift; the FT / PT next to them take the six stations."""
    from datetime import date

    from auto_scheduling.validation.skills import SHIFT_PRIORITY, station_plans_for_shifts

    d = date(2026, 12, 14)
    shifts = [("M1", d, 420, 900), ("E1", d, 420, 900), ("E2", d, 420, 900)]
    ids = {"M1", "E1", "E2"}
    plans = station_plans_for_shifts(shifts, {i: dict(ALL3) for i in ids}, ids, 7 * 60, 22 * 60, mod_ids={"M1"})
    assert plans[("M1", d)] == MOD
    assert {plans[("E1", d)], plans[("E2", d)]} == set(SHIFT_PRIORITY[:2])
