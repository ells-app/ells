"""Phase 10: the promotion rule read from scicheck's config, repeats, the nondeterminism flag and the scicheck round stages."""

import importlib.util
import json
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest
from test_runs import runs_of, start, wait
from test_scicheck import ROOT, client, eval_graph, m  # noqa: F401

import agentloom.runtime.executor as executor
import agentloom.training.stages as stages
from agentloom.graph.schema import GraphBody, PromoteConfig, ScicheckConfig, TrainConfig
from agentloom.graph.validate import validate_graph
from agentloom.training import presets
from agentloom.training import rounds as rounds_mod
from agentloom.training import presets
from agentloom.training import scicheck as sc
from agentloom.training import presets
from agentloom.training.presets import resolve_train
from agentloom.training import presets
from agentloom.training.stages import StageError, StageOutcome, agreement, offline_hint, resolve_promotion, run_promote

TEMPLATE = Path(__file__).parents[3] / "templates" / "scicheck-round.json"
REAL_PYTHON = rounds_mod.scicheck_python(ROOT)
needs_venv = pytest.mark.skipif(not REAL_PYTHON.is_file() or not (ROOT / "orchestrator" / "stages.py").is_file(),
                                reason="scicheck-distill and its .venv are not on this PC")


def write_config(root: Path, **over):
    rule = {"promote_metric": "f1_strict", "promote_min_delta": 0.02, "promote_fp_slack": 0.03, "promote_big_gain": 0.2,
            "promote_fp_slack_big": 0.4, **over}
    (root / "config").mkdir(parents=True, exist_ok=True)
    body = "".join(f"  {k}: {v}  # comment\n" for k, v in rule.items() if v is not None)
    (root / "config" / "config.yaml").write_text("rounds:\n  max_rounds: 8\n" + body + "\ntraining:\n  lora_r: 16\n", encoding="utf-8")
    return root


# ---------------------------------------------------------------------------------------- the promotion rule


def test_the_rule_is_read_from_the_config_and_fields_override_it(tmp_path):
    root = write_config(tmp_path)
    r = resolve_promotion(PromoteConfig(), root)
    assert (r["min_delta"], r["fp_slack"], r["big_gain"], r["big_fp_slack"], r["fp_metric"]) == (0.02, 0.03, 0.2, 0.4, "clean_fp_rate")
    assert resolve_promotion(PromoteConfig(fp_slack=0.5), root)["fp_slack"] == 0.5
    older = resolve_promotion(PromoteConfig(), write_config(tmp_path, promote_big_gain=None, promote_fp_slack_big=None))
    assert older["big_gain"] is None and older["big_fp_slack"] is None


def test_without_a_readable_rule_there_is_no_fallback(tmp_path):
    with pytest.raises(StageError):
        resolve_promotion(PromoteConfig(), tmp_path / "nothing")
    with pytest.raises(StageError, match="min_delta"):
        resolve_promotion(PromoteConfig(preset="custom", metric="f1_strict"), tmp_path)
    with pytest.raises(StageError, match="promote_min_delta"):
        resolve_promotion(PromoteConfig(), write_config(tmp_path, promote_min_delta=None))


@pytest.mark.skipif(not (ROOT / "config" / "config.yaml").is_file(), reason="scicheck-distill is not on this PC")
def test_the_real_config_gives_the_current_scicheck_rule():
    text = (ROOT / "config" / "config.yaml").read_text(encoding="utf-8")
    rule = sc.promotion_rule(ROOT)
    for name, key in (("min_delta", "promote_min_delta"), ("fp_slack", "promote_fp_slack"), ("big_gain", "promote_big_gain"),
                      ("big_fp_slack", "promote_fp_slack_big")):
        assert rule[name] == float(re.search(rf"{key}:\s*([0-9.]+)", text).group(1))


def test_the_interval_warns_but_never_changes_the_verdict(tmp_path):
    root = write_config(tmp_path)
    ev = {"model": "new", "baseline_model": "old", "metrics": {"baseline": m(0.3, 0.2), "model": m(0.4, 0.2)},
          "ci": {"f1_strict": [-0.05, 0.2], "clean_fp_rate": [-0.1, -0.01]}}
    out = run_promote(PromoteConfig(), ev, root)
    assert out.obj["promote"] is True and out.obj["uncertain"] is True and "f1_strict" in out.obj["warnings"][0]
    assert "95% 구간 -0.0500 ~ +0.2000" in out.text and out.obj["ci"]["clean_fp_rate"] == [-0.1, -0.01]
    ev["ci"] = {"f1_strict": [0.01, 0.2], "clean_fp_rate": [-0.1, -0.01]}
    sure = run_promote(PromoteConfig(), ev, root)
    assert sure.obj["promote"] is True and sure.obj["uncertain"] is False and sure.obj["warnings"] == []


# ---------------------------------------------------------------------------------------- repeats and the flag


def test_agreement_is_the_share_of_the_most_common_answer():
    a = agreement({"x": ["1", "1", "2"], "y": ["3", "3", "3"]})
    assert a["rates"] == {"x": 0.6667, "y": 1.0} and a["differing"] == 1 and a["mean"] == 0.8333


def test_repeats_ask_every_item_k_times_and_judge_the_first_pass(client):  # noqa: F811
    c = client
    seen: dict[tuple, int] = {}
    inner = c.runner.run

    async def flaky(inp):
        out = await inner(inp)
        n = seen[(inp.model, inp.prompt)] = seen.get((inp.model, inp.prompt), 0) + 1
        if inp.model == "good" and inp.prompt == "문단 0 의 값은 0.5 입니다" and n == 2:
            out.text = json.dumps({"has_error": False, "findings": []})
        return out

    c.runner.run = flaky
    detail = wait(c, start(c, eval_graph(repeats=3)), 60)
    ev = runs_of(detail, "ev")[0]["output_json"]
    assert ev["repeats"]["k"] == 3
    good = ev["repeats"]["agreement"]["good"]
    assert good["differing"] == 1 and good["rates"]["d0#e"] == 0.6667
    assert ev["repeats"]["agreement"]["noisy"]["mean"] == 1.0
    assert ev["metrics"]["model"]["f1_strict"] == 1.0  # the first pass, as with k = 1
    assert [p["f1_strict"] < 1.0 for p in ev["repeats"]["metrics"]["good"]] == [False, True, False]
    rows = [json.loads(x) for x in Path(ev["items_file"]).read_text(encoding="utf-8").splitlines()]
    assert len(rows) == 36 and {r["repeat"] for r in rows} == {0, 1, 2}
    assert runs_of(detail, "ev")[0]["nondeterministic"] and not runs_of(detail, "pr")[0]["nondeterministic"]


# ---------------------------------------------------------------------------------------- the round template


def test_the_round_template_is_valid_and_keeps_scicheck_order(monkeypatch, tmp_path):
    (tmp_path / "data" / "items").mkdir(parents=True)
    (tmp_path / "data" / "items" / "dev.jsonl").write_text("", encoding="utf-8")
    monkeypatch.setitem(presets._chosen, "project", str(tmp_path))  # the folder a person picked
    g = GraphBody.model_validate(json.loads(TEMPLATE.read_text(encoding="utf-8")))
    assert [i.message for i in validate_graph(g)] == []
    assert [n.id for n in g.nodes] == ["prepare", "rollout", "score", "analyze", "targeted_gen", "verify_new", "audit", "build_data",
                                       "train", "register", "eval", "promote", "check_stop"]
    cfg = {n.id: n.config for n in g.nodes}
    assert cfg["train"].init_adapter == "{best_adapter}" and cfg["register"].model_name == "ells-scicheck:r{round}"
    assert cfg["register"].base_model == "qwen3:14b" and cfg["eval"].baseline_model == "{best_model}" and cfg["promote"].preset == "scicheck"


def test_a_round_hands_the_best_model_and_round_number_down_the_graph(client, monkeypatch, tmp_path):  # noqa: F811
    seen: dict = {"steps": []}

    async def step(cfg, *, work, promotion, **kw):
        seen["steps"].append(cfg.step)
        obj = {"step": cfg.step, "calls": 1, "tokens_in": 10, "tokens_out": 5, "cost_usd": 0.01}
        if cfg.step == "prepare":
            obj |= {"round": "05", "best_model": "scicheck:r04", "best_adapter": "C:/best/adapter"}
        if cfg.step == "build_data":
            obj["data"] = str(tmp_path / "train.jsonl")
        if cfg.step == "check_stop":
            seen["promotion"] = promotion
        return StageOutcome("completed", cfg.step, obj)

    async def train(cfg, *, data, **kw):
        seen["init"], seen["data"] = cfg.init_adapter, str(data)
        return StageOutcome("completed", "t", {"gguf": str(tmp_path / "a.gguf")})

    async def register(cfg, *, adapter, **kw):
        seen["name"], seen["adapter"] = cfg.model_name, str(adapter)
        return StageOutcome("completed", "r", {"model": cfg.model_name})

    async def evaluate(cfg, *, baseline, model, **kw):
        seen["pair"] = (baseline, model)
        return StageOutcome("completed", "e", {"model": model, "baseline_model": baseline, "ci": {"f1_strict": [-0.1, 0.1]},
                                               "metrics": {"baseline": m(0.5, 0.1), "model": m(0.6, 0.1)}})

    monkeypatch.setattr(executor, "run_scicheck_step", step)
    monkeypatch.setattr(executor, "run_train", train)
    monkeypatch.setattr(executor, "run_register", register)
    monkeypatch.setattr(executor, "run_eval", evaluate)
    monkeypatch.setattr(stages, "SCICHECK_ROOT", write_config(tmp_path / "cfg"))
    body = json.loads(TEMPLATE.read_text(encoding="utf-8"))
    detail = wait(client, start(client, body), 60)
    assert detail["status"] == "completed", detail
    assert seen["steps"] == ["prepare", "rollout", "score", "analyze", "targeted_gen", "verify_new", "audit", "build_data", "check_stop"]
    assert seen["init"] == "C:/best/adapter" and seen["data"] == str(tmp_path / "train.jsonl")
    assert seen["name"] == "ells-scicheck:r05" and seen["adapter"] == str(tmp_path / "a.gguf")
    assert seen["pair"] == ("scicheck:r04", "ells-scicheck:r05") and seen["promotion"]["promote"] is True
    assert detail["tokens_in"] == 90 and detail["cost_usd"] == pytest.approx(0.09)
    assert runs_of(detail, "audit")[0]["nondeterministic"] and not runs_of(detail, "score")[0]["nondeterministic"]


# ---------------------------------------------------------------------------------------- the bridge, on scicheck's own code


def mini_scicheck(root: Path) -> Path:
    """A tiny scicheck project around a copy of the real orchestrator code and config."""
    shutil.copytree(ROOT / "orchestrator", root / "orchestrator", ignore=shutil.ignore_patterns("__pycache__"))
    for sub in ("config", "prompts", "docs"):
        shutil.copytree(ROOT / sub, root / sub)
    (root / "data" / "items").mkdir(parents=True)
    pool = [{"item_id": f"p{i}#r00#0", "para_id": f"p{i}", "doc_id": "d", "split": "train", "origin": "r00", "text": f"값은 {i}.0 kg 이다",
             "has_error": True, "errors": [{"type": "E1", "span": f"{i}.0 kg", "original": f"{i}.0 m", "explanation": "e", "fix": "f"}]}
            for i in range(4)]
    (root / "data" / "items" / "pool_train.jsonl").write_text("".join(json.dumps(x, ensure_ascii=False) + "\n" for x in pool), encoding="utf-8")
    paras = [{"para_id": "p0", "doc_id": "d", "split": "train", "text": "t"}, {"para_id": "secret", "doc_id": "z", "split": "test", "text": "t"}]
    (root / "data" / "paragraphs_filtered.jsonl").write_text("".join(json.dumps(x) + "\n" for x in paras), encoding="utf-8")
    (root / "data" / "items" / "test.jsonl").write_text("{}\n", encoding="utf-8")
    (root / "data" / "manifest.jsonl").write_text('{"doc_id": "d"}\n', encoding="utf-8")
    (root / "runs" / "round_00").mkdir(parents=True)
    (root / "runs" / "round_00" / "train_sft.jsonl").write_text("", encoding="utf-8")
    best = {"round": 0, "ollama_model": "scicheck:r00", "adapter_dir": None, "dev": {"f1_strict": 0.4, "clean_fp_rate": 0.1}}
    (root / "state.json").write_text(json.dumps({"phase": "rounds", "round": 1, "best": best, "no_improve_rounds": 1}), encoding="utf-8")
    return root


def bridge(root, work, step, params=None):
    work.mkdir(parents=True, exist_ok=True)
    out, pf = work / f"{step}.out.json", work / f"{step}.params.json"
    pf.write_text(json.dumps(params or {}), encoding="utf-8")
    p = subprocess.run([str(REAL_PYTHON), "-B", str(rounds_mod.BRIDGE), "--root", str(root), "--work", str(work), "--step", step,
                        "--out", str(out), "--params", str(pf)], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300)
    return p, json.loads(out.read_text(encoding="utf-8"))


def snapshot(root):
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}


@needs_venv
def test_the_bridge_copies_train_data_only_and_leaves_scicheck_untouched(tmp_path):
    root, work = mini_scicheck(tmp_path / "sci"), tmp_path / "work"
    before = snapshot(root)
    p, res = bridge(root, work, "prepare")
    assert p.returncode == 0, p.stderr
    assert res["round"] == "01" and res["best_model"] == "scicheck:r00" and res["pool_items"] == 4
    assert not (work / "data" / "items" / "test.jsonl").exists()
    assert "secret" not in (work / "data" / "paragraphs_filtered.jsonl").read_text(encoding="utf-8")
    # score (no model needed) on a rollout written by hand: scicheck's own scorer and state code run on the copy
    rd = work / "runs" / "round_01"
    rd.mkdir(parents=True)
    (rd / "rollout_items.json").write_text(json.dumps(["p0#r00#0", "p1#r00#0"]), encoding="utf-8")
    good = {"has_error": True, "findings": [{"type": "E1", "quote": "0.0 kg"}]}
    (rd / "rollout.jsonl").write_text(json.dumps({"item_id": "p0#r00#0", "output": good, "meta": {}}) + "\n"
                                      + json.dumps({"item_id": "p1#r00#0", "output": {"has_error": False, "findings": []}, "meta": {}}) + "\n",
                                      encoding="utf-8")
    p, res = bridge(root, work, "score")
    assert p.returncode == 0, p.stderr
    assert res["metrics"]["n"] == 2 and res["metrics"]["recall"] == 0.5
    (rd / "new_items.jsonl").write_text("", encoding="utf-8")
    p, res = bridge(root, work, "build_data")
    assert p.returncode == 0, p.stderr
    assert res["examples"] >= 2 and Path(res["data"]).parent == rd
    p, res = bridge(root, work, "check_stop", {"promotion": {"promote": False, "candidate": {}}})
    assert p.returncode == 0, p.stderr
    assert res["no_improve_rounds"] == 2 and res["stop"] is True  # early_stop_patience of the real config
    p, res = bridge(root, work, "check_stop", {"promotion": {"promote": False, "candidate": {}}})
    assert res["no_improve_rounds"] == 2  # running it again counts the round once
    assert snapshot(root) == before


@needs_venv
def test_a_step_without_prepare_or_inside_scicheck_is_refused(tmp_path):
    root = mini_scicheck(tmp_path / "sci")
    p, res = bridge(root, tmp_path / "w", "score")
    assert p.returncode == 4 and "prepare" in res["error"]
    p, res = bridge(root, root / "work", "prepare")
    assert p.returncode == 1 and "안에" in res["error"]


def test_the_config_of_a_scicheck_node_defaults_to_scicheck_values():
    c = ScicheckConfig()
    assert c.step == "prepare" and c.rollout_size is None and c.targeted_items is None


# ---------------------------------------------------------------------------------------- offline training and usage limits


def test_scicheck_training_never_downloads_unless_a_node_says_so():
    r = resolve_train(TrainConfig())
    assert r.env["HF_HUB_OFFLINE"] == "1" and r.env["TRANSFORMERS_OFFLINE"] == "1"
    assert resolve_train(TrainConfig(env={"HF_HUB_OFFLINE": "0"})).env["HF_HUB_OFFLINE"] == "0"
    assert "받지 않고" in offline_hint(r.env, "huggingface_hub.errors.LocalEntryNotFoundError: ...")
    assert offline_hint(r.env, "out of memory") == "" and offline_hint({}, "LocalEntryNotFoundError") == ""


def bridge_module():
    spec = importlib.util.spec_from_file_location("bridge_under_test", rounds_mod.BRIDGE)
    module = importlib.util.module_from_spec(spec)
    path = list(sys.path)
    spec.loader.exec_module(module)  # it drops sys.path[0] for its own script folder
    sys.path[:] = path
    return module


def test_only_a_failed_call_that_names_a_limit_counts_as_one():
    limit = bridge_module().limit_message
    failed = json.dumps({"type": "result", "subtype": "success", "is_error": True, "result": "You've hit your session limit · resets 3pm"})
    assert "resets 3pm" in limit(1, failed, "")
    assert limit(1, "", "Claude AI usage limit reached|1798000000").endswith("1798000000")
    assert limit(1, json.dumps({"is_error": True, "api_error_status": 429, "result": "slow down"}), "") == "slow down"
    good = json.dumps({"subtype": "success", "is_error": False, "result": "the speed limit reached 80 km/h"})
    assert limit(0, good, "") is None and limit(1, "", "network is down") is None


def test_a_usage_limit_in_a_stage_waits_and_runs_the_stage_again(client, monkeypatch):  # noqa: F811
    attempts = []

    async def step(cfg, *, work, **kw):
        attempts.append(cfg.step)
        totals = {"calls": 1, "tokens_in": 10, "tokens_out": 5, "cost_usd": 0.01}
        if len(attempts) == 1:
            error = StageError("한도", "rate_limited")
            error.totals, error.detail = totals, "usage limit reached, retry in 1 seconds"
            raise error
        return StageOutcome("completed", "ok", {"step": cfg.step, **totals})

    async def no_wait(self, runner, node, iteration, failure):
        attempts.append(f"waited:{failure.kind}:{'retry in 1' in failure.raw}")

    monkeypatch.setattr(executor, "run_scicheck_step", step)
    monkeypatch.setattr(executor.RunExecutor, "_wait_for_quota", no_wait)
    monkeypatch.setattr(client.app.state.services.registry.__class__, "get", lambda self, name: None)
    body = {"name": "g", "nodes": [{"id": "a", "type": "scicheck", "label": "a", "position": {"x": 0, "y": 0}, "config": {"step": "prepare"}}],
            "edges": []}
    detail = wait(client, start(client, body), 60)
    assert detail["status"] == "completed", detail["error"]
    assert attempts == ["prepare", "waited:rate_limited:True", "prepare"]
    assert [r["status"] for r in runs_of(detail, "a")] == ["failed", "completed"]
    assert detail["calls"] == 2 and detail["tokens_in"] == 20 and detail["cost_usd"] == pytest.approx(0.02)

def test_a_resumed_round_still_knows_what_the_finished_stages_handed_on(client, monkeypatch, tmp_path):  # noqa: F811
    seen: dict = {"steps": [], "init": []}

    async def step(cfg, *, work, **kw):
        seen["steps"].append(cfg.step)
        obj = {"step": cfg.step}
        if cfg.step == "prepare":
            obj |= {"round": "05", "best_model": "scicheck:r04", "best_adapter": "C:/best/adapter"}
        return StageOutcome("completed", cfg.step, obj)

    async def train(cfg, **kw):
        seen["init"].append(cfg.init_adapter)
        if len(seen["init"]) == 1:
            return StageOutcome("paused", "stopped", {})
        return StageOutcome("completed", "t", {"gguf": "a.gguf"})

    monkeypatch.setattr(executor, "run_scicheck_step", step)
    monkeypatch.setattr(executor, "run_train", train)
    full = json.loads(TEMPLATE.read_text(encoding="utf-8"))
    keep = ["prepare", "rollout", "build_data", "train"]
    body = {"name": "g", "nodes": [n for n in full["nodes"] if n["id"] in keep],
            "edges": [{"id": f"e{i}", "source": a, "target": b, "type": "handoff", "config": {}}
                      for i, (a, b) in enumerate(zip(keep, keep[1:], strict=False))]}
    run_id = start(client, body)
    for _ in range(600):
        if client.get(f"/runs/{run_id}").json()["status"] == "paused":
            break
        time.sleep(0.02)
    assert client.get(f"/runs/{run_id}").json()["status"] == "paused"
    assert client.post(f"/runs/{run_id}/resume", json={}).status_code in (200, 202)
    detail = wait(client, run_id, 60)
    assert detail["status"] == "completed", detail["error"]
    assert seen["init"] == ["C:/best/adapter", "C:/best/adapter"] and seen["steps"] == ["prepare", "rollout", "build_data"]