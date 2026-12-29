"""Phase 7b: node ablation experiments, the exploration / confirmation split and the correction for many comparisons."""

import numpy as np
import pytest
from test_phase3 import engine
from test_phase4 import dataset, papers
from test_phase5 import BASE, SCHEMA, wait_experiment

from agentloom.experiments.ablation import ablate
from agentloom.experiments.stats import corrected_confidence, paired_stats, split_items
from agentloom.graph.schema import GraphBody
from agentloom.graph.validate import validate_graph
from agentloom.runners.base import RunnerRegistry
from agentloom.runners.mock import MockRunner
from conftest import edge, graph, session


def body(nodes, edges) -> GraphBody:
    return GraphBody.model_validate(graph(nodes, edges))


def chain3() -> GraphBody:
    return body([session("a"), session("b"), session("c")], [edge("e1", "a", "b", **{"as": "x"}), edge("e2", "b", "c", **{"as": "y"})])


# ------------------------------------------------------------------------------------ the variant graph


def test_taking_a_node_out_joins_its_neighbours_and_keeps_the_input_name_the_next_node_expects():
    v, why = ablate(chain3(), "b")
    assert why == "" and v is not None
    assert [n.id for n in v.nodes] == ["a", "c"]
    (e,) = v.edges
    assert (e.id, e.source, e.target, e.type) == ("e1", "a", "c", "handoff")  # the incoming edge keeps its id
    assert e.config.as_ == "y"  # c still gets what it called "y"
    assert not [i for i in validate_graph(v) if i.level == "error"]


def test_a_last_node_can_simply_be_dropped_and_a_fan_out_or_merge_is_joined_edge_by_edge():
    v, _ = ablate(chain3(), "c")
    assert v is not None and [e.id for e in v.edges] == ["e1"]

    fan = body([session("a"), session("b"), session("c"), session("d")],
               [edge("e1", "a", "b"), edge("e2", "b", "c"), edge("e3", "b", "d")])
    v, why = ablate(fan, "b")
    assert why == "" and v is not None
    assert sorted((e.source, e.target) for e in v.edges) == [("a", "c"), ("a", "d")]
    assert len({e.id for e in v.edges}) == 2

    merge = body([session("a"), session("b"), session("c"), session("d")],
                 [edge("e1", "a", "c"), edge("e2", "b", "c"), edge("e3", "c", "d")])
    v, why = ablate(merge, "c")
    assert why == "" and v is not None
    assert sorted((e.source, e.target) for e in v.edges) == [("a", "d"), ("b", "d")]
    assert sorted(e.config.as_ for e in v.edges) == ["a", "b"]  # two inputs keep two different names


def test_a_parallel_edge_stays_parallel_after_the_node_is_taken_out():
    g = body([session("s"), session("x"), session("y"), session("j")],
             [edge("p1", "s", "x", "parallel"), edge("p2", "s", "y", "parallel"), edge("e3", "x", "j"), edge("e4", "y", "j")])
    v, why = ablate(g, "x")
    assert why == "" and v is not None
    assert next(e for e in v.edges if e.id == "p1").type == "parallel" and next(e for e in v.edges if e.id == "p1").target == "j"


@pytest.mark.parametrize("nodes, edges, node, expect", [
    ([session("a"), session("b"), session("c"), session("d"), session("e")],
     [edge("e1", "a", "c"), edge("e2", "b", "c"), edge("e3", "c", "d"), edge("e4", "c", "e")], "c", "분기·합류"),
    ([session("a"), session("b")], [edge("e1", "a", "b")], "a", "시작 정거장"),
    ([session("a"), session("b"), session("c")], [edge("e1", "a", "b"), edge("e2", "b", "c"), edge("e3", "c", "a", "loop", max_iterations=2, condition="x")], "a", "되돌아가는"),
    ([session("a"), session("b"), session("c")], [edge("e1", "a", "b"), edge("e2", "b", "c", mode="field", field="x")], "b", "일부"),
    ([{"id": "ds", "type": "dataset", "label": "d", "config": {"path": "x"}}, session("b")], [edge("e1", "ds", "b")], "ds", "데이터셋"),
    ([session("a"), session("b")], [edge("e1", "a", "b")], "zzz", "없습니다"),
])
def test_a_node_that_cannot_be_bypassed_is_skipped_with_a_reason(nodes, edges, node, expect):
    v, why = ablate(body(nodes, edges), node)
    assert v is None and expect in why


def test_a_node_the_metric_or_an_export_depends_on_cannot_be_taken_out():
    g = chain3()
    assert "지표" in ablate(g, "c", protect={"c"})[1]
    exp = {"id": "x", "type": "export", "label": "x", "config": {"name": "out", "source_node": "b"}}
    g2 = body([session("a"), session("b"), exp], [edge("e1", "a", "b"), edge("e2", "b", "x")])
    assert "내보내기" in ablate(g2, "b")[1]
    gate = {"id": "r", "type": "router", "label": "r", "config": {}}
    assert "절제 대상이 아닙니다" in ablate(body([session("a"), gate], [edge("e1", "a", "r")]), "r")[1]


def test_the_router_rules_that_pointed_at_the_edge_into_the_removed_node_still_point_at_a_real_edge():
    router = {"id": "r", "type": "router", "label": "r", "config": {"rules": [{"condition": "score > 1", "edge": "to_x"}]}}
    judge = session("j", output_format="json", output_schema=SCHEMA)
    g = body([judge, router, session("x"), session("y")],
             [edge("in", "j", "r"), edge("to_x", "r", "x"), edge("e3", "x", "y")])
    v, why = ablate(g, "x")
    assert why == "" and v is not None
    assert {e.id for e in v.edges} >= {"to_x"}  # rule target kept
    assert not [i for i in validate_graph(v) if i.level == "error"]


# ------------------------------------------------------------------------------------ statistics rules


def test_the_split_is_reproducible_disjoint_and_refused_when_a_side_would_be_too_small():
    ids = list(range(10))
    explore, confirm, split = split_items(ids, 0.4, seed=7)
    assert split and len(confirm) == 4 and len(explore) == 6 and not set(explore) & set(confirm)
    assert sorted(explore + confirm) == ids
    assert split_items(ids, 0.4, seed=7) == (explore, confirm, True)  # the same seed splits the same way
    assert split_items(ids, 0.4, seed=8)[1] != confirm
    for n in (2, 3):  # a side with fewer than 2 items cannot be estimated: nothing is held out
        e, c, s = split_items(list(range(n)), 0.5, seed=1)
        assert not s and e == c == list(range(n))
    assert split_items(ids, 0.0, seed=1)[2] is False


def test_correcting_for_k_comparisons_widens_the_interval():
    assert corrected_confidence(1) == pytest.approx(0.95)
    assert corrected_confidence(5) == pytest.approx(0.99)
    rng = np.random.default_rng(3)
    a = list(rng.normal(70, 8, 30))
    b = list(np.array(a) + rng.normal(1.0, 3.0, 30))
    narrow, wide = paired_stats(a, b, seed=1), paired_stats(a, b, seed=1, confidence=corrected_confidence(8))
    assert wide.ci_level == pytest.approx(1 - 0.05 / 8) and narrow.ci_level == 0.95
    assert wide.ci_low < narrow.ci_low and wide.ci_high > narrow.ci_high


# ------------------------------------------------------------------------------------ the experiment

COST = {"draft": 0.01, "polish": 0.02, "lint": 0.03, "judge": 0.01}


class Graded(MockRunner):
    """draft copies, polish adds a marker (worth +10 points to the judge), lint changes nothing but is the dearest call."""

    async def run(self, inp):
        role = inp.system
        if role == "polish":
            inp.params["mock_responses"] = ["POLISHED " + inp.prompt]
        elif role == "judge":
            key = next((k for k in BASE if f"paper-{k}" in inp.prompt), "?")
            inp.params["mock_responses"] = [{"score": BASE.get(key, 0) + (10 if "POLISHED" in inp.prompt else 0)}]
        else:
            inp.params["mock_responses"] = [inp.prompt]
        out = await super().run(inp)
        out.usage.cost_usd = COST[role]
        return out


def pipeline(folder, **node_extra) -> dict:
    def node(nid, role, **kw):
        n = session(nid, role=role, input_template="{{inputs.x}}", **kw)
        n["removable"] = nid in ("polish", "lint")
        return n

    nodes = [dataset(folder), node("draft", "draft"), node("polish", "polish"), node("lint", "lint"),
             node("judge", "judge", output_format="json", output_schema=SCHEMA)]
    edges = [edge("e0", "ds", "draft", **{"as": "x"}), edge("e1", "draft", "polish", **{"as": "x"}),
             edge("e2", "polish", "lint", **{"as": "x"}), edge("e3", "lint", "judge", **{"as": "x"})]
    return graph(nodes, edges)


def ablation(client, folder, **extra) -> dict:
    g = client.post("/graphs", json=pipeline(folder)).json()
    req = {"kind": "ablation", "a": {"graph_id": g["id"]}, "n": 5, "seed": 3, "holdout_ratio": 0.4,
           "metric": {"node_id": "judge", "field": "score"}, **extra}
    res = client.post("/experiments", json=req)
    assert res.status_code == 201, res.text
    return res.json()


def registry():
    reg = RunnerRegistry()
    reg.register(Graded())
    return reg


def test_ablation_tells_which_node_is_worth_its_cost(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        exp = ablation(c, papers(tmp_path, "ABCDE"))
        assert [v["node_id"] for v in exp["config"]["variants"]] == ["polish", "lint"]  # the nodes marked removable
        d = wait_experiment(c, exp["id"])
        listed = [g["name"] for g in c.get("/graphs").json()]

    assert d["status"] == "completed" and d["kind"] == "ablation"
    assert d["units_total"] == 15 and d["units_done"] == 15  # 5 items x (full graph + 2 variants)
    ab = d["result"]["ablation"]
    assert ab["split"] and len(ab["confirm_items"]) == 2 and len(ab["explore_items"]) == 3
    assert ab["comparisons"] == 2 and ab["ci_level"] == pytest.approx(0.975)  # Bonferroni for 2 nodes
    assert any("비교 2회 중 선택됨" in w for w in ab["warnings"])
    rows = {r["node_id"]: r for r in ab["rows"]}

    polish, lint = rows["polish"], rows["lint"]
    assert polish["confirm"]["mean_diff"] == pytest.approx(-10.0) and polish["explore"]["mean_diff"] == pytest.approx(-10.0)
    assert not polish["candidate"]  # taking it out costs 10 points
    assert polish["cost_rel"] == pytest.approx(-0.02 / 0.07)

    assert lint["confirm"]["mean_diff"] == pytest.approx(0.0) and lint["confirm"]["ci_level"] == pytest.approx(0.975)
    assert lint["candidate"] and lint["cost_rel"] == pytest.approx(-0.03 / 0.07)
    assert ab["rows"][0]["node_id"] == "lint"  # candidates come first
    assert "lint 제거" in d["result"]["headline"] and "제거 후보" in d["result"]["headline"]
    assert "(절제)" not in " ".join(listed)  # the variant graphs are real but not listed


def test_every_variant_run_is_a_normal_single_item_run_of_its_own_graph(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        d = wait_experiment(c, ablation(c, papers(tmp_path, "ABCDE"))["id"])
        variants = {f"x:{v['node_id']}": v for v in d["config"]["variants"]}
        units = sorted(d["units"], key=lambda u: u["position"])
        first = [(u["arm"], u["item_index"]) for u in units[:3]]
        runs = {u["run_id"]: c.get(f"/runs/{u['run_id']}").json() for u in units[:3]}

    assert first == [("a", 0), ("x:polish", 0), ("x:lint", 0)]  # the full graph, then each variant, for one item at a time
    for u in units[:3]:
        r = runs[u["run_id"]]
        expect = d["a"]["graph_id"] if u["arm"] == "a" else variants[u["arm"]]["graph_id"]
        assert r["graph_id"] == expect and r["item_count"] == 1
        ran = {n["node_id"] for n in r["node_runs"]}
        assert ("polish" in ran) == (u["arm"] != "x:polish") and ("lint" in ran) == (u["arm"] != "x:lint")


def test_a_node_that_cannot_be_taken_out_is_listed_with_its_reason_and_costs_no_runs(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        exp = ablation(c, papers(tmp_path, "ABCDE"), candidates=["lint", "judge", "ds"])
        d = wait_experiment(c, exp["id"])
    rows = {r["node_id"]: r for r in d["result"]["ablation"]["rows"]}
    assert "지표" in rows["judge"]["skipped"] and "데이터셋" in rows["ds"]["skipped"]
    assert rows["lint"]["skipped"] == "" and rows["lint"]["confirm"] is not None
    assert d["units_total"] == 10  # the full graph and one variant
    assert d["result"]["ablation"]["comparisons"] == 1 and d["result"]["ablation"]["ci_level"] == pytest.approx(0.95)
    assert d["result"]["ablation"]["rows"][-1]["skipped"]  # skipped nodes come last


def test_too_few_items_to_hold_any_back_is_said_plainly(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        d = wait_experiment(c, ablation(c, papers(tmp_path, "ABC"), n=3)["id"])
    ab = d["result"]["ablation"]
    assert not ab["split"] and ab["explore_items"] == ab["confirm_items"]
    assert any("나누지 못했습니다" in w for w in ab["warnings"])


def test_an_ablation_needs_something_to_take_out(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        folder = papers(tmp_path, "ABC")
        g = pipeline(folder)
        for n in g["nodes"]:
            n.pop("removable", None)
        gid = c.post("/graphs", json=g).json()["id"]
        res = c.post("/experiments", json={"kind": "ablation", "a": {"graph_id": gid}, "n": 3})
        assert res.status_code == 422 and "절제할 노드가 없습니다" in res.text
        res = c.post("/experiments", json={"kind": "ablation", "a": {"graph_id": gid}, "n": 3, "candidates": ["ds"]})
        assert res.status_code == 422 and "데이터셋" in res.text


def test_removable_is_saved_only_when_set():
    g = GraphBody.model_validate(graph([session("a")], []))
    assert "removable" not in g.nodes[0].model_dump(exclude_none=True)
    g.nodes[0].removable = True
    assert g.nodes[0].model_dump(exclude_none=True)["removable"] is True
