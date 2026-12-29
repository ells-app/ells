"""Phase 4: dataset fan-out (one pass over the graph per item), human approval, export, `required` edges, sample data."""

import json
import time
from pathlib import Path

import pytest
from test_phase3 import CountingMock, engine, wait_for
from test_runs import events_of, run, runs_of, start, wait

from agentloom.graph.schema import GraphBody
from agentloom.graph.validate import validate_graph
from agentloom.runners.base import RunnerRegistry
from agentloom.runners.mock import MockRunner
from conftest import edge, graph, session

SCORES = {"A": [90], "B": [60, 70, 90], "C": [50]}  # what the grader says on its n-th look at each paper


class Scripted(MockRunner):
    """Mock model whose answers depend on which paper is in the prompt: A passes at once, B on the third try,
    C never. Text nodes answer `answer-<paper>-<try>`."""

    def __init__(self) -> None:
        self.prompts: list[str] = []

    async def run(self, inp):
        self.prompts.append(inp.prompt)
        key = next((k for k in "ABC" if f"paper-{k}" in inp.prompt), "?")
        if inp.output_format == "json":
            scores = SCORES.get(key, [0])
            inp.params["mock_responses"] = [{"score": scores[min(inp.iteration, len(scores) - 1)], "feedback": f"fb{inp.iteration}"}]
        else:
            inp.params["mock_responses"] = [f"answer-{key}-{inp.iteration}"]
        return await super().run(inp)


def scripted_registry() -> tuple[RunnerRegistry, Scripted]:
    reg, mock = RunnerRegistry(), Scripted()
    reg.register(mock)
    return reg, mock


def papers(tmp_path: Path, names: str = "ABC") -> Path:
    folder = tmp_path / "papers"
    folder.mkdir(exist_ok=True)
    for k in names:
        (folder / f"{k.lower()}.md").write_text(f"paper-{k}", encoding="utf-8")
    return folder


def dataset(folder: Path, **cfg) -> dict:
    return {"id": "ds", "type": "dataset", "label": "papers",
            "config": {"source": "folder", "path": str(folder), "glob": "*.md", **cfg}}


GRADE_SCHEMA = {"type": "object", "properties": {"score": {"type": "number"}, "feedback": {"type": "string"}},
                "required": ["score", "feedback"]}


def distill(folder: Path, *, max_iterations: int = 4, once: bool = True, fmt: str = "chat", **export_cfg) -> dict:
    """dataset -> student <-> grader (loop while score < 85) -> human (once) -> export, like the real template."""
    nodes = [
        dataset(folder),
        session("student", role="SYS", input_template="Q:{{inputs.paper}} FB:{{inputs.feedback}}"),
        session("grader", output_format="json", output_schema=GRADE_SCHEMA,
                input_template="paper={{inputs.paper}} ans={{inputs.answer}}"),
        {"id": "approve", "type": "human", "label": "승인", "config": {"once_per_run": once, "message": "ok?"}},
        {"id": "out", "type": "export", "label": "export",
         "config": {"name": "distill", "format": fmt, "source_node": "student", "score_node": "grader",
                    "condition": "score >= 85", **export_cfg}},
    ]
    edges = [
        edge("e1", "ds", "student", **{"as": "paper"}),
        edge("e2", "ds", "grader", **{"as": "paper"}),
        edge("e3", "student", "grader", **{"as": "answer"}),
        edge("e4", "grader", "student", "loop", **{"as": "feedback", "mode": "field", "field": "feedback",
                                                  "condition": "score < 85", "max_iterations": max_iterations}),
        edge("e5", "grader", "approve", **{"as": "grade", "condition": "score >= 85", "required": True}),
        edge("e6", "student", "approve", **{"as": "answer"}),
        edge("e7", "approve", "out"),
    ]
    return graph(nodes, edges)


def drive(client, run_id: str, decisions=("approve",), timeout: float = 15.0) -> dict:
    """Answers every question the run asks (cycling through `decisions`) until it ends."""
    asked = 0
    deadline = time.time() + timeout
    while time.time() < deadline:
        d = client.get(f"/runs/{run_id}").json()
        if d["status"] in ("completed", "failed", "cancelled"):
            return d
        if d["status"] == "waiting_human":
            p = d["pending_human"]
            res = client.post(f"/runs/{run_id}/human/{p['node_id']}",
                              json={"decision": decisions[min(asked, len(decisions) - 1)], "note": f"n{asked}"})
            assert res.status_code == 200, res.text
            asked += 1
        time.sleep(0.02)
    raise AssertionError(f"run did not end: {client.get(f'/runs/{run_id}').json()['status']}")


def export_lines(tmp_path: Path, run_id: str, name: str = "distill") -> list[dict]:
    f = tmp_path / "runs" / run_id / "export" / f"{name}.jsonl"
    return [json.loads(ln) for ln in f.read_text(encoding="utf-8").splitlines()] if f.exists() else []


# ------------------------------------------------------------------------------- fan-out + loop + human + export


def test_three_items_pass_after_1_3_and_5_tries_and_only_the_two_passing_ones_are_exported(tmp_path):
    reg, _ = scripted_registry()
    with engine(tmp_path, registry=reg) as c:
        gid = c.post("/graphs", json=distill(papers(tmp_path))).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        d = drive(c, run_id)
        events = events_of(c, run_id)

    assert d["status"] == "completed"
    items = d["items"]
    assert [i["label"] for i in items] == ["a.md", "b.md", "c.md"]
    assert [i["attempts"] for i in items] == [1, 3, 5]
    assert [i["passed"] for i in items] == [True, True, False]
    assert [i["score"] for i in items] == [90, 90, 50]
    assert all(i["status"] == "completed" for i in items)
    assert d["item_count"] == 3 and d["items_done"] == 3

    lines = export_lines(tmp_path, run_id)
    assert len(lines) == 2
    assert lines[0] == {"messages": [
        {"role": "system", "content": "SYS"},
        {"role": "user", "content": "Q:paper-A FB:"},  # the first pass: the prompt without any feedback
        {"role": "assistant", "content": "answer-A-0"},
    ]}
    assert lines[1]["messages"][1]["content"] == "Q:paper-B FB:"  # B's first prompt, not the last (which carried feedback)
    assert lines[1]["messages"][2]["content"] == "answer-B-2"  # ... and its final, passing answer
    assert d["exports"] == [{"name": "distill", "path": f"runs/{run_id}/export/distill.jsonl", "lines": 2}]

    # the failing item: the loop ran out, so nothing after the grader ran
    c_rows = [n for n in d["node_runs"] if n["item_index"] == 2]
    assert [n["status"] for n in c_rows if n["node_id"] == "approve"] == ["skipped"]
    assert [n["status"] for n in c_rows if n["node_id"] == "out"] == ["skipped"]

    kinds = [e["type"] for e in events]
    assert kinds.count("item_started") == 3 and kinds.count("item_finished") == 3
    assert events[0]["type"] == "run_started" and events[0]["item_count"] == 3
    fin = [e for e in events if e["type"] == "item_finished"]
    assert [(e["position"], e["passed"]) for e in fin] == [(1, True), (2, True), (3, False)]
    assert events[-1]["type"] == "run_finished" and events[-1]["items_total"] == 3 and events[-1]["items_passed"] == 2


def test_once_per_run_asks_the_first_passing_item_only(tmp_path):
    reg, _ = scripted_registry()
    with engine(tmp_path, registry=reg) as c:
        gid = c.post("/graphs", json=distill(papers(tmp_path))).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        d = drive(c, run_id)
        events = events_of(c, run_id)
    assert [e["type"] for e in events].count("waiting_human") == 1
    human = [n for n in d["node_runs"] if n["node_id"] == "approve" and n["status"] == "completed"]
    assert [(n["item_index"], n["output_json"]["source"]) for n in human] == [(0, "user"), (1, "auto")]
    assert human[0]["output_json"]["note"] == "n0"


def test_without_once_per_run_every_passing_item_is_asked(tmp_path):
    reg, _ = scripted_registry()
    with engine(tmp_path, registry=reg) as c:
        gid = c.post("/graphs", json=distill(papers(tmp_path), once=False)).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        d = drive(c, run_id)
        asked = [e for e in events_of(c, run_id) if e["type"] == "waiting_human"]
    assert [e["item_index"] for e in asked] == [0, 1] and d["status"] == "completed"
    assert len(export_lines(tmp_path, run_id)) == 2


def test_a_rejected_item_fails_alone_and_the_next_item_goes_on(tmp_path):
    reg, _ = scripted_registry()
    with engine(tmp_path, registry=reg) as c:
        gid = c.post("/graphs", json=distill(papers(tmp_path, "AB"), once=False)).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        d = drive(c, run_id, decisions=("reject", "approve"))
    assert d["status"] == "completed"
    assert [(i["status"], i["passed"]) for i in d["items"]] == [("rejected", False), ("completed", True)]
    assert "반려" in d["items"][0]["error"] and "n0" in d["items"][0]["error"]
    rejected = [n for n in d["node_runs"] if n["status"] == "rejected"]
    assert len(rejected) == 1 and rejected[0]["output_json"]["decision"] == "reject"
    lines = export_lines(tmp_path, run_id)
    assert len(lines) == 1 and lines[0]["messages"][1]["content"].startswith("Q:paper-B")


def test_a_rejection_does_not_count_as_the_approval_of_once_per_run(tmp_path):
    reg, _ = scripted_registry()
    with engine(tmp_path, registry=reg) as c:
        gid = c.post("/graphs", json=distill(papers(tmp_path, "AB"))).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        d = drive(c, run_id, decisions=("reject", "approve"))
        asked = [e for e in events_of(c, run_id) if e["type"] == "waiting_human"]
    assert len(asked) == 2  # item B had to be asked itself
    assert [i["status"] for i in d["items"]] == ["rejected", "completed"]


def test_the_answer_must_match_the_question_that_is_open(tmp_path):
    reg, _ = scripted_registry()
    with engine(tmp_path, registry=reg) as c:
        gid = c.post("/graphs", json=distill(papers(tmp_path, "A"))).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        wait_for(c, run_id, lambda d: d["status"] == "waiting_human")
        assert c.post(f"/runs/{run_id}/human/student", json={"decision": "approve"}).status_code == 409
        assert c.post(f"/runs/{run_id}/human/approve", json={"decision": "maybe"}).status_code == 422
        assert c.post("/runs/r_nope/human/approve", json={"decision": "approve"}).status_code == 404
        p = c.get(f"/runs/{run_id}").json()["pending_human"]
        assert p["message"] == "ok?" and "answer-A-0" in p["input_text"] and p["item_index"] == 0
        assert c.post(f"/runs/{run_id}/human/approve", json={"decision": "approve"}).status_code == 200
        assert drive(c, run_id)["status"] == "completed"
        assert c.post(f"/runs/{run_id}/human/approve", json={"decision": "approve"}).status_code == 409  # nothing open now


def test_pair_format_carries_the_score_and_the_condition_filters(tmp_path):
    reg, _ = scripted_registry()
    with engine(tmp_path, registry=reg) as c:
        gid = c.post("/graphs", json=distill(papers(tmp_path, "AB"), fmt="pair", input_of="last")).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        drive(c, run_id)
    lines = export_lines(tmp_path, run_id)
    assert [list(x) for x in lines] == [["input", "output", "score"]] * 2
    assert lines[0] == {"input": "Q:paper-A FB:", "output": "answer-A-0", "score": 90}
    assert lines[1]["input"] == "Q:paper-B FB:fb1" and lines[1]["score"] == 90  # input_of=last: the last pass's prompt


def test_export_condition_that_fails_writes_nothing_and_says_why(tmp_path):
    reg, _ = scripted_registry()
    body = distill(papers(tmp_path, "A"), condition="score >= 95")  # A scores 90: passes the loop, not the export
    with engine(tmp_path, registry=reg) as c:
        gid = c.post("/graphs", json=body).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        d = drive(c, run_id)
    out = runs_of(d, "out")[0]
    assert out["status"] == "completed" and out["output_json"]["exported"] is False
    assert "score >= 95" in out["output_json"]["reason"]
    assert export_lines(tmp_path, run_id) == [] and d["exports"] == []
    assert d["items"][0]["passed"] is False  # reached the export node, but nothing was exported


def test_export_writes_an_item_once_even_if_the_node_runs_again(tmp_path):
    """After a crash between the export and the autosave the node runs again: the manifest keeps the file clean."""
    from agentloom.graph.schema import ExportConfig
    from agentloom.runtime.events import EventBus
    from agentloom.runtime.executor import RunExecutor
    from agentloom.runtime.models import RunConfig
    from agentloom.services import build_services

    s = build_services(tmp_path)
    try:
        rec = s.graphs.create(GraphBody(name="x"))
        run_id = s.runs.create_run(rec.id, rec.version, RunConfig())
        ex = RunExecutor(run_id, GraphBody(name="x"), 1, RunConfig(), s.runs, s.registry, EventBus(), tmp_path)
        cfg = ExportConfig(name="once")
        first = ex._append_export(cfg, {"input": "a", "output": "b", "score": 1})
        again = ex._append_export(cfg, {"input": "a", "output": "b", "score": 1})
        ex.item_index = 1
        other = ex._append_export(cfg, {"input": "c", "output": "d", "score": 2})
        assert first[:2] == (True, 1) and again[:2] == (False, None) and other[:2] == (True, 2)
        assert len(export_lines(tmp_path, run_id, "once")) == 2
    finally:
        s.engine.dispose()

# ------------------------------------------------------------------------------- items: planning


def test_limit_item_limit_and_a_seeded_shuffle(tmp_path):
    folder = papers(tmp_path, "ABC")

    def labels(ds_cfg: dict, **config) -> list[str]:
        with engine(tmp_path / f"d{abs(hash(json.dumps(ds_cfg) + json.dumps(config)))}") as c:
            body = graph([dataset(folder, **ds_cfg), session("r", input_template="{{inputs.p}}")], [edge("e", "ds", "r", **{"as": "p"})])
            d = run(c, body, **config)
            assert d["status"] == "completed"
            return [i["label"] for i in d["items"]]

    assert labels({}) == ["a.md", "b.md", "c.md"]
    assert labels({"limit": 2}) == ["a.md", "b.md"]
    assert labels({}, item_limit=1) == ["a.md"]
    assert labels({"limit": 3}, item_limit=2) == ["a.md", "b.md"]  # the smaller wins
    s1, s2 = labels({"shuffle": True, "seed": 7}), labels({"shuffle": True, "seed": 7})
    assert s1 == s2 and sorted(s1) == ["a.md", "b.md", "c.md"]
    assert any(labels({"shuffle": True, "seed": k}) != ["a.md", "b.md", "c.md"] for k in range(1, 8))  # it does reorder
    assert len(labels({"shuffle": True, "seed": 7, "limit": 2})) == 2


def test_jsonl_items_are_lines_and_their_fields_can_be_handed_over(tmp_path):
    f = tmp_path / "qa.jsonl"
    f.write_text('{"q": "one", "a": 1}\n\n{"q": "two", "a": 2}\n', encoding="utf-8")
    ds = {"id": "ds", "type": "dataset", "label": "d", "config": {"source": "jsonl", "path": str(f)}}
    body = graph([ds, session("r", input_template="Q={{inputs.q}}")], [edge("e", "ds", "r", **{"as": "q", "mode": "field", "field": "q"})])
    assert not [i for i in validate_graph(GraphBody.model_validate(body)) if i.level == "error"]
    with engine(tmp_path / "data") as c:
        d = run(c, body)
    assert [i["label"] for i in d["items"]] == ["줄 1", "줄 3"]
    assert [n["rendered_prompt"] for n in d["node_runs"] if n["node_id"] == "r"] == ["Q=one", "Q=two"]
    assert [n["item_index"] for n in d["node_runs"] if n["node_id"] == "r"] == [0, 1]
    assert runs_of(d, "ds")[0]["output_json"] == {"q": "one", "a": 1}


def test_every_item_has_its_own_node_runs_and_iteration_counter(tmp_path):
    reg, mock = scripted_registry()
    with engine(tmp_path, registry=reg) as c:
        gid = c.post("/graphs", json=distill(papers(tmp_path, "BA"))).json()["id"]  # files a, b: sorted by name
        d = drive(c, c.post("/runs", json={"graph_id": gid}).json()["id"])
    students = [(n["item_index"], n["iteration"]) for n in d["node_runs"] if n["node_id"] == "student" and n["status"] == "completed"]
    assert students == [(0, 0), (1, 0), (1, 1), (1, 2)]  # iterations restart for each item
    assert d["calls"] == len(mock.prompts) == 1 + 1 + 3 + 3  # student+grader for A; student x3 + grader x3 for B


def test_a_failing_item_does_not_stop_the_others_but_three_in_a_row_do(tmp_path):
    folder = papers(tmp_path, "ABCDE")
    flaky = session("r", input_template="{{inputs.p}}", params={"mock_error": "other"})
    body = graph([dataset(folder), flaky], [edge("e", "ds", "r", **{"as": "p"})])
    with engine(tmp_path / "d1") as c:
        d = run(c, body)
    assert d["status"] == "failed" and "연속 3개" in d["error"]
    assert [i["status"] for i in d["items"]] == ["failed", "failed", "failed", "pending", "pending"]

    ok = session("r", input_template="{{inputs.p}}")
    body = graph([dataset(folder), ok, session("s", input_template="{{inputs.r}}", params={"mock_error": "other"})],
                 [edge("e", "ds", "r", **{"as": "p"}), edge("e2", "r", "s", **{"as": "r"})])
    with engine(tmp_path / "d2") as c:
        d = run(c, body, item_limit=2)
    assert d["status"] == "failed" and "모든 항목이 실패" in d["error"]


def test_one_failed_item_among_good_ones_leaves_the_run_completed(tmp_path):
    reg, _ = scripted_registry()

    class Picky(Scripted):
        async def run(self, inp):
            if "paper-B" in inp.prompt and inp.output_format != "json":
                inp.params["mock_error"] = "other"
            return await super().run(inp)

    reg = RunnerRegistry()
    reg.register(Picky())
    with engine(tmp_path, registry=reg) as c:
        gid = c.post("/graphs", json=distill(papers(tmp_path))).json()["id"]
        d = drive(c, c.post("/runs", json={"graph_id": gid}).json()["id"])
    assert d["status"] == "completed"
    assert [i["status"] for i in d["items"]] == ["completed", "failed", "completed"]
    assert "Mock" in d["items"][1]["error"] or "student" in d["items"][1]["error"]


def test_a_missing_dataset_path_still_fails_the_run_with_the_message(tmp_path):
    ds = {"id": "ds", "type": "dataset", "label": "d", "config": {"source": "folder", "path": str(tmp_path / "nope")}}
    with engine(tmp_path / "data") as c:
        d = run(c, graph([ds, session("r")], [edge("e1", "ds", "r")]))
    assert d["status"] == "failed" and "찾을 수 없습니다" in d["error"] and d["item_count"] == 0


# ------------------------------------------------------------------------------- pause / resume / branch with items


def test_pause_and_resume_in_a_new_engine_goes_through_every_item_exactly_once(tmp_path):
    folder = papers(tmp_path, "ABC")
    body = graph([dataset(folder),
                  session("s1", input_template="1:{{inputs.p}}", params={"mock_delay_ms": 120}),
                  session("s2", input_template="2:{{inputs.a}}", params={"mock_delay_ms": 120})],
                 [edge("e1", "ds", "s1", **{"as": "p"}), edge("e2", "s1", "s2", **{"as": "a"})])
    reg1, m1 = CountingMock(), None
    registry = RunnerRegistry()
    registry.register(reg1)
    with engine(tmp_path / "data", registry=registry) as c:
        gid = c.post("/graphs", json=body).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        wait_for(c, run_id, lambda d: any(n["item_index"] == 1 for n in d["node_runs"]))  # item 1 has begun
        assert c.post(f"/runs/{run_id}/pause").status_code == 200
        paused = wait_for(c, run_id, lambda d: d["status"] == "paused")
        assert paused["items_done"] >= 1 and paused["item_count"] == 3
        state = json.loads((tmp_path / "data" / "runs" / run_id / "state.json").read_text(encoding="utf-8"))
        assert state["items"]["0"] == "completed" and state["item_index"] in (1, 2)
    first_calls = list(reg1.calls)

    reg2 = CountingMock()
    registry2 = RunnerRegistry()
    registry2.register(reg2)
    with engine(tmp_path / "data", registry=registry2) as c:
        assert c.post(f"/runs/{run_id}/resume").status_code == 200
        d = wait(c, run_id)
    assert d["status"] == "completed" and all(i["status"] == "completed" for i in d["items"])
    assert sorted(first_calls + reg2.calls) == sorted(f"{s}:{x}" for s in "1" for x in ["paper-A", "paper-B", "paper-C"]) + sorted(
        f"2:[mock] 1:paper-{k}" for k in "ABC")
    assert d["calls"] == 6  # nothing was called twice


def test_branch_reuses_the_human_decision_and_asks_nobody_again(tmp_path):
    reg, _ = scripted_registry()
    with engine(tmp_path, registry=reg) as c:
        gid = c.post("/graphs", json=distill(papers(tmp_path, "AB"), once=False)).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        drive(c, run_id)
        res = c.post(f"/runs/{run_id}/branch", json={"node_id": "approve", "force": True, "item_index": 1})
        assert res.status_code == 201, res.text
        new_id = res.json()["id"]
        d = wait(c, new_id)  # no question: it would never end otherwise
        assert c.post(f"/runs/{run_id}/branch", json={"node_id": "approve", "force": True, "item_index": 9}).status_code == 422
    assert d["status"] == "completed" and d["kind"] == "branch"
    assert [i["item_index"] for i in d["items"]] == [1] and d["items"][0]["label"] == "b.md"
    human = runs_of(d, "approve")
    assert [(n["status"], n["output_json"]["source"]) for n in human] == [("completed", "reused")]
    reused = {n["node_id"] for n in d["node_runs"] if n["status"] == "reused"}
    assert {"ds", "student", "grader"} <= reused and d["calls"] == 0  # earlier nodes were not called again
    assert len(export_lines(tmp_path, new_id)) == 1


# ------------------------------------------------------------------------------- `required` edges


def gated(required: bool | None) -> dict:
    gate = session("gate", output_format="json", output_schema=GRADE_SCHEMA, params={"mock_responses": [{"score": 10, "feedback": ""}]})
    return graph([session("a", params={"mock_responses": ["ctx"]}), gate, session("z", input_template="{{inputs.a}}|{{inputs.g}}")],
                 [edge("e1", "a", "z", **{"as": "a"}),
                  edge("e2", "gate", "z", **{"as": "g", "condition": "score >= 85", **({"required": required} if required is not None else {})})])


def test_a_required_edge_whose_condition_is_false_skips_the_node_even_if_other_inputs_arrived(client):
    d = run(client, gated(True))
    assert d["status"] == "completed" and runs_of(d, "z")[0]["status"] == "skipped"


def test_without_required_one_active_input_is_enough(client):
    d = run(client, gated(None))
    z = runs_of(d, "z")[0]
    assert z["status"] == "completed" and z["rendered_prompt"] == "ctx|"


# ------------------------------------------------------------------------------- validation


def issues(body: dict) -> list[str]:
    return [i.message for i in validate_graph(GraphBody.model_validate(body)) if i.level == "error"]


def test_export_is_checked(tmp_path):
    folder = papers(tmp_path)
    base = distill(folder)
    assert issues(base) == []

    def with_export(**cfg):
        g = json.loads(json.dumps(base))
        next(n for n in g["nodes"] if n["id"] == "out")["config"].update(cfg)
        return g

    assert any("이름" in m for m in issues(with_export(name="a/b")))
    assert any("내보낼 정거장" in m for m in issues(with_export(source_node="ghost")))
    assert any("점수 정거장이 그래프에 없습니다" in m for m in issues(with_export(score_node="ghost")))
    assert any("조건식" in m for m in issues(with_export(condition="score >")))
    assert any("점수 정거장" in m for m in issues(with_export(score_node="", condition="score >= 1")))  # nothing to judge by
    assert any("nope" in m and "스키마" in m for m in issues(with_export(condition="nope >= 1")))
    g = json.loads(json.dumps(base))
    g["edges"] = [e for e in g["edges"] if e["id"] != "e7"]  # export not connected behind its source any more
    assert any("뒤에 이어야" in m for m in issues(g))


def test_only_one_dataset_per_graph(tmp_path):
    folder = papers(tmp_path)
    second = dict(dataset(folder), id="ds2")
    errs = issues(graph([dataset(folder), second, session("r")], [edge("e", "ds", "r")]))
    assert sum("하나만" in m for m in errs) == 2


def test_unknown_export_keys_are_rejected(client):
    bad = graph([{"id": "x", "type": "export", "label": "x", "config": {"format": "csv"}}], [])
    assert client.post("/graphs", json=bad).status_code == 422


# ------------------------------------------------------------------------------- template + samples

TEMPLATES = Path(__file__).resolve().parents[3] / "templates"


def test_the_distill_template_validates_without_errors_and_has_the_planned_shape():
    body = GraphBody.model_validate(json.loads((TEMPLATES / "distill-loop.json").read_text(encoding="utf-8")))
    assert [i.message for i in validate_graph(body) if i.level == "error"] == []
    kinds = {n.id: n.type for n in body.nodes}
    assert sorted(kinds.values()) == ["checkpoint", "dataset", "export", "human", "session", "session", "session"]
    by_id = {n.id: n for n in body.nodes}
    student, grader, verify = by_id["student"], by_id["grader"], by_id["verify"]
    assert (student.config.runner, student.config.model) == ("ollama", "")
    assert (grader.config.runner, grader.config.model, grader.config.output_format) == ("claude_code", "sonnet", "json")
    assert (verify.config.runner, verify.config.model) == ("claude_code", "opus")
    loop = next(e for e in body.edges if e.type == "loop")
    assert (loop.source, loop.target, loop.config.condition, loop.config.max_iterations) == ("grader", "student", "score < 85", 5)
    assert by_id["approve"].config.once_per_run is True
    assert by_id["export"].config.format == "chat"


def test_the_distill_template_runs_end_to_end_when_the_models_are_mocked(tmp_path):
    """Same template, models swapped for the scripted mock: the wiring (gates, loop, approval, export) works."""
    body = json.loads((TEMPLATES / "distill-loop.json").read_text(encoding="utf-8"))
    papers_dir = tmp_path / "papers"
    papers_dir.mkdir()
    for k in "AB":
        (papers_dir / f"{k.lower()}.md").write_text(f"paper-{k}", encoding="utf-8")
    for n in body["nodes"]:
        if n["id"] == "ds":
            n["config"]["path"] = str(papers_dir)
        if n["type"] == "session":
            n["config"].update(runner="mock", model="")
    reg = RunnerRegistry()

    class Template(MockRunner):
        async def run(self, inp):
            key = "A" if "paper-A" in inp.prompt else "B"
            if inp.output_format == "json" and "ok" in (inp.output_schema or {}).get("properties", {}):
                inp.params["mock_responses"] = [{"ok": True, "reason": "fine"}]
            elif inp.output_format == "json":
                score = 90 if key == "A" or inp.iteration >= 1 else 40
                inp.params["mock_responses"] = [{"score": score, "feedback": "더 구체적으로", "errors": []}]
            else:
                inp.params["mock_responses"] = [f"요약-{key}-{inp.iteration}"]
            return await super().run(inp)

    reg.register(Template())
    with engine(tmp_path / "data", registry=reg) as c:
        gid = c.post("/graphs", json=body).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        d = drive(c, run_id)
    assert d["status"] == "completed", d.get("error")
    assert [(i["attempts"], i["passed"]) for i in d["items"]] == [(1, True), (2, True)]
    lines = export_lines(tmp_path / "data", run_id, "distill")
    assert len(lines) == 2 and lines[1]["messages"][-1]["content"] == "요약-B-1"
    assert [c["reason"] for c in d["checkpoints"]].count("checkpoint_node") == 2


def test_sample_papers_are_copied_once_and_never_overwritten(client, tmp_path):
    first = client.post("/samples/papers").json()
    assert len(first["copied"]) == 3 and first["skipped"] == [] and first["path"] == "data/datasets/papers"
    dest = Path(client.app.state.data_dir) / "datasets" / "papers"
    files = sorted(dest.glob("*.md"))
    assert len(files) == 3
    files[0].write_text("내가 고친 내용", encoding="utf-8")
    second = client.post("/samples/papers").json()
    assert second["copied"] == [] and len(second["skipped"]) == 3
    assert files[0].read_text(encoding="utf-8") == "내가 고친 내용"


def test_sample_papers_say_they_are_fictional():
    for f in sorted((TEMPLATES / "sample-data" / "papers").glob("*.md")):
        lines = f.read_text(encoding="utf-8").splitlines()
        assert "가상" in lines[0] and "실제 논문이 아닙니다" in lines[0], f.name
        assert 10 <= len(lines) <= 20, f.name


# ------------------------------------------------------------------------------- the old behaviour stays


def test_a_graph_without_a_dataset_is_still_one_plain_run(client):
    d = run(client, graph([session("a"), session("b")], [edge("e", "a", "b")]))
    assert d["status"] == "completed" and d["items"] == [] and d["item_count"] == 0
    assert {n["item_index"] for n in d["node_runs"]} == {0}


def test_cli_auto_approve_answers_human_nodes(tmp_path, capsys):
    from agentloom.cli import EXIT_OK, main

    body = graph([session("a", params={"mock_responses": ["x"]}), {"id": "h", "type": "human", "label": "h", "config": {}}],
                 [edge("e", "a", "h")])
    f = tmp_path / "g.ells.json"
    f.write_text(json.dumps(body), encoding="utf-8")
    assert main(["run", str(f), "--data-dir", str(tmp_path / "data"), "--auto-approve"]) == EXIT_OK
    assert "approve" in capsys.readouterr().out
