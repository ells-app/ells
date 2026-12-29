"""Phase 5: paired statistics and graph A/B (A/A) experiments."""

import time
from pathlib import Path

import numpy as np
import pytest
from test_phase3 import engine
from test_phase4 import dataset, papers

from agentloom.experiments.stats import bootstrap_ci, paired_stats, sample_level, verdict_of
from agentloom.runners.base import RunnerRegistry
from agentloom.runners.mock import MockRunner
from conftest import edge, graph, session

# ------------------------------------------------------------------------------- statistics


def test_the_interval_contains_the_true_mean_difference_and_is_reproducible_with_a_seed():
    rng = np.random.default_rng(7)
    a = rng.normal(70, 8, 60)
    b = a + rng.normal(3.0, 2.0, 60)  # the true difference is +3
    r = paired_stats(list(a), list(b), seed=11)
    assert r.n == 60
    assert r.ci_low < 3.0 < r.ci_high
    assert r.verdict == "different"
    assert r.cohens_d > 0.5

    again = paired_stats(list(a), list(b), seed=11)
    assert again == r  # the same seed: the same interval, bit for bit
    other = paired_stats(list(a), list(b), seed=12)
    assert (other.ci_low, other.ci_high) != (r.ci_low, r.ci_high)  # ... a different seed resamples differently
    assert other.ci_low < 3.0 < other.ci_high


def test_a_95_percent_interval_covers_the_truth_about_95_percent_of_the_time():
    rng = np.random.default_rng(2024)
    hits = 0
    runs = 300
    for i in range(runs):
        diffs = rng.normal(2.0, 5.0, 40)
        lo, hi = bootstrap_ci(diffs, n_boot=1000, seed=i)
        hits += lo <= 2.0 <= hi
    assert 0.90 <= hits / runs <= 0.99


def test_no_true_difference_gives_an_interval_around_zero_and_no_difference():
    rng = np.random.default_rng(5)
    a = rng.normal(70, 8, 40)
    b = a + rng.normal(0.0, 3.0, 40)
    r = paired_stats(list(a), list(b), seed=1)
    assert r.ci_low < 0 < r.ci_high
    assert r.verdict == "no_difference"


def test_the_sample_size_warning_levels():
    assert [sample_level(n) for n in (0, 9, 10, 29, 30, 49, 50, 500)] == [
        "too_small", "too_small", "weak", "weak", "fair", "fair", "good", "good"]
    assert "표본 부족" in paired_stats([1, 2, 3], [2, 3, 4]).sample_note
    assert "표본 약함" in paired_stats(list(range(12)), list(range(12))).sample_note
    assert paired_stats(list(range(60)), list(range(60))).sample_note == ""


def test_edge_cases_one_pair_no_pair_identical_pairs_and_unequal_lists():
    assert paired_stats([], []).verdict == "no_data"
    one = paired_stats([5.0], [7.0])
    assert one.verdict == "insufficient" and one.mean_diff == 2.0 and one.ci_low is None
    same = paired_stats([1, 2, 3], [1, 2, 3])
    assert same.mean_diff == 0 and same.cohens_d == 0.0 and same.verdict == "no_difference"
    constant = paired_stats([1, 2, 3], [6, 7, 8])
    assert (constant.ci_low, constant.ci_high) == (5.0, 5.0) and constant.cohens_d is None and constant.verdict == "different"
    with pytest.raises(ValueError):
        paired_stats([1, 2], [1])


def test_cohens_d_is_the_mean_difference_over_its_standard_deviation():
    a = [10.0, 12.0, 14.0, 16.0]
    b = [11.0, 14.0, 15.0, 19.0]  # differences 1 2 1 3: mean 1.75, sd (n-1) = 0.9574
    r = paired_stats(a, b)
    assert r.cohens_d == pytest.approx(1.75 / np.std([1, 2, 1, 3], ddof=1))


def test_the_smallest_meaningful_difference_decides_equivalent_or_meaningful():
    assert verdict_of(-0.8, 0.9, 2.0) == "equivalent"  # entirely inside (-2, 2)
    assert verdict_of(2.5, 4.0, 2.0) == "meaningful"  # entirely beyond +2
    assert verdict_of(-4.0, -2.5, 2.0) == "meaningful"  # ... or beyond -2
    assert verdict_of(-3.0, 1.0, 2.0) == "no_difference"  # in between: the interval alone decides
    assert verdict_of(0.5, 4.0, 2.0) == "different"
    assert verdict_of(0.5, 4.0, None) == "different"


# ------------------------------------------------------------------------------- experiments (mock models)

BASE = {"A": 60, "B": 70, "C": 80, "D": 90, "E": 55}
SCHEMA = {"type": "object", "properties": {"score": {"type": "number"}}, "required": ["score"]}


class Judge(MockRunner):
    """Scores a paper by its letter; a node whose role says V-B gets `bonus` more; `wobble` makes every call differ."""

    def __init__(self, bonus: float = 5.0, wobble: tuple[float, ...] = (0.0,)) -> None:
        self.bonus, self.wobble, self.calls = bonus, wobble, 0

    async def run(self, inp):
        key = next((k for k in BASE if f"paper-{k}" in inp.prompt), "?")
        score = BASE.get(key, 0) + (self.bonus if "V-B" in inp.system else 0.0) + self.wobble[self.calls % len(self.wobble)]
        self.calls += 1
        inp.params["mock_responses"] = [{"score": score}]
        return await super().run(inp)


def registry(**kw) -> RunnerRegistry:
    reg = RunnerRegistry()
    reg.register(Judge(**kw))
    return reg


def variant(folder: Path, tag: str, *, with_human: bool = False) -> dict:
    nodes = [dataset(folder), session("judge", role=tag, output_format="json", output_schema=SCHEMA, input_template="{{inputs.paper}}")]
    edges = [edge("e1", "ds", "judge", **{"as": "paper"})]
    if with_human:
        nodes.append({"id": "ok", "type": "human", "label": "승인", "config": {"once_per_run": False}})
        edges.append(edge("e2", "judge", "ok"))
    return graph(nodes, edges)


def wait_experiment(client, exp_id: str, timeout: float = 20.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        d = client.get(f"/experiments/{exp_id}").json()
        if d["status"] not in ("queued", "running"):
            return d
        time.sleep(0.03)
    raise AssertionError(f"experiment did not end: {client.get(f'/experiments/{exp_id}').json()['status']}")


def metric(d: dict, key: str) -> dict:
    return next(m for m in d["result"]["metrics"] if m["key"] == key)["stats"]


def make(client, folder, tag_a="V-A", tag_b="V-B", **extra) -> dict:
    a = client.post("/graphs", json=variant(folder, tag_a, with_human=extra.pop("with_human", False))).json()
    b = client.post("/graphs", json=variant(folder, tag_b, with_human=extra.pop("with_human_b", False))).json()
    body = {"kind": "ab", "a": {"graph_id": a["id"]}, "b": {"graph_id": b["id"]}, "n": 5, "seed": 3,
            "metric": {"node_id": "judge", "field": "score"}, **extra}
    res = client.post("/experiments", json=body)
    assert res.status_code == 201, res.text
    return res.json()


def test_a_variant_that_is_always_five_points_better_is_a_difference(tmp_path):
    with engine(tmp_path, registry=registry(bonus=5.0)) as c:
        d = wait_experiment(c, make(c, papers(tmp_path, "ABCDE"))["id"])

    assert d["status"] == "completed" and d["kind"] == "ab"
    score = metric(d, "score")
    assert score["n"] == 5
    assert (score["mean_a"], score["mean_b"], score["mean_diff"]) == (pytest.approx(71.0), pytest.approx(76.0), pytest.approx(5.0))
    assert (score["ci_low"], score["ci_high"]) == (pytest.approx(5.0), pytest.approx(5.0))
    assert score["verdict"] == "different"
    assert score["sample_level"] == "too_small" and "표본 부족" in score["sample_note"]
    assert d["result"]["items_total"] == 5 and d["result"]["items_paired"] == 5
    assert "점수 +5.0" in d["result"]["headline"] and d["result"]["headline"].split(" · ")[0].endswith("방향만 참고")  # 5 items
    rows = d["result"]["rows"]
    assert [r["label"] for r in rows] == ["a.md", "b.md", "c.md", "d.md", "e.md"]
    assert [(r["a"]["score"], r["b"]["score"]) for r in rows][:2] == [(60.0, 65.0), (70.0, 75.0)]
    assert {m["key"] for m in d["result"]["metrics"]} == {"score", "pass_rate", "attempts", "tokens", "cost", "time"}


def test_the_same_answers_in_both_arms_are_no_difference(tmp_path):
    with engine(tmp_path, registry=registry(bonus=0.0)) as c:
        d = wait_experiment(c, make(c, papers(tmp_path, "ABCDE"))["id"])
    score = metric(d, "score")
    assert score["mean_diff"] == 0 and score["verdict"] == "no_difference" and score["cohens_d"] == 0.0
    assert "방향만 참고" in d["result"]["headline"]


def test_the_arms_alternate_item_by_item_and_every_unit_is_a_one_item_run_linked_to_the_experiment(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        exp = make(c, papers(tmp_path, "ABC"), n=3)
        d = wait_experiment(c, exp["id"])
        a_graph, b_graph = d["a"]["graph_id"], d["b"]["graph_id"]
        units = sorted(d["units"], key=lambda u: u["position"])
        runs = {u["run_id"]: c.get(f"/runs/{u['run_id']}").json() for u in units}

    assert [(u["arm"], u["item_index"]) for u in units] == [("a", 0), ("b", 0), ("a", 1), ("b", 1), ("a", 2), ("b", 2)]
    assert d["units_total"] == 6 and d["units_done"] == 6
    for u in units:
        r = runs[u["run_id"]]
        assert r["kind"] == "run" and r["graph_id"] == (a_graph if u["arm"] == "a" else b_graph)
        assert [i["item_index"] for i in r["items"]] == [u["item_index"]] and r["item_count"] == 1
        assert r["config"]["auto_approve"] is True and r["config"]["seed"] == 3
    started = [runs[u["run_id"]]["started_at"] for u in units]
    assert started == sorted(started)  # A1 started before B1 before A2 ...


def test_human_nodes_answer_by_themselves_in_an_experiment(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        d = wait_experiment(c, make(c, papers(tmp_path, "AB"), n=2, with_human=True, with_human_b=True)["id"])
        run = c.get(f"/runs/{d['units'][0]['run_id']}").json()
    assert d["status"] == "completed"
    human = [n for n in run["node_runs"] if n["node_id"] == "ok"][0]
    assert human["status"] == "completed" and human["output_json"]["source"] == "auto"


def test_epochs_repeat_every_item_and_the_item_value_is_their_mean(tmp_path):
    with engine(tmp_path, registry=registry(bonus=0.0, wobble=(0.0, 4.0))) as c:
        d = wait_experiment(c, make(c, papers(tmp_path, "AB"), n=2, epochs=2)["id"])
    assert d["units_total"] == 8 and len(d["units"]) == 8
    # calls alternate wobble 0, 4, 0, 4 ...: each arm's item mean mixes both, and so the arms agree on average
    assert metric(d, "score")["n"] == 2


def test_an_aa_experiment_measures_the_noise_and_an_ab_of_that_graph_shows_it(tmp_path):
    folder = papers(tmp_path, "ABCDE")
    with engine(tmp_path, registry=registry(bonus=0.0, wobble=(0.0, 3.0, -3.0, 6.0))) as c:
        g = c.post("/graphs", json=variant(folder, "V-A")).json()
        gb = c.post("/graphs", json=variant(folder, "V-B")).json()
        body = {"a": {"graph_id": g["id"]}, "n": 5, "metric": {"node_id": "judge", "field": "score"}}
        aa = wait_experiment(c, c.post("/experiments", json={**body, "kind": "aa"}).json()["id"])
        ab = wait_experiment(c, c.post("/experiments", json={**body, "kind": "ab", "b": {"graph_id": gb["id"]}}).json()["id"])
        noisy = ab  # the A/B above compares the same graph version A with another graph
    assert aa["kind"] == "aa" and aa["a"] == aa["b"] and aa["status"] == "completed"
    assert metric(aa, "score")["ci_high"] > metric(aa, "score")["ci_low"]  # repeated runs differ: there is noise
    assert noisy["result"]["noise"]["experiment_id"] == aa["id"]
    hw = (metric(aa, "score")["ci_high"] - metric(aa, "score")["ci_low"]) / 2
    assert noisy["result"]["noise"]["half_width"] == pytest.approx(hw)
    assert aa["result"]["noise"] is None


def test_an_ab_that_finished_before_the_aa_shows_the_noise_once_the_aa_is_done(tmp_path):
    folder = papers(tmp_path, "ABC")
    with engine(tmp_path, registry=registry(bonus=0.0, wobble=(0.0, 3.0, -3.0, 6.0))) as c:
        g = c.post("/graphs", json=variant(folder, "V-A")).json()
        gb = c.post("/graphs", json=variant(folder, "V-B")).json()
        body = {"a": {"graph_id": g["id"]}, "n": 3, "metric": {"node_id": "judge", "field": "score"}}
        ab = wait_experiment(c, c.post("/experiments", json={**body, "kind": "ab", "b": {"graph_id": gb["id"]}}).json()["id"])
        assert ab["result"]["noise"] is None  # no A/A yet
        aa = wait_experiment(c, c.post("/experiments", json={**body, "kind": "aa"}).json()["id"])
        again = c.get(f"/experiments/{ab['id']}").json()
    assert again["result"]["noise"]["experiment_id"] == aa["id"]

def test_the_minimum_meaningful_difference_turns_no_difference_into_equivalent(tmp_path):
    with engine(tmp_path, registry=registry(bonus=0.0)) as c:
        d = wait_experiment(c, make(c, papers(tmp_path, "ABCDE"), min_effect=2.0)["id"])
    assert metric(d, "score")["verdict"] == "equivalent"
    assert "방향만 참고" in d["result"]["headline"]


def test_a_request_that_cannot_be_run_is_refused_with_a_reason(tmp_path):
    folder = papers(tmp_path, "AB")
    with engine(tmp_path, registry=registry()) as c:
        a = c.post("/graphs", json=variant(folder, "V-A")).json()["id"]
        plain = c.post("/graphs", json=graph([session("x")], [])).json()["id"]

        r = c.post("/experiments", json={"a": {"graph_id": a}, "b": {"graph_id": plain}, "n": 2})
        assert r.status_code == 422 and "데이터셋" in r.json()["detail"]
        r = c.post("/experiments", json={"a": {"graph_id": a}, "b": {"graph_id": a}, "n": 2, "metric": {"node_id": "nope", "field": "score"}})
        assert r.status_code == 422 and "nope" in r.json()["detail"]
        assert c.post("/experiments", json={"a": {"graph_id": "g_none"}, "n": 2}).status_code == 404
        assert c.post("/experiments", json={"a": {"graph_id": a}, "n": 0}).status_code == 422
        assert c.get("/experiments/x_none").status_code == 404
        assert c.get("/experiments").json() == []


def test_a_cost_limit_pauses_the_experiment_and_resume_goes_on_without_repeating_runs(tmp_path):
    class Costly(Judge):
        async def run(self, inp):
            out = await super().run(inp)
            out.usage.cost_usd = 1.0
            return out

    reg = RunnerRegistry()
    reg.register(Costly())
    with engine(tmp_path, registry=reg) as c:
        exp = make(c, papers(tmp_path, "ABC"), n=3, max_cost_usd=2.0)
        d = wait_experiment(c, exp["id"])
        assert d["status"] == "paused_budget" and d["resumable"] is True
        assert d["units_done"] == 2 and d["cost_usd"] == pytest.approx(2.0)
        first_runs = [u["run_id"] for u in d["units"]]

        assert c.post(f"/experiments/{exp['id']}/resume").status_code == 200  # same limit: stops again at once
        d2 = wait_experiment(c, exp["id"])
        assert d2["status"] == "paused_budget" and len(d2["units"]) == 2

        assert c.post(f"/experiments/{exp['id']}/resume", json={"max_cost_usd": 100}).status_code == 200
        d3 = wait_experiment(c, exp["id"])
        assert c.post(f"/experiments/{exp['id']}/resume").status_code == 409  # completed: nothing to resume
    assert d3["status"] == "completed" and len(d3["units"]) == 6 and d3["units_done"] == 6
    assert [u["run_id"] for u in d3["units"][:2]] == first_runs  # the first two runs were kept, not run again
    assert d3["result"]["items_paired"] == 3


def test_an_experiment_that_was_running_when_the_engine_stopped_is_interrupted_and_resumes(tmp_path):
    folder = papers(tmp_path, "ABC")

    def slow_registry() -> RunnerRegistry:
        reg = RunnerRegistry()
        j = Judge()
        orig = j.run

        async def run(inp):
            inp.params["mock_delay_ms"] = 120
            return await orig(inp)

        j.run = run  # type: ignore[method-assign]
        reg.register(j)
        return reg

    with engine(tmp_path, registry=slow_registry()) as c1:
        exp_id = make(c1, folder, n=3)["id"]
        deadline = time.time() + 10
        while time.time() < deadline and len(c1.get(f"/experiments/{exp_id}").json()["units"]) < 2:
            time.sleep(0.02)
    # engine stopped here, runs and experiment were mid-flight

    with engine(tmp_path, registry=slow_registry()) as c2:
        d = c2.get(f"/experiments/{exp_id}").json()
        assert d["status"] == "interrupted" and d["resumable"] is True
        assert c2.post(f"/experiments/{exp_id}/resume").status_code == 200
        d = wait_experiment(c2, exp_id)
    assert d["status"] == "completed" and d["units_done"] == 6
    assert metric(d, "score")["n"] == 3


def test_cancelling_stops_the_experiment_and_its_current_run(tmp_path):
    reg = RunnerRegistry()
    j = Judge()
    orig = j.run

    async def run(inp):
        inp.params["mock_delay_ms"] = 300
        return await orig(inp)

    j.run = run  # type: ignore[method-assign]
    reg.register(j)
    with engine(tmp_path, registry=reg) as c:
        exp_id = make(c, papers(tmp_path, "ABC"), n=3)["id"]
        time.sleep(0.15)
        assert c.post(f"/experiments/{exp_id}/cancel").status_code == 200
        d = wait_experiment(c, exp_id)
        assert c.post(f"/experiments/{exp_id}/cancel").status_code == 409
    assert d["status"] == "cancelled" and d["units_done"] < 6
