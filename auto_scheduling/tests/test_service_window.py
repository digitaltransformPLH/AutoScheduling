"""execute_run refuses weeks outside the planning window before running, so the stored schedule is kept (SPEC 8.4)."""
from datetime import timedelta

from auto_scheduling.config import DEFAULT_CONFIG
from auto_scheduling.planning_window import server_today
from auto_scheduling.timeutil import monday_of

from auto_scheduling import service


def _patch(monkeypatch):
    updates, ran = [], []
    monkeypatch.setattr(service, "_update", lambda engine, run_id, **cols: updates.append(cols))
    monkeypatch.setattr(service.dm, "read_current", lambda engine: "tcph")       # switch table (no DB in this test)
    monkeypatch.setattr(service, "run_store_week", lambda *a, **k: ran.append(a) or (_ for _ in ()).throw(RuntimeError("stop")))
    return updates, ran


def test_past_and_current_week_refused_without_running(monkeypatch):
    updates, ran = _patch(monkeypatch)
    cfg = DEFAULT_CONFIG.with_overrides(allow_past_weeks=False)
    current = monday_of(server_today(cfg))
    for week in (current - timedelta(days=14), current):
        out = service.execute_run(1, "2030", week, None, "u", cfg, engine=object())
        assert out["status"] == "failed" and out["code"] == "WEEK_NOT_IN_PLANNING_WINDOW"
        assert "tuần đã qua" in out["error"] and f"{current + timedelta(days=7):%d/%m/%Y}" in out["error"]
    assert not ran                                      # engine never ran -> nothing written to Schedule*
    assert updates[-1]["Status"] == "failed"


def test_next_week_and_backtest_reach_the_engine(monkeypatch):
    updates, ran = _patch(monkeypatch)
    cfg = DEFAULT_CONFIG.with_overrides(allow_past_weeks=False)
    nxt = monday_of(server_today(cfg)) + timedelta(days=7)
    service.execute_run(1, "2030", nxt, None, "u", cfg, engine=object())
    service.execute_run(2, "2030", nxt - timedelta(days=21), None, "u", cfg.with_overrides(allow_past_weeks=True), engine=object())
    assert len(ran) == 2
