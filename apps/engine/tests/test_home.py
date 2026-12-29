import json
from datetime import datetime

from agentloom import app as app_module
from agentloom.home import merge_points, run_point, scicheck_points

CSV = """t,round,split,model,precision,recall,f1_strict,f1_lenient,clean_fp_rate,json_valid_rate,n
1,0,dev,qwen3:14b,0,0,0.33,0,0.27,1,105
2,0,dev,scicheck:r00,0,0,0.36,0,0.40,1,105
3,1,train_rollout,qwen3:14b,0,0,0.99,0,0.0,1,600
4,1,dev,scicheck:r01,0,0,0.45,0,0.38,1,105
"""


def folder(tmp_path):
    (tmp_path / "metrics").mkdir()
    (tmp_path / "metrics" / "rounds.csv").write_text(CSV, encoding="utf-8")
    history = [{"event": "promote", "round": 1, "promoted": False}, {"event": "promote", "round": 1, "promoted": True}]
    (tmp_path / "state.json").write_text(json.dumps({"history": history}), encoding="utf-8")
    return tmp_path


def run(run_id, model, n, f1=0.5, won=False):
    ev = {"n": n, "metrics": {"model": {"f1_strict": f1, "clean_fp_rate": 0.1}}}
    return run_point(run_id, ev, {"model": model, "promote": won, "gain_ok": won, "fp_ok": True})


def test_folder_records_give_one_point_per_round_and_the_base(tmp_path):
    points = scicheck_points(folder(tmp_path))
    assert [(p.round, p.f1, p.promoted) for p in points] == [(None, 0.33, None), (0, 0.36, None), (1, 0.45, True)]
    assert scicheck_points(tmp_path / "nowhere") == []


def test_own_run_wins_and_a_rehearsal_is_left_out(tmp_path):
    old, new = datetime(2026, 1, 1), datetime(2026, 1, 2)
    own = [(old, run("r_full", "ells-scicheck:r01", 105, f1=0.7)), (new, run("r_small", "ells-scicheck:r01", 10)),
           (new, run("r_small2", "ells-scicheck:r02", 10))]
    merged = merge_points(own, scicheck_points(folder(tmp_path)))
    assert [(p.round, p.source, p.run_id) for p in merged] == [(None, "scicheck", None), (0, "scicheck", None), (1, "agentloom", "r_full")]
    assert run_point("x", {}, {"model": "no-round", "promote": True}) is None


def test_endpoints(client, tmp_path, monkeypatch):
    monkeypatch.setattr(app_module, "SCICHECK_ROOT", tmp_path / "nowhere")
    assert client.get("/home/rounds").json() == {"points": [], "project": False}
    assert client.get("/home/pc").json()["disk_free_gb"] > 0
    monkeypatch.setattr(app_module, "SCICHECK_ROOT", folder(tmp_path))
    body = client.get("/home/rounds").json()
    assert body["project"] is True and len(body["points"]) == 3
