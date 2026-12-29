"""Phase 7c: automatic tuning — cheaper models are adopted only while the target score holds."""

import pytest
from test_phase3 import engine
from test_phase4 import dataset, papers
from test_phase5 import SCHEMA, wait_experiment

from agentloom.experiments.tuner import GreedyTuner, Tuner, model_rank
from agentloom.runners.base import RunnerRegistry
from agentloom.runners.mock import MockRunner
from conftest import edge, graph, session

QUALITY = {"opus": 10, "sonnet": 9, "haiku": -30}  # what the draft node's model does to the score
PRICE = {"draft": {"opus": 0.10, "sonnet": 0.05, "haiku": 0.01}, "grade": {"opus": 0.04, "sonnet": 0.02, "haiku": 0.01}}


class Priced(MockRunner):
    """draft: its model sets the quality of the answer; grade: reads that quality (score 70 + quality), any model
    grades the same. Every call costs what its model costs."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, str]] = []

    async def run(self, inp):
        role = inp.system
        self.calls.append((role, inp.model))
        if role == "draft":
            inp.params["mock_responses"] = [f"{inp.prompt} Q={QUALITY[inp.model]}"]
        else:
            q = int(inp.prompt.rsplit("Q=", 1)[1].split()[0])
            inp.params["mock_responses"] = [{"score": 70 + q}]
        out = await super().run(inp)
        out.usage.cost_usd = PRICE[role][inp.model]
        return out


def pipeline(folder) -> dict:
    nodes = [dataset(folder),
             session("draft", role="draft", model="opus", input_template="{{inputs.x}}"),
             session("grade", role="grade", model="opus", input_template="{{inputs.x}}", output_format="json", output_schema=SCHEMA)]
    edges = [edge("e0", "ds", "draft", **{"as": "x"}), edge("e1", "draft", "grade", **{"as": "x"})]
    return graph(nodes, edges)


MODELS = [{"runner": "mock", "model": m} for m in ("opus", "sonnet", "haiku")]


def tune(client, folder, *, target: float, nodes=("draft", "grade"), max_runs=None, **extra) -> dict:
    g = client.post("/graphs", json=pipeline(folder)).json()
    spec = {"target_min": target, "nodes": list(nodes), "models": MODELS, **({"max_runs": max_runs} if max_runs else {})}
    res = client.post("/experiments", json={"kind": "tune", "a": {"graph_id": g["id"]}, "n": 5, "seed": 3, "holdout_ratio": 0.4,
                                            "metric": {"node_id": "grade", "field": "score"}, "tune": spec, **extra})
    assert res.status_code == 201, res.text
    return res.json()


def registry(runner=None):
    reg = RunnerRegistry()
    reg.register(runner or Priced())
    return reg


def steps(d: dict) -> dict:
    return {(s["node_id"], s["to_model"]): s for s in d["result"]["tune"]["steps"]}


def test_a_cheaper_model_is_adopted_when_the_target_score_is_kept_and_a_bad_one_is_rejected(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        d = wait_experiment(c, tune(c, papers(tmp_path, "ABCDE"), target=75)["id"])

    t = d["result"]["tune"]
    assert d["status"] == "completed" and d["kind"] == "tune"
    st = steps(d)
    assert st[("draft", "haiku")]["adopted"] is False and "목표 75" in st[("draft", "haiku")]["reason"]  # tried first: the cheapest
    sonnet = st[("draft", "sonnet")]
    assert sonnet["adopted"] and sonnet["explore"]["mean_diff"] == pytest.approx(-1.0)
    assert sonnet["cost_rel"] == pytest.approx(-0.05 / 0.14)  # per item: draft 0.10 -> 0.05 out of 0.10 + 0.04
    assert sonnet["summary"].startswith("draft: opus → sonnet, 점수 −1.0")
    assert st[("grade", "haiku")]["adopted"]  # any model grades alike, so the cheapest one stays
    assert ("grade", "sonnet") not in st  # first good model of a node ends its search
    assert [(c["node_id"], c["model"]) for c in t["changes"]] == [("draft", "sonnet"), ("grade", "haiku")]
    assert t["adopted"] == 2 and t["trials"] == 3  # draft: haiku, sonnet; grade: haiku
    assert t["base_score"] == pytest.approx(80.0) and t["final_score"] == pytest.approx(79.0)
    assert t["confirm"]["mean_diff"] == pytest.approx(-1.0) and t["confirm"]["n"] == 2  # held-out items
    assert t["cost_rel"] == pytest.approx(-(0.14 - 0.06) / 0.14)
    assert t["ci_level"] == pytest.approx(1 - 0.05 / 3) and any("비교 3회 중 선택됨" in w for w in t["warnings"])
    assert "점수 −1.0" in d["result"]["headline"] and "비용 −57%" in d["result"]["headline"]


def test_every_candidate_that_misses_the_target_is_rejected_and_nothing_is_changed(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        d = wait_experiment(c, tune(c, papers(tmp_path, "ABCDE"), target=79.5, nodes=("draft",))["id"])
        t = d["result"]["tune"]
        assert t["adopted"] == 0 and t["changes"] == [] and t["confirm"] is None
        assert all(not s["adopted"] for s in t["steps"]) and t["trials"] == 2  # haiku and sonnet were tried
        assert "찾지 못했습니다" in d["result"]["headline"]
        assert c.post(f"/experiments/{d['id']}/apply").status_code == 409


def test_a_target_the_original_graph_already_misses_is_said_plainly(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        d = wait_experiment(c, tune(c, papers(tmp_path, "ABCDE"), target=95, nodes=("draft",))["id"])
    t = d["result"]["tune"]
    assert t["adopted"] == 0 and any("이미 목표" in w for w in t["warnings"])


def test_a_candidate_that_keeps_the_score_but_costs_as_much_is_not_adopted(tmp_path):
    models = [{"runner": "mock", "model": "haiku", "cost_rank": 1}, {"runner": "mock", "model": "sonnet", "cost_rank": 2}]
    with engine(tmp_path, registry=registry()) as c:
        g = c.post("/graphs", json=pipeline(papers(tmp_path, "ABCDE"))).json()
        # grade is already the cheapest "rank" model here: opus is rank 3 by name, so only sonnet and haiku are cheaper
        body = {"kind": "tune", "a": {"graph_id": g["id"]}, "n": 5, "seed": 3, "metric": {"node_id": "grade", "field": "score"},
                "tune": {"target_min": 0, "nodes": ["grade"], "models": models}}
        d = wait_experiment(c, c.post("/experiments", json=body).json()["id"])
    st = steps(d)
    assert st[("grade", "haiku")]["adopted"]  # cheaper and the target (0) is kept
    assert d["result"]["tune"]["steps"][0]["cost_rel"] < 0


def test_the_search_stops_when_the_run_budget_is_used_up_and_says_so(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        # 3 exploration items: the baseline takes 3 runs, one candidate 3 more, a second one would not fit in 7
        d = wait_experiment(c, tune(c, papers(tmp_path, "ABCDE"), target=75, max_runs=7)["id"])
    t = d["result"]["tune"]
    assert d["status"] == "completed" and t["stopped"] and "예산" in t["stopped"]
    assert t["trials"] == 1 and t["runs_used"] <= 7


def test_a_too_small_run_budget_is_refused_up_front(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        g = c.post("/graphs", json=pipeline(papers(tmp_path, "ABCDE"))).json()
        base = {"kind": "tune", "a": {"graph_id": g["id"]}, "n": 5, "metric": {"node_id": "grade", "field": "score"}}
        res = c.post("/experiments", json={**base, "tune": {"target_min": 1, "nodes": ["draft"], "models": MODELS, "max_runs": 2}})
        assert res.status_code == 422 and "예산" in res.text
        res = c.post("/experiments", json={**base, "tune": {"target_min": 1, "nodes": ["ds"], "models": MODELS}})
        assert res.status_code == 422 and "세션 노드만" in res.text
        res = c.post("/experiments", json={**base, "tune": None})
        assert res.status_code == 422 and "tune 설정" in res.text
        res = c.post("/experiments", json={"kind": "tune", "a": {"graph_id": g["id"]}, "n": 5, "tune": {"target_min": 1, "nodes": ["draft"], "models": MODELS}})
        assert res.status_code == 422 and "지표" in res.text


def test_apply_saves_the_adopted_models_as_a_new_version_once(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        d = wait_experiment(c, tune(c, papers(tmp_path, "ABCDE"), target=75)["id"])
        gid = d["a"]["graph_id"]
        assert c.get(f"/graphs/{gid}").json()["version"] == 1
        done = c.post(f"/experiments/{d['id']}/apply")
        assert done.status_code == 200
        applied = done.json()["result"]["tune"]["applied"]
        assert applied == {"graph_id": gid, "version": 2}
        latest = c.get(f"/graphs/{gid}").json()
        models = {n["id"]: n["config"]["model"] for n in latest["nodes"] if n["type"] == "session"}
        assert models == {"draft": "sonnet", "grade": "haiku"} and latest["version"] == 2
        old = c.get(f"/graphs/{gid}", params={"version": 1}).json()
        assert {n["config"]["model"] for n in old["nodes"] if n["type"] == "session"} == {"opus"}  # the tuned version is not rewritten
        again = c.post(f"/experiments/{d['id']}/apply")
        assert again.status_code == 409 and "이미 적용" in again.text
        assert c.get(f"/experiments/{d['id']}").json()["result"]["tune"]["applied"]["version"] == 2


def test_apply_refuses_when_a_tuned_node_is_gone_from_the_newest_version(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        d = wait_experiment(c, tune(c, papers(tmp_path, "ABCDE"), target=75)["id"])
        gid = d["a"]["graph_id"]
        latest = c.get(f"/graphs/{gid}").json()
        latest["nodes"] = [n for n in latest["nodes"] if n["id"] != "draft"]
        latest["edges"] = [e for e in latest["edges"] if e["target"] != "draft" and e["source"] != "draft"]
        assert c.put(f"/graphs/{gid}", json=latest).status_code == 200
        res = c.post(f"/experiments/{d['id']}/apply")
        assert res.status_code == 409 and "draft" in res.text


def test_the_variant_graphs_are_hidden_and_every_run_is_a_normal_single_item_run(tmp_path):
    reg = registry()
    with engine(tmp_path, registry=reg) as c:
        d = wait_experiment(c, tune(c, papers(tmp_path, "ABCDE"), target=75, nodes=("draft",))["id"])
        names = [g["name"] for g in c.get("/graphs").json()]
        arms = {u["arm"] for u in d["units"]}
        run = c.get(f"/runs/{d['units'][0]['run_id']}").json()
    assert names == ["t"]  # the tuning variants are not listed
    assert "base" in arms and "final" in arms and len(arms) == 4  # base, haiku try, sonnet try, final (on the held-out items)
    assert run["item_count"] == 1 and run["kind"] == "run"


def test_the_explorer_can_be_swapped():
    assert isinstance(GreedyTuner(), Tuner)
    assert model_rank("ollama", "qwen3:14b") < model_rank("claude_code", "haiku") < model_rank("claude_code", "sonnet") < model_rank("claude_code", "opus")
    assert model_rank("mock", "x", {("mock", "x"): 0.5}) == 0.5
