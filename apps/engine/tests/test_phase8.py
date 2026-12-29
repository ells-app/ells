"""Phase 8: train / register / eval stage nodes. Everything external is a small fake program (a Python script run by
the test's own interpreter), so no GPU, no Ollama and no model is needed."""

import json
import os
import subprocess
import sys
import time

import httpx
import pytest
from conftest import edge, graph, session
from fastapi.testclient import TestClient
from test_runs import events_of, runs_of, start, wait

import agentloom.training.stages as stages
from agentloom.app import create_app
from agentloom.graph.schema import EvalConfig
from agentloom.graph.validate import validate_graph
from agentloom.graph.schema import GraphBody
from agentloom.runners.base import RunnerRegistry
from agentloom.runners.mock import MockRunner
from agentloom.training.stages import score_answer

# ------------------------------------------------------------------------------------------------ fakes

FAKE_TRAIN = r'''
import argparse, json, os, sys, time
from pathlib import Path
ap = argparse.ArgumentParser()
for a in ("--config", "--data", "--out", "--control-dir", "--init-adapter", "--model", "--max-steps"):
    ap.add_argument(a)
a = ap.parse_args()
out, ctl = Path(a.out), Path(a.control_dir)
Path(os.environ["FAKE_LOG"]).open("a").write(json.dumps({"argv": sys.argv[1:], "hf_home": os.environ.get("HF_HOME")}) + "\n")
ckpt = out / "checkpoints" / "checkpoint-2"
resumed = ckpt.exists()
if os.environ.get("FAKE_PID"):
    Path(os.environ["FAKE_PID"]).write_text(str(os.getpid()))
mode = os.environ.get("FAKE_MODE", "ok")
if mode == "fail":
    print("Traceback: boom in training", file=sys.stderr)
    sys.exit(1)
for step, loss in ((1, 2.5), (2, 1.75)):
    print("{'loss': %s, 'grad_norm': 0.5, 'epoch': %s}" % (loss, step / 4), flush=True)
if mode == "sleep":
    time.sleep(120)
if mode == "wait_stop" and not resumed:
    while not (ctl / "STOP").exists():
        time.sleep(0.05)
    ckpt.mkdir(parents=True)
    (ckpt / "trainer_state.json").write_text(json.dumps({"log_history": [{"step": 1, "loss": 2.5}, {"step": 2, "loss": 1.75}]}))
    sys.exit(3)
(out / "adapter").mkdir(parents=True, exist_ok=True)
(out / "adapter" / "adapter_model.safetensors").write_bytes(b"x")
if mode == "ok" or resumed:
    ckpt.mkdir(parents=True, exist_ok=True)
    (ckpt / "trainer_state.json").write_text(json.dumps({"log_history": [{"step": 1, "loss": 2.5}, {"step": 2, "loss": 1.75}, {"step": 2, "train_runtime": 1}]}))
sys.exit(0)
'''

FAKE_CONVERT = r'''
import argparse, json, os, sys
from pathlib import Path
ap = argparse.ArgumentParser()
for a in ("--config", "--adapter", "--out", "--base-dir"):
    ap.add_argument(a)
a = ap.parse_args()
Path(os.environ["FAKE_LOG"]).open("a").write(json.dumps({"convert": sys.argv[1:]}) + "\n")
Path(a.out).write_bytes(b"GGUF")
'''

FAKE_OLLAMA = r'''
import json, os, sys
from pathlib import Path
Path(os.environ["FAKE_LOG"]).open("a").write(json.dumps({"ollama": sys.argv[1:], "modelfile": Path(sys.argv[4]).read_text(encoding="utf-8")}) + "\n")
'''


class FakeOllamaRunner(MockRunner):
    """Name 'ollama': answers by model, so two models give different (known) scores."""

    name = "ollama"

    def __init__(self):
        self.calls: list[tuple[str, str]] = []
        self.unloaded: list[str] = []

    async def run(self, inp):
        from agentloom.runners.base import RunnerOutput

        self.calls.append((inp.model, inp.prompt))
        good = inp.model == "tuned:v1"
        return RunnerOutput(text=json.dumps({"has_error": good}), usage={"input_tokens": 3, "output_tokens": 4})

    async def unload(self, model):
        self.unloaded.append(model)


@pytest.fixture
def tools(tmp_path, monkeypatch):
    """The three fake programs plus the log they write; the stage code talks to a fake Ollama over HTTP."""
    t = tmp_path / "tools"
    t.mkdir()
    (t / "train.py").write_text(FAKE_TRAIN, encoding="utf-8")
    (t / "convert.py").write_text(FAKE_CONVERT, encoding="utf-8")
    (t / "ollama.py").write_text(FAKE_OLLAMA, encoding="utf-8")
    (t / "config.yaml").write_text("x: 1\n", encoding="utf-8")
    exe = t / ("ollama.bat" if os.name == "nt" else "ollama.sh")
    exe.write_text(f'@echo off\r\n"{sys.executable}" "{t / "ollama.py"}" %*\r\n' if os.name == "nt" else f'#!/bin/sh\n"{sys.executable}" "{t / "ollama.py"}" "$@"\n', encoding="utf-8")
    exe.chmod(0o755)
    log = tmp_path / "fake.log"
    monkeypatch.setenv("FAKE_LOG", str(log))
    http_calls: list[tuple[str, str]] = []
    state = {"loaded": [{"name": "qwen3:14b"}], "tags": [{"name": "tuned:v1"}]}

    def handler(request: httpx.Request) -> httpx.Response:
        http_calls.append((request.method, request.url.path))
        if request.url.path == "/api/ps":
            return httpx.Response(200, json={"models": state["loaded"]})
        if request.url.path == "/api/generate":
            body = json.loads(request.content)
            assert body["keep_alive"] == 0
            state["loaded"] = []
            return httpx.Response(200, json={})
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": state["tags"]})
        return httpx.Response(404)

    monkeypatch.setattr(stages, "ollama_client", lambda url, timeout: httpx.AsyncClient(
        base_url="http://fake", transport=httpx.MockTransport(handler), timeout=timeout))

    class T:
        dir, exe_path, log_path, calls = t, exe, log, http_calls

        @staticmethod
        def records() -> list[dict]:
            return [json.loads(x) for x in log.read_text(encoding="utf-8").splitlines()] if log.exists() else []

    return T


def stage_graph(tools, tmp_path, *, train_cfg=None, with_register=True, with_eval=True, items=4):
    ds = tmp_path / "items.jsonl"
    ds.write_text("\n".join(json.dumps({"q": f"item {i}"}) for i in range(items)) + "\n", encoding="utf-8")
    evalset = tmp_path / "evalset.jsonl"
    evalset.write_text("\n".join(json.dumps({"messages": [
        {"role": "system", "content": "sys"}, {"role": "user", "content": f"question {i}"},
        {"role": "assistant", "content": json.dumps({"has_error": True})}]}) for i in range(5)) + "\n", encoding="utf-8")
    nodes = [
        {"id": "ds", "type": "dataset", "label": "ds", "config": {"source": "jsonl", "path": str(ds)}},
        session("s", input_template="{{inputs.item}}", params={"mock_responses": ["answer"]}),
        {"id": "ex", "type": "export", "label": "ex", "config": {"name": "train", "source_node": "s"}},
        {"id": "tr", "type": "train", "label": "tr", "config": {
            "preset": "custom", "python": sys.executable, "train_script": str(tools.dir / "train.py"),
            "convert_script": str(tools.dir / "convert.py"), "config_file": str(tools.dir / "config.yaml"),
            "workdir": str(tools.dir), "hf_home": str(tools.dir / "hf"), **(train_cfg or {})}},
    ]
    edges = [edge("e1", "ds", "s", **{"as": "item"}), edge("e2", "s", "ex", **{"as": "x"}), edge("e3", "ex", "tr")]
    last = "tr"
    if with_register:
        nodes.append({"id": "rg", "type": "register", "label": "rg", "config": {
            "model_name": "tuned:v1", "base_model": "base:1", "ollama": str(tools.exe_path), "system": "be brief",
            "parameters": {"temperature": 0}}})
        edges.append(edge("e4", last, "rg"))
        last = "rg"
    if with_eval:
        nodes.append({"id": "ev", "type": "eval", "label": "ev", "config": {
            "baseline_model": "base:1", "path": str(evalset), "scorer": "json_field", "field": "has_error"}})
        edges.append(edge("e5", last, "ev"))
    return graph(nodes, edges)


@pytest.fixture
def engine_client(tmp_path):
    fake = FakeOllamaRunner()
    reg = RunnerRegistry()
    reg.register(MockRunner())
    reg.register(fake)
    app = create_app(tmp_path / "data", registry=reg)
    with TestClient(app) as c:
        c.fake = fake
        yield c
    app.state.services.engine.dispose()


# ------------------------------------------------------------------------------------------------ the pipeline


def test_stages_run_once_after_all_items_and_hand_results_on(engine_client, tools, tmp_path):
    c = engine_client
    run_id = start(c, stage_graph(tools, tmp_path))
    detail = wait(c, run_id, 60)
    assert detail["status"] == "completed", detail
    # the per-item nodes ran once per item, the stage nodes exactly once and outside every item
    assert len(runs_of(detail, "s")) == 4
    for node_id in ("tr", "rg", "ev"):
        rows = runs_of(detail, node_id)
        assert len(rows) == 1 and rows[0]["status"] == "completed" and rows[0]["item_index"] == -1

    train = runs_of(detail, "tr")[0]["output_json"]
    assert train["examples"] == 4 and train["steps"] == 2 and train["final_loss"] == 1.75
    assert train["loss"] == [[1.0, 2.5], [2.0, 1.75]]
    assert train["gguf"].endswith("adapter.gguf") and os.path.exists(train["gguf"])
    assert train["unloaded_models"] == ["qwen3:14b"]  # the GPU memory was freed before the training started
    assert ("POST", "/api/generate") in tools.calls

    fake_args = next(r for r in tools.records() if "argv" in r)
    argv = fake_args["argv"]
    assert argv[argv.index("--data") + 1].replace("\\", "/").endswith("/export/train.jsonl")
    assert os.path.basename(os.path.dirname(argv[argv.index("--control-dir") + 1])) == "tr"
    assert fake_args["hf_home"] == str(tools.dir / "hf")
    assert open(argv[argv.index("--data") + 1], encoding="utf-8").read().count("\n") == 4

    reg = runs_of(detail, "rg")[0]["output_json"]
    assert reg["model"] == "tuned:v1" and reg["base_model"] == "base:1"
    created = next(r for r in tools.records() if "ollama" in r)
    assert created["ollama"][:2] == ["create", "tuned:v1"]
    assert "FROM base:1" in created["modelfile"] and "ADAPTER " in created["modelfile"] and created["modelfile"].count("adapter.gguf") == 1
    assert 'SYSTEM """be brief"""' in created["modelfile"] and "PARAMETER temperature 0" in created["modelfile"]

    ev = runs_of(detail, "ev")[0]["output_json"]
    assert ev["baseline_model"] == "base:1" and ev["model"] == "tuned:v1"
    assert ev["n"] == 5 and ev["mean_baseline"] == 0.0 and ev["mean_model"] == 1.0 and ev["mean_diff"] == 1.0
    assert ev["verdict"] == "different" and any("표본" in w for w in ev["warnings"])
    rows = [json.loads(x) for x in open(ev["items_file"], encoding="utf-8").read().splitlines()]
    assert len(rows) == 10 and {r["model"] for r in rows} == {"base:1", "tuned:v1"}  # every call is on record
    assert rows[0]["prompt"] == "question 0" and "answer" in rows[0]
    assert c.fake.unloaded == ["base:1", "tuned:v1"]

    names = [e["type"] for e in events_of(c, run_id)]
    last_item = max(i for i, n in enumerate(names) if n == "item_finished")
    first_stage = next(i for i, n in enumerate(names) if n == "node_started" and i > last_item)
    assert first_stage > last_item and names[-1] == "run_finished"


def test_eval_without_an_eval_set_uses_the_training_data_and_says_so(engine_client, tools, tmp_path):
    body = stage_graph(tools, tmp_path)
    next(n for n in body["nodes"] if n["id"] == "ev")["config"].pop("path")
    next(n for n in body["nodes"] if n["id"] == "ev")["config"]["scorer"] = "exact"
    detail = wait(engine_client, start(engine_client, body), 60)
    assert detail["status"] == "completed", detail["error"]
    ev = runs_of(detail, "ev")[0]["output_json"]
    assert ev["data"].replace("\\", "/").endswith("/export/train.jsonl")
    assert any("학습에 쓴 데이터" in w for w in ev["warnings"])


def test_a_failed_training_fails_the_run_with_the_log_tail(engine_client, tools, tmp_path, monkeypatch):
    monkeypatch.setenv("FAKE_MODE", "fail")
    detail = wait(engine_client, start(engine_client, stage_graph(tools, tmp_path)), 60)
    assert detail["status"] == "failed" and "종료 코드 1" in detail["error"] and "boom in training" in detail["error"]
    assert runs_of(detail, "tr")[0]["status"] == "failed" and runs_of(detail, "rg") == []


def test_skip_stages_leaves_the_stage_nodes_out(engine_client, tools, tmp_path):
    """Experiments run a graph over and over: they must not train every time."""
    detail = wait(engine_client, start(engine_client, stage_graph(tools, tmp_path), skip_stages=True), 60)
    assert detail["status"] == "completed" and runs_of(detail, "tr") == [] and tools.records() == []


# ------------------------------------------------------------------------------------------------ pause / cancel


def wait_for(cond, timeout=30.0):
    end = time.time() + timeout
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.05)
    return False


def test_pause_stops_the_training_at_a_checkpoint_and_resume_continues_it(engine_client, tools, tmp_path, monkeypatch):
    c = engine_client
    monkeypatch.setenv("FAKE_MODE", "wait_stop")
    run_id = start(c, stage_graph(tools, tmp_path, with_eval=False))
    assert wait_for(lambda: any(r["node_id"] == "tr" and r["status"] == "running" for r in c.get(f"/runs/{run_id}").json()["node_runs"]))
    assert wait_for(lambda: len(tools.records()) >= 1)  # the training process is up
    assert c.post(f"/runs/{run_id}/pause").status_code == 200
    assert wait_for(lambda: c.get(f"/runs/{run_id}").json()["status"] == "paused")
    detail = c.get(f"/runs/{run_id}").json()
    assert runs_of(detail, "tr")[0]["status"] == "interrupted"
    assert runs_of(detail, "rg") == [] and "일시정지" in detail["paused_reason"]
    out = tmp_path / "data" / "runs" / run_id / "train" / "tr" / "out"
    assert (out / "checkpoints" / "checkpoint-2").exists()  # what a stopped training leaves behind
    assert not (tmp_path / "data" / "runs" / run_id / "train" / "tr" / "control" / "STOP").exists()

    assert c.post(f"/runs/{run_id}/resume", json={}).status_code == 200
    detail = wait(c, run_id, 60)
    assert detail["status"] == "completed"
    assert [r["status"] for r in runs_of(detail, "tr")] == ["interrupted", "completed"]
    assert len(runs_of(detail, "s")) == 4  # the items were not run again
    assert runs_of(detail, "rg")[0]["status"] == "completed"
    assert sum(1 for r in tools.records() if "argv" in r) == 2  # the same command ran again and continued


def _alive(pid: int) -> bool:
    if os.name == "nt":
        out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, text=True).stdout
        return str(pid) in out
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def test_cancel_kills_the_training_process(engine_client, tools, tmp_path, monkeypatch):
    c = engine_client
    pid_file = tmp_path / "pid.txt"
    monkeypatch.setenv("FAKE_MODE", "sleep")
    monkeypatch.setenv("FAKE_PID", str(pid_file))
    run_id = start(c, stage_graph(tools, tmp_path))
    assert wait_for(lambda: pid_file.exists() and pid_file.read_text().strip().isdigit())
    pid = int(pid_file.read_text())
    assert _alive(pid)
    assert c.post(f"/runs/{run_id}/cancel").status_code == 200
    assert wait_for(lambda: not _alive(pid), 15)  # the process (and with it its GPU memory) is gone
    detail = c.get(f"/runs/{run_id}").json()
    assert detail["status"] == "cancelled" and runs_of(detail, "tr")[0]["status"] == "cancelled"


# ------------------------------------------------------------------------------------------------ pieces


def check(nodes, edges):
    return validate_graph(GraphBody.model_validate(graph(nodes, edges)))


def msgs(issues, level):
    return [i.message for i in issues if i.level == level]


def test_validation_of_stage_nodes():
    ex = {"id": "ex", "type": "export", "label": "ex", "config": {"name": "x"}}
    tr = {"id": "tr", "type": "train", "label": "tr", "config": {"preset": "custom"}}
    rg = {"id": "rg", "type": "register", "label": "rg", "config": {"model_name": "bad name!", "base_model": ""}}
    ev = {"id": "ev", "type": "eval", "label": "ev", "config": {"scorer": "json_field"}}
    issues = check([session("s"), ex, tr, rg, ev], [edge("a", "ex", "tr"), edge("b", "tr", "rg"), edge("c", "rg", "ev"), edge("d", "s", "ex")])
    errs = " | ".join(msgs(issues, "error"))
    assert "학습 스크립트" in errs and "모델 이름에는" in errs and "기반 모델" in errs and "비교할 필드" in errs
    # stages do not take input from a session, do not lead back to per-item nodes and cannot sit in a loop
    issues = check([session("s"), session("t"), {"id": "tr", "type": "train", "label": "tr", "config": {}}],
                   [edge("a", "s", "tr"), edge("b", "tr", "t"), edge("c", "tr", "tr", "loop", max_iterations=2)])
    errs = msgs(issues, "error")
    assert any("앞 학습 단계에서만" in m for m in errs) and any("뒤에는 학습, 모델 등록, 평가" in m for m in errs) and any("되돌아가는 선을 가질 수 없습니다" in m for m in errs)
    # a clean chain is only warned about missing data / models
    ok = check([session("s"), ex, {"id": "tr", "type": "train", "label": "tr", "config": {}},
                {"id": "rg", "type": "register", "label": "rg", "config": {"model_name": "m:v1", "base_model": "b"}},
                {"id": "ev", "type": "eval", "label": "ev", "config": {"baseline_model": "b", "field": "k"}}],
               [edge("d", "s", "ex"), edge("a", "ex", "tr"), edge("b", "tr", "rg"), edge("c", "rg", "ev")])
    assert msgs(ok, "error") == [] and any("학습에 쓴 데이터" in m for m in msgs(ok, "warning"))


def test_scorers():
    cfg = EvalConfig(scorer="json_field", field="has_error")
    ref = '{"has_error": true, "findings": [{"a": 1}]}'
    assert score_answer(cfg, 'ok: ```json\n{"has_error": true, "findings": []}\n```', ref) == 1.0
    assert score_answer(cfg, '<think>hmm {"has_error": false}</think>{"has_error": true}', ref) == 1.0
    assert score_answer(cfg, '{"has_error": false}', ref) == 0.0 and score_answer(cfg, "not json", ref) == 0.0
    assert score_answer(EvalConfig(scorer="json_equal"), '{"findings": [{"a": 1}], "has_error": true}', ref) == 1.0
    assert score_answer(EvalConfig(scorer="json_equal"), '{"has_error": true}', ref) == 0.0
    assert score_answer(EvalConfig(scorer="exact"), "  same ", "same") == 1.0


def test_register_reports_a_missing_program_and_a_model_that_did_not_show_up(engine_client, tools, tmp_path):
    body = stage_graph(tools, tmp_path, with_eval=False)
    next(n for n in body["nodes"] if n["id"] == "rg")["config"]["ollama"] = str(tools.dir / "no-such-ollama")
    detail = wait(engine_client, start(engine_client, body), 60)
    assert detail["status"] == "failed" and "프로그램을 찾을 수 없습니다" in detail["error"]
    body = stage_graph(tools, tmp_path, with_eval=False)
    next(n for n in body["nodes"] if n["id"] == "rg")["config"]["model_name"] = "other:v9"  # Ollama's list will not have it
    detail = wait(engine_client, start(engine_client, body), 60)
    assert detail["status"] == "failed" and "목록에 other:v9" in detail["error"]


def test_scicheck_preset_points_at_the_distillation_project(monkeypatch, tmp_path):
    from agentloom.graph.schema import TrainConfig
    from agentloom.training import presets
    from agentloom.training.presets import resolve_train

    monkeypatch.setitem(presets._chosen, "project", str(tmp_path / "scicheck-distill"))
    r = resolve_train(TrainConfig())
    assert r.python.replace("\\", "/").endswith("scicheck-distill/.venv-train290/Scripts/python.exe")
    assert r.train_script.replace("\\", "/").endswith("scicheck-distill/train/train_sft.py")
    assert r.convert_script.replace("\\", "/").endswith("train/export_adapter.py")
    assert r.config_file.replace("\\", "/").endswith("config/config.yaml") and r.env["PYTHONUTF8"] == "1"
    assert r.vcvars.endswith("vcvars64.bat") and r.ze_path.replace("\\", "/").endswith("tools/level-zero/sdk")
    assert r.hf_home.replace("\\", "/").endswith("models/hf_cache")
    custom = resolve_train(TrainConfig(preset="custom", python="py", train_script="t.py", workdir="C:/w"))
    assert custom.vcvars == "" and custom.train_script.replace("\\", "/") == "C:/w/t.py"



def test_token_f1_scores_shared_words():
    cfg = EvalConfig(scorer="token_f1")
    assert score_answer(cfg, "the cat sat", "the cat sat") == 1.0
    assert score_answer(cfg, "dog", "the cat sat") == 0.0
    assert round(score_answer(cfg, "the cat ran", "the cat sat"), 3) == round(2 * (2 / 3) * (2 / 3) / (4 / 3), 3)
    assert score_answer(cfg, "<think>x</think>한국어 문장 입니다", "한국어 문장 입니다") == 1.0  # reasoning is not part of the answer
    assert score_answer(cfg, "", "") == 1.0 and score_answer(cfg, "", "x") == 0.0


def test_the_train_eval_template_is_a_valid_graph(client):
    templates = {t["id"]: t for t in client.get("/templates").json()}
    t = templates["distill-train-eval"]
    assert t["node_count"] == 10 and t["edge_count"] == 14
    assert [n["type"] for n in t["graph"]["nodes"][-3:]] == ["train", "register", "eval"]
    issues = client.post("/validate", json=t["graph"]).json()
    assert [i["message"] for i in issues if i["level"] == "error"] == []
    assert any("평가 세트" in i["message"] for i in issues if i["level"] == "warning")  # it asks for an evaluation set