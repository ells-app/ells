"""Phase 9: the scicheck-dev evaluation preset, the scicheck-f1 scorer and the promotion rule.

The definitions are a port by reading of the scicheck-distill project. The tests that compare the port with the original
read its source text and run it in a private namespace (nothing is imported from, or written to, that folder); they are
skipped when the project is not on this PC. Everything else works on a small fake project in a temporary folder."""

import hashlib
import json
import random
from pathlib import Path

import pytest
from conftest import edge, graph
from fastapi.testclient import TestClient
from test_runs import runs_of, start, wait

import agentloom.training.stages as stages
from agentloom.app import create_app
from agentloom.graph.schema import EvalConfig, GraphBody, PromoteConfig
from agentloom.graph.validate import validate_graph
from agentloom.runners.base import RunnerError, RunnerOutput, RunnerRegistry
from agentloom.runners.mock import MockRunner
from agentloom.training import scicheck as sc
from agentloom.training.stages import StageError, promotion_condition, run_promote

ROOT = Path.home() / "scicheck-distill"  # the comparisons with the original run only where it is
HAVE_ORIGINAL = (ROOT / "orchestrator" / "scoring.py").is_file() and (ROOT / "data" / "items" / "dev.jsonl").is_file()
needs_original = pytest.mark.skipif(not HAVE_ORIGINAL, reason="scicheck-distill is not on this PC")


def load_original():
    """scoring.py of scicheck-distill executed from its source text (no import: no __pycache__ is written there)."""
    ns: dict = {"__name__": "scicheck_scoring_original"}
    exec(compile((ROOT / "orchestrator" / "scoring.py").read_text(encoding="utf-8"), "scoring.py", "exec"), ns)  # noqa: S102
    return ns


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines() if x.strip()]


# ------------------------------------------------------------------------------------------ the port equals the original


@needs_original
def test_constants_and_schema_are_the_originals():
    o = load_original()
    assert sc.ERROR_TYPES == o["ERROR_TYPES"]
    assert sc.STUDENT_SCHEMA == o["STUDENT_SCHEMA"]


def _perturbed_outputs(items: list[dict], seed: int) -> list:
    """For each item a student output of a different kind: right, empty, wrong type, wrong place, noisy, invalid."""
    r = random.Random(seed)
    spans = [e["span"] for i in items for e in i.get("errors", [])]
    outs: list = []
    for it in items:
        gold = it.get("errors", []) if it.get("has_error") else []
        kind = r.randrange(8)
        if kind == 0:  # the right answer
            outs.append({"has_error": bool(gold), "findings": [{"type": e["type"], "quote": e["span"], "reason": "r", "fix": "f"} for e in gold]})
        elif kind == 1:  # nothing found
            outs.append({"has_error": False, "findings": []})
        elif kind == 2:  # right place, wrong type
            outs.append({"has_error": True, "findings": [{"type": r.choice(sc.ERROR_TYPES), "quote": e["span"], "reason": "r"} for e in gold] or
                         [{"type": "E1", "quote": "정상 문단의 일부", "reason": "r"}]})
        elif kind == 3:  # a span of another item, partly cut
            s = r.choice(spans)
            outs.append({"has_error": True, "findings": [{"type": r.choice(sc.ERROR_TYPES), "quote": s[: max(2, len(s) // 2)], "reason": "r"}]})
        elif kind == 4:  # several findings, two on the same place
            f = [{"type": e["type"], "quote": e["span"], "reason": "r"} for e in gold]
            outs.append({"has_error": True, "findings": f + f[:1] + [{"type": "E6", "quote": r.choice(spans), "reason": "r"}]})
        elif kind == 5:  # not an output
            outs.append(r.choice([None, "not json", [], {"has_error": "yes", "findings": []}, {"has_error": True}]))
        elif kind == 6:  # a finding that breaks the schema (type outside E1..E7 / quote missing)
            outs.append({"has_error": True, "findings": [{"type": "E9", "quote": "x", "reason": "r"}]})
        else:  # has_error says false but findings are given
            outs.append({"has_error": False, "findings": [{"type": e["type"], "quote": e["span"], "reason": "r"} for e in gold][:2]})
    return outs


@needs_original
def test_scoring_matches_the_original_on_the_real_dev_items():
    o = load_original()
    items = read_jsonl(ROOT / "data" / "items" / "dev.jsonl")
    assert len(items) > 50
    for seed in range(3):  # three different sets of "student outputs" over all items
        outs = _perturbed_outputs(items, seed)
        mine = [sc.score_item(json.loads(json.dumps(i)), out) for i, out in zip(items, outs)]
        theirs = [o["score_item"](json.loads(json.dumps(i)), out) for i, out in zip(items, outs)]
        assert mine == theirs
        assert sc.aggregate(mine) == o["aggregate"](theirs)


@needs_original
def test_span_match_and_validation_match_the_original():
    o = load_original()
    items = read_jsonl(ROOT / "data" / "items" / "dev.jsonl")
    spans = [e["span"] for i in items for e in i.get("errors", [])]
    r = random.Random(7)
    pairs = [(r.choice(spans), r.choice(spans)) for _ in range(300)] + [(s, s) for s in spans] + [(s[:3], s) for s in spans] + [("", "x"), ("x", ""), ("1", "12")]
    for a, b in pairs:
        assert sc.span_match(a, b) == o["span_match"](a, b)
    for v in [None, {}, {"has_error": True, "findings": []}, {"has_error": 1, "findings": []}, {"has_error": True, "findings": [{"type": "E1", "quote": 3}]},
              {"has_error": False, "findings": [{"type": "E7", "quote": "q"}]}]:
        assert sc.validate_output(v) == o["validate_output"](v)


@needs_original
def test_the_scores_of_round_0_are_reproduced_from_the_recorded_outputs():
    """scicheck recorded what the student answered on the dev set in round 0 and the metrics it computed (CHANGELOG: f1 0.3100 → 0.3496,
    false-alarm rate 0.250 → 0.385). Scoring the recorded answers with this port must give exactly those metrics."""
    items = read_jsonl(ROOT / "data" / "items" / "dev.jsonl")
    for answers, expected in (("baseline_dev.jsonl", "baseline_dev_metrics.json"), ("dev_eval.jsonl", "dev_metrics.json")):
        rec = {r["item_id"]: r["output"] for r in read_jsonl(ROOT / "runs" / "round_00" / answers)}
        want = json.loads((ROOT / "runs" / "round_00" / expected).read_text(encoding="utf-8"))
        got = sc.aggregate([sc.score_item(json.loads(json.dumps(i)), rec.get(i["item_id"])) for i in items])
        for k, v in got.items():
            assert v == want[k], (answers, k, v, want[k])


# ------------------------------------------------------------------------------------------ the promotion rule


def m(f1, fp):
    return {"f1_strict": f1, "clean_fp_rate": fp}


def test_round_0_is_not_promoted_under_either_rule():
    cand, best = m(0.3496, 0.3846), m(0.3100, 0.2500)  # a higher score with many more false alarms
    d = sc.promotion(cand, best)
    assert d["promote"] is False and d["gain_ok"] is True and d["fp_ok"] is False and d["fp_delta"] == 0.1346
    assert sc.promotion(cand, best, big_gain=0.10, big_fp_slack=0.15)["promote"] is False  # gain +0.04 is not a big gain


def test_a_big_gain_relaxes_the_false_alarm_limit_only_when_asked():
    cand, best = m(0.4405, 0.3654), m(0.3100, 0.2500)  # a big gain with many more false alarms
    assert sc.promotion(cand, best)["promote"] is False
    d = sc.promotion(cand, best, big_gain=0.10, big_fp_slack=0.15)
    assert d["promote"] is True and d["relaxed"] is True and d["fp_slack_used"] == 0.15


def test_the_limits_are_inclusive_despite_float_noise():
    assert sc.promotion(m(0.3200, 0.3000), m(0.3100, 0.2500))["promote"] is True  # +0.01 and +0.05 exactly (0.3200-0.3100 = 0.010000000000000009)
    assert sc.promotion(m(0.3199, 0.2500), m(0.3100, 0.2500))["promote"] is False  # +0.0099
    assert sc.promotion(m(0.40, 0.3001), m(0.3100, 0.2500))["promote"] is False  # false alarms +0.0501
    assert sc.promotion(m(0.30, 0.10), m(0.3100, 0.2500))["promote"] is False  # fewer false alarms but a lower score


def test_the_rule_as_a_graph_condition_agrees_with_the_node(tmp_path):
    from agentloom.graph.condition import evaluate, parse_condition

    plain = {"metric": "f1_strict", "min_delta": 0.01, "fp_metric": "clean_fp_rate", "fp_slack": 0.05}
    cond = promotion_condition(plain)
    assert cond == "delta.f1_strict >= 0.01 and delta.clean_fp_rate <= 0.05"
    big = promotion_condition({**plain, "big_gain": 0.10, "big_fp_slack": 0.15})
    assert big == cond + " or delta.f1_strict >= 0.1 and delta.clean_fp_rate <= 0.15"
    r = random.Random(3)
    for _ in range(300):
        best = m(round(r.uniform(0.1, 0.8), 4), round(r.uniform(0, 0.6), 4))
        cand = m(round(r.uniform(0.1, 0.8), 4), round(r.uniform(0, 0.6), 4))
        delta = {k: round(cand[k] - best[k], 4) for k in best}  # what the eval node writes
        for c, kw in ((cond, {}), (big, {"big_gain": 0.10, "big_fp_slack": 0.15})):
            assert evaluate(parse_condition(c), {"delta": delta}) == sc.promotion(cand, best, **kw)["promote"], (cand, best)


def test_run_promote_reports_the_decision_and_the_reasons():
    rule = PromoteConfig(preset="custom", metric="f1_strict", min_delta=0.01, fp_metric="clean_fp_rate", fp_slack=0.05)
    ev = {"model": "scicheck:r00", "baseline_model": "qwen3:14b", "metrics": {"baseline": {**m(0.3100, 0.2500)}, "model": {**m(0.3496, 0.3846)}}}
    out = run_promote(rule, ev)
    assert out.obj["promote"] is False and out.obj["best_model"] == "qwen3:14b" and out.obj["model"] == "scicheck:r00"
    assert out.text.startswith("미승격(롤백)") and "초과" in out.obj["reasons"][1] and out.obj["gain"] == 0.0396
    ev["metrics"]["model"] = m(0.40, 0.30)
    assert run_promote(rule, ev).obj["best_model"] == "scicheck:r00"
    with pytest.raises(StageError):
        run_promote(rule, {"model": "x"})
    with pytest.raises(StageError):
        run_promote(rule.model_copy(update={"metric": "nope"}), ev)


# ------------------------------------------------------------------------------------------ statistics


def _scores(pairs):
    items = [{"item_id": f"i{k}", "has_error": bool(g), "errors": [{"type": "E1", "span": f"span number {k}"}] if g else []} for k, (g, _) in enumerate(pairs)]
    outs = [{"has_error": bool(a), "findings": [{"type": "E1", "quote": f"span number {k}" if g else "something", "reason": "r"}] if a else []}
            for k, (g, a) in enumerate(pairs)]
    return [sc.score_item(i, o) for i, o in zip(items, outs)]


def test_paired_bootstrap_is_deterministic_and_finds_a_clear_difference():
    good = _scores([(1, 1)] * 30 + [(0, 0)] * 30)
    bad = _scores([(1, 0)] * 30 + [(0, 1)] * 30)
    a = sc.paired_bootstrap(bad, good, seed=5, n_boot=2000)
    assert a == sc.paired_bootstrap(bad, good, seed=5, n_boot=2000)
    assert a["f1_strict"][0] > 0.5 and a["clean_fp_rate"][1] < -0.5
    same = sc.paired_bootstrap(good, good, seed=5, n_boot=500)
    assert same["f1_strict"] == [0.0, 0.0] and same["clean_fp_rate"] == [0.0, 0.0]
    assert sc.paired_bootstrap([], [], seed=1) == {}


# ------------------------------------------------------------------------------------------ the frozen dev set


def make_project(root: Path, *, n_clean=3, n_err=3, leak=False, sha_ok=True) -> Path:
    items = []
    for k in range(n_err):
        items.append({"item_id": f"d{k}#e", "doc_id": f"doc{k}", "text": f"문단 {k} 의 값은 {k}.5 입니다", "has_error": True,
                      "errors": [{"type": "E2", "span": f"값은 {k}.5", "explanation": "x"}]})
    for k in range(n_clean):
        items.append({"item_id": f"d{k}#c", "doc_id": f"doc{k}", "text": f"정상 문단 {k}", "has_error": False, "errors": []})
    (root / "data" / "items").mkdir(parents=True)
    (root / "prompts").mkdir()
    (root / "config").mkdir()
    dev = root / "data" / "items" / "dev.jsonl"
    dev.write_text("\n".join(json.dumps(i, ensure_ascii=False) for i in items) + "\n", encoding="utf-8")
    docs = sorted({i["doc_id"] for i in items})
    (root / "data" / "splits.json").write_text(json.dumps({"dev": docs + (["x"] if False else []), "test": ["t1"], "train": ["tr1"] + (["leak"] if leak else [])}), encoding="utf-8")
    if leak:
        items[0]["doc_id"] = "leak"
        dev.write_text("\n".join(json.dumps(i, ensure_ascii=False) for i in items) + "\n", encoding="utf-8")
    sha = hashlib.sha256(dev.read_bytes()).hexdigest()
    (root / "state.json").write_text(json.dumps({"evalset_sha256": {"dev": sha if sha_ok else "0" * 64}}), encoding="utf-8")
    (root / "prompts" / "student_system.md").write_text("  당신은 검토자입니다.\n", encoding="utf-8")
    (root / "config" / "config.yaml").write_text(
        "project:\n  name: x\n  seed: 99\n\nstudent:\n  num_ctx: 2048\n  temperature: 0.3\n  think: false\n  max_new_tokens: 77\n  request_timeout_sec: 123\n\nrounds:\n  promote_metric: f1_strict\n  promote_min_delta: 0.01\n  promote_fp_slack: 0.05   # x\n  promote_big_gain: 0.10\n  promote_fp_slack_big: 0.15\n\ndata:\n  num_ctx: 1\n",
        encoding="utf-8")
    return root


def test_load_dev_reads_the_frozen_split_and_scicheck_settings(tmp_path):
    root = make_project(tmp_path / "sci")
    before = {p: p.read_bytes() for p in root.rglob("*") if p.is_file()}
    dev = sc.load_dev(root)
    assert len(dev.items) == 6 and dev.info["clean_items"] == 3 and dev.info["sha256"] == dev.info["frozen_sha256"]
    assert dev.system == "당신은 검토자입니다."  # stripped, as scicheck does
    assert dev.settings == {"num_ctx": 2048, "temperature": 0.3, "max_new_tokens": 77, "think": False, "request_timeout_sec": 123, "seed": 99}
    assert len(sc.load_dev(root, limit=2).items) == 2
    assert {p: p.read_bytes() for p in root.rglob("*") if p.is_file()} == before  # read only


def test_load_dev_refuses_a_set_that_is_not_the_frozen_dev_split(tmp_path):
    with pytest.raises(sc.SciCheckError, match="dev 가 아닌 논문"):
        sc.load_dev(make_project(tmp_path / "a", leak=True))
    with pytest.raises(sc.SciCheckError, match="동결"):
        sc.load_dev(make_project(tmp_path / "b", sha_ok=False))
    with pytest.raises(sc.SciCheckError, match="찾을 수 없"):
        sc.load_dev(tmp_path / "nothing")


@needs_original
def test_the_real_dev_set_passes_the_freeze_check_and_has_the_published_size():
    dev = sc.load_dev(ROOT)
    assert dev.info["items_total"] == 105 and dev.info["sha256"] == dev.info["frozen_sha256"]
    assert dev.settings["seed"] == 20261030 and dev.settings["num_ctx"] == 4096 and dev.settings["max_new_tokens"] == 1024
    assert dev.settings["temperature"] == 0.2 and dev.settings["think"] is False


# ------------------------------------------------------------------------------------------ the eval node end to end


class StudentRunner(MockRunner):
    """An 'ollama' that answers like two students: `good` finds every error and is quiet on clean paragraphs, `noisy` reports
    something everywhere. One item of `noisy` is a reply that breaks the schema, one never arrives (timeout)."""

    name = "ollama"

    def __init__(self):
        self.calls: list = []
        self.unloaded: list[str] = []

    async def run(self, inp):
        self.calls.append(inp)
        text = inp.prompt
        if inp.model == "good":
            findings = [{"type": "E2", "quote": text[text.index("값은"):text.index(" 입니다")], "reason": "r"}] if "값은" in text else []
            return RunnerOutput(text=json.dumps({"has_error": bool(findings), "findings": findings}, ensure_ascii=False))
        if "문단 1" in text and "값은" in text:
            raise RunnerError("timeout", "too slow")
        if "정상 문단 2" in text:
            raise RunnerError("bad_output", "schema", raw={"message": {"content": '{"has_error": true, "findings": [{"type": "E9", "quote": "x"}]}'}})
        return RunnerOutput(text=json.dumps({"has_error": True, "findings": [{"type": "E1", "quote": "엉뚱한 곳", "reason": "r"}]}, ensure_ascii=False))

    async def unload(self, model):
        self.unloaded.append(model)


@pytest.fixture
def client(tmp_path, monkeypatch):
    root = make_project(tmp_path / "sci")
    monkeypatch.setattr(stages, "SCICHECK_ROOT", root)
    runner = StudentRunner()
    reg = RunnerRegistry()
    reg.register(MockRunner())
    reg.register(runner)
    app = create_app(tmp_path / "data", registry=reg)
    with TestClient(app) as c:
        c.runner, c.root = runner, root
        yield c
    app.state.services.engine.dispose()


def eval_graph(**cfg):
    ev = {"id": "ev", "type": "eval", "label": "평가", "config": {"preset": "scicheck-dev", "scorer": "scicheck-f1", "baseline_model": "noisy", "model": "good", **cfg}}
    pr = {"id": "pr", "type": "promote", "label": "승격", "config": {}}
    # what only a promoted model gets: a second look on two items (any stage would do; this one needs no external program)
    after = {"id": "rg", "type": "eval", "label": "다시 보기", "config": {**ev["config"], "limit": 2}}
    return graph([ev, pr, after], [edge("e1", "ev", "pr"), edge("e2", "pr", "rg", condition="promote == true")])


def test_an_eval_only_graph_runs_and_scores_like_scicheck(client):
    c = client
    run_id = start(c, eval_graph())
    detail = wait(c, run_id, 60)
    assert detail["status"] == "completed", detail["error"]
    ev = runs_of(detail, "ev")[0]["output_json"]
    assert ev["scorer"] == "scicheck-f1" and ev["n"] == 6
    base, new = ev["metrics"]["baseline"], ev["metrics"]["model"]
    assert new["f1_strict"] == 1.0 and new["clean_fp_rate"] == 0.0 and new["json_valid_rate"] == 1.0 and new["recall_by_type"] == {"E2": 1.0}
    # 'noisy': 3 reports on error items are wrong places (one never arrived), clean items: 2 false alarms + 1 invalid reply
    assert base["f1_strict"] == 0.0 and base["clean_fp_rate"] == round(2 / 3, 4) and base["json_valid_rate"] == round(4 / 6, 4)
    assert ev["delta"]["f1_strict"] == 1.0 and ev["delta"]["clean_fp_rate"] == round(-2 / 3, 4)
    assert ev["ci_low"] is not None and ev["verdict"] in ("different", "no_difference")
    assert any("출력 없음" in w for w in ev["warnings"]) and any("오류 없는 문단이 3개" in w for w in ev["warnings"])
    assert ev["dev"]["sha256"] == ev["dev"]["frozen_sha256"]
    # scicheck's own settings were used for every call
    first = c.runner.calls[0]
    assert first.params["temperature"] == 0.3 and first.params["seed"] == 99 and first.params["num_ctx"] == 2048 and first.params["num_predict"] == 77
    assert first.params["think"] is False and first.timeout_s == 123 and first.system == "당신은 검토자입니다."
    assert first.output_format == "json" and first.output_schema == sc.STUDENT_SCHEMA and first.prompt == "문단 0 의 값은 0.5 입니다"
    assert c.runner.unloaded[:2] == ["noisy", "good"]  # one model at a time: the first leaves memory before the second is asked
    rows = [json.loads(x) for x in open(ev["items_file"], encoding="utf-8").read().splitlines()]
    assert len(rows) == 12 and {r["model"] for r in rows} == {"noisy", "good"}  # every call is on record


def test_the_promotion_node_decides_and_its_result_gates_the_next_stage(client):
    c = client
    detail = wait(c, start(c, eval_graph()), 60)
    pr = runs_of(detail, "pr")[0]["output_json"]
    assert pr["promote"] is True and pr["best_model"] == "good" and pr["condition"].startswith("delta.f1_strict >= 0.01")
    assert runs_of(detail, "rg")[0]["status"] == "completed" and runs_of(detail, "rg")[0]["output_json"]["n"] == 2  # promote == true opened the way
    # the other way round the candidate is worse: not promoted, and the stage behind the condition is skipped, not failed
    detail = wait(c, start(c, eval_graph(baseline_model="good", model="noisy")), 60)
    assert detail["status"] == "completed", detail
    assert runs_of(detail, "pr")[0]["output_json"]["promote"] is False
    assert [r["status"] for r in runs_of(detail, "rg")] == ["skipped"]


def test_an_interrupted_evaluation_goes_on_where_it_stopped(client, tmp_path):
    """The answers already on file are not asked for again, and the result is the same as of an uninterrupted run."""
    import asyncio

    cfg = EvalConfig(preset="scicheck-dev", scorer="scicheck-f1", baseline_model="noisy", model="good")
    reg = RunnerRegistry()
    reg.register(client.runner)
    out_file = tmp_path / "ev.jsonl"

    def run():
        return asyncio.run(stages.run_eval(cfg, registry=reg, data=Path("."), baseline="noisy", model="good", out_file=out_file,
                                           work_dir=tmp_path / "w", progress=lambda s: None, warnings=[]))

    first = run()
    asked = len(client.runner.calls)
    assert asked == 12  # (a stage graph of its own: noisy and good over six items)
    lines = out_file.read_text(encoding="utf-8").splitlines()
    out_file.write_text("\n".join(lines[:7]) + "\n", encoding="utf-8")  # the run died after 7 answers
    again = run()
    assert len(client.runner.calls) == asked + 5  # only the missing five were asked
    assert again.obj["metrics"] == first.obj["metrics"] and again.obj["delta"] == first.obj["delta"]
    assert len(out_file.read_text(encoding="utf-8").splitlines()) == 12

def test_limit_marks_the_numbers_as_not_comparable(client):
    detail = wait(client, start(client, eval_graph(limit=2)), 60)
    ev = runs_of(detail, "ev")[0]["output_json"]
    assert ev["n"] == 2 and any("제한" in w for w in ev["warnings"])


def test_scicheck_f1_needs_the_preset_and_promote_needs_an_eval_before_it():
    def issues(nodes, edges=()):
        return [(i.level, i.message) for i in validate_graph(GraphBody.model_validate(graph(nodes, list(edges))))]

    bad = issues([{"id": "ev", "type": "eval", "label": "e", "config": {"scorer": "scicheck-f1", "baseline_model": "a", "model": "b", "path": "x.jsonl"}}])
    assert any(lv == "error" and "scicheck-dev" in msg for lv, msg in bad)
    ok = issues([{"id": "ev", "type": "eval", "label": "e", "config": {"preset": "scicheck-dev", "scorer": "scicheck-f1", "baseline_model": "a", "model": "b"}},
                 {"id": "pr", "type": "promote", "label": "p", "config": {}}], [edge("e1", "ev", "pr")])
    assert [m for lv, m in ok if lv == "error"] == []
    alone = issues([{"id": "pr", "type": "promote", "label": "p", "config": {}}])
    assert any(lv == "error" and "평가 바로 뒤" in msg for lv, msg in alone)
    half = issues([{"id": "ev", "type": "eval", "label": "e", "config": {"preset": "scicheck-dev", "baseline_model": "a", "model": "b"}},
                   {"id": "pr", "type": "promote", "label": "p", "config": {"preset": "custom", "big_gain": 0.1}}], [edge("e1", "ev", "pr")])
    assert any(lv == "error" and "큰 개선 기준" in msg for lv, msg in half)
    plain = issues([{"id": "ev", "type": "eval", "label": "e", "config": {"baseline_model": "a", "model": "b", "path": "x", "scorer": "token_f1"}},
                    {"id": "pr", "type": "promote", "label": "p", "config": {}}], [edge("e1", "ev", "pr")])
    assert any(lv == "error" and "scicheck-f1" in msg for lv, msg in plain)


def test_run_eval_refuses_scicheck_f1_without_the_preset():
    import asyncio

    cfg = EvalConfig(scorer="scicheck-f1", baseline_model="a", model="b")
    with pytest.raises(StageError, match="scicheck-dev"):
        asyncio.run(stages.run_eval(cfg, registry=RunnerRegistry(), data=Path("x"), baseline="a", model="b", out_file=Path("o"), work_dir=Path("w"),
                                    progress=lambda s: None, warnings=[]))


def test_the_scicheck_eval_template_is_a_valid_graph(client):
    templates = {t["id"]: t for t in client.get("/templates").json()}
    t = templates["scicheck-eval"]
    assert [n["type"] for n in t["graph"]["nodes"]] == ["eval", "promote"]
    cfg = t["graph"]["nodes"][0]["config"]
    assert cfg["preset"] == "scicheck-dev" and cfg["scorer"] == "scicheck-f1" and cfg["baseline_model"] == "qwen3:14b" and cfg["model"] == "my-model:latest"
    assert t["graph"]["nodes"][1]["config"] == {"preset": "scicheck"}  # no numbers in the template: they come from scicheck's config
    issues = client.post("/validate", json=t["graph"]).json()
    assert [i["message"] for i in issues if i["level"] == "error"] == []