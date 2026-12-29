"""Execution engine tests with the mock runner: scheduling, loops, failure, cancel, budgets, records."""

import json
import re
import sqlite3
import time

from conftest import edge, graph, session

TERMINAL = ("completed", "failed", "cancelled", "paused_budget")


def start(client, body: dict, **config):
    gid = client.post("/graphs", json=body).json()["id"]
    res = client.post("/runs", json={"graph_id": gid, **config})
    assert res.status_code == 201, res.text
    return res.json()["id"]


def wait(client, run_id: str, timeout: float = 10.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        detail = client.get(f"/runs/{run_id}").json()
        if detail["status"] in TERMINAL:
            return detail
        time.sleep(0.02)
    raise AssertionError(f"run did not finish: {client.get(f'/runs/{run_id}').json()['status']}")


def run(client, body: dict, **config) -> dict:
    return wait(client, start(client, body, **config))


def events_of(client, run_id: str) -> list[dict]:
    """All events of a finished run (the bus replays its history to a late subscriber, then closes)."""
    out = []
    with client.websocket_connect(f"/ws/runs/{run_id}") as ws:
        while True:
            try:
                out.append(ws.receive_json())
            except Exception:
                return out


def runs_of(detail: dict, node_id: str) -> list[dict]:
    return [n for n in detail["node_runs"] if n["node_id"] == node_id]


def reviewer(*replies, **extra):
    schema = {"type": "object", "properties": {"approved": {"type": "boolean"}, "feedback": {"type": "string"}},
              "required": ["approved", "feedback"]}
    params = {"mock_responses": list(replies)}
    return session("reviewer", output_format="json", output_schema=schema, params=params, **extra)


# ----------------------------------------------------------------------------------- linear


def test_linear_three_nodes_run_in_order_and_pass_outputs_on(client):
    body = graph(
        [session("a", params={"mock_responses": ["alpha"]}, input_template="start"),
         session("b", params={"mock_responses": ["beta"]}, input_template="got {{inputs.a}}"),
         session("c", input_template="b said: {{inputs.b}}")],
        [edge("e1", "a", "b", **{"as": "a"}), edge("e2", "b", "c", **{"as": "b"})],
    )
    detail = run(client, body)
    assert detail["status"] == "completed"
    assert [n["node_id"] for n in detail["node_runs"]] == ["a", "b", "c"]
    assert [n["status"] for n in detail["node_runs"]] == ["completed"] * 3
    assert detail["node_runs"][1]["rendered_prompt"] == "got alpha"
    assert detail["node_runs"][2]["output_text"] == "[mock] b said: beta"
    assert detail["calls"] == 3 and detail["tokens_in"] > 0

    names = [e["type"] for e in events_of(client, detail["id"])]
    assert names == ["run_started"] + ["node_started", "node_finished"] * 3 + ["run_finished"]


def test_input_without_template_becomes_headed_sections(client):
    body = graph([session("a", params={"mock_responses": ["one"]}), session("b", params={"mock_responses": ["two"]}),
                  {"id": "c", "type": "session", "label": "c", "config": {"runner": "mock"}}],
                 [edge("e1", "a", "c", **{"as": "x"}), edge("e2", "b", "c", **{"as": "y"})])
    detail = run(client, body)
    assert runs_of(detail, "c")[0]["rendered_prompt"] == "## x\none\n\n## y\ntwo"


# ----------------------------------------------------------------------------------- loops


def coder_reviewer(replies, max_iterations=5):
    return graph(
        [session("coder", input_template="plan; feedback=[{{inputs.feedback}}]"), reviewer(*replies)],
        [edge("e1", "coder", "reviewer", **{"as": "code"}),
         edge("e2", "reviewer", "coder", "loop", **{"as": "feedback", "mode": "field", "field": "feedback",
                                                     "condition": "approved == false", "max_iterations": max_iterations})],
    )


def test_loop_repeats_until_the_condition_stops_holding(client):
    replies = [{"approved": False, "feedback": "fix A"}, {"approved": False, "feedback": "fix B"},
               {"approved": True, "feedback": "ok"}]
    detail = run(client, coder_reviewer(replies))
    assert detail["status"] == "completed"
    coder, rev = runs_of(detail, "coder"), runs_of(detail, "reviewer")
    assert [n["iteration"] for n in coder] == [0, 1, 2] and [n["iteration"] for n in rev] == [0, 1, 2]
    assert "feedback=[]" in coder[0]["rendered_prompt"]  # nothing to react to on the first pass
    assert "feedback=[fix A]" in coder[1]["rendered_prompt"]
    assert "feedback=[fix B]" in coder[2]["rendered_prompt"]
    assert rev[2]["output_json"] == {"approved": True, "feedback": "ok"}

    events = events_of(client, detail["id"])
    loops = [e for e in events if e["type"] == "loop_iteration"]
    assert [(e["iteration"], e["max_iterations"]) for e in loops] == [(1, 5), (2, 5)]
    assert not [e for e in events if e["type"] == "loop_limit"]


def test_loop_exits_when_max_iterations_is_reached(client):
    always_no = [{"approved": False, "feedback": f"no {i}"} for i in range(10)]
    detail = run(client, coder_reviewer(always_no, max_iterations=2))
    assert detail["status"] == "completed"
    assert len(runs_of(detail, "coder")) == 3 and len(runs_of(detail, "reviewer")) == 3  # first pass + 2 loop-backs
    events = events_of(client, detail["id"])
    assert [e["iteration"] for e in events if e["type"] == "loop_iteration"] == [1, 2]
    limit = [e for e in events if e["type"] == "loop_limit"]
    assert len(limit) == 1 and limit[0]["max_iterations"] == 2


def test_conditions_are_evaluated_on_json_fields(client):
    """score < 85 loops, score >= 85 leaves; the field comes from the node's JSON output."""
    schema = {"type": "object", "properties": {"score": {"type": "number"}}, "required": ["score"]}
    grader = session("grader", output_format="json", output_schema=schema,
                     params={"mock_responses": [{"score": 40}, {"score": 84.9}, {"score": 85}]})
    body = graph([session("student"), grader],
                 [edge("e1", "student", "grader"), edge("e2", "grader", "student", "loop", condition="score < 85", max_iterations=9)])
    detail = run(client, body)
    assert [n["output_json"]["score"] for n in runs_of(detail, "grader")] == [40, 84.9, 85]
    assert len(runs_of(detail, "student")) == 3


def test_loop_reruns_only_the_stretch_between_target_and_source(client):
    """pre -> a -> b -> post, loop b -> a: `pre` runs once, `post` once after the loop is over."""
    schema = {"type": "object", "properties": {"again": {"type": "boolean"}}, "required": ["again"]}
    b = session("b", output_format="json", output_schema=schema,
                params={"mock_responses": [{"again": True}, {"again": False}]})
    body = graph([session("pre"), session("a"), b, session("post")],
                 [edge("e1", "pre", "a"), edge("e2", "a", "b"), edge("e3", "b", "post"),
                  edge("e4", "b", "a", "loop", condition="again == true", max_iterations=3)])
    detail = run(client, body)
    counts = {n: len(runs_of(detail, n)) for n in ("pre", "a", "b", "post")}
    assert counts == {"pre": 1, "a": 2, "b": 2, "post": 1}
    order = [n["node_id"] for n in detail["node_runs"]]
    assert order == ["pre", "a", "b", "a", "b", "post"]


# ----------------------------------------------------------------------------------- branching


def test_edge_condition_chooses_a_branch_and_skips_the_other(client):
    schema = {"type": "object", "properties": {"score": {"type": "number"}}, "required": ["score"]}
    grader = session("grader", output_format="json", output_schema=schema, params={"mock_responses": [{"score": 90}]})
    body = graph([grader, session("pass_path"), session("retry_path")],
                 [edge("e1", "grader", "pass_path", condition="score >= 85"),
                  edge("e2", "grader", "retry_path", condition="score < 85")])
    detail = run(client, body)
    assert detail["status"] == "completed"
    status = {n["node_id"]: n["status"] for n in detail["node_runs"]}
    assert status == {"grader": "completed", "pass_path": "completed", "retry_path": "skipped"}
    assert "node_skipped" in [e["type"] for e in events_of(client, detail["id"])]


# ----------------------------------------------------------------------------------- failure


def test_failing_node_ends_the_run_and_later_nodes_do_not_run(client):
    body = graph([session("a"), session("b", params={"mock_error": "unavailable"}), session("c")],
                 [edge("e1", "a", "b"), edge("e2", "b", "c")])
    detail = run(client, body)
    assert detail["status"] == "failed"
    assert [(n["node_id"], n["status"]) for n in detail["node_runs"]] == [("a", "completed"), ("b", "failed")]
    assert "unavailable" in detail["node_runs"][1]["error"]
    assert "b" in detail["error"]
    failed = [e for e in events_of(client, detail["id"]) if e["type"] in ("node_failed", "run_failed")]
    assert [e["type"] for e in failed] == ["node_failed", "run_failed"]
    assert failed[1]["kind"] == "unavailable" and failed[1]["node_id"] == "b"


def test_json_reply_that_breaks_the_schema_is_a_bad_output_failure(client):
    body = graph([reviewer({"approved": "yes"})], [])
    detail = run(client, body)
    assert detail["status"] == "failed"
    assert "bad_output" in detail["node_runs"][0]["error"]


def test_graph_with_errors_is_refused_with_the_issue_list(client):
    body = graph([session("a"), session("b")], [edge("e1", "a", "b"), edge("e2", "b", "a")])
    gid = client.post("/graphs", json=body).json()["id"]
    res = client.post("/runs", json={"graph_id": gid})
    assert res.status_code == 422
    detail = res.json()["detail"]
    assert "오류" in detail["message"] and any("순환" in i["message"] for i in detail["issues"])
    assert client.get("/runs").json() == []  # nothing was created


def test_unknown_graph_and_unknown_run(client):
    assert client.post("/runs", json={"graph_id": "g_nope"}).status_code == 404
    assert client.get("/runs/r_nope").status_code == 404
    assert client.post("/runs/r_nope/cancel").status_code == 404


def test_a_stage_node_needs_an_export_or_stage_before_it(client):
    body = graph([session("a"), {"id": "r", "type": "train", "label": "r", "config": {}}], [edge("e1", "a", "r")])
    gid = client.post("/graphs", json=body).json()["id"]
    res = client.post("/runs", json={"graph_id": gid})
    assert res.status_code == 422 and "내보내기" in res.text


# ----------------------------------------------------------------------------------- cancel


def test_cancel_stops_a_running_node_and_marks_everything_cancelled(client):
    body = graph([session("slow", params={"mock_delay_ms": 30000}), session("after")], [edge("e1", "slow", "after")])
    run_id = start(client, body)
    deadline = time.time() + 5
    while time.time() < deadline:
        nodes = client.get(f"/runs/{run_id}").json()["node_runs"]
        if nodes and nodes[0]["status"] == "running":
            break
        time.sleep(0.02)
    else:
        raise AssertionError("node never started")

    began = time.time()
    res = client.post(f"/runs/{run_id}/cancel")
    assert res.status_code == 200 and res.json()["status"] == "cancelled"
    assert time.time() - began < 5  # did not wait for the 30 s delay
    detail = client.get(f"/runs/{run_id}").json()
    assert [(n["node_id"], n["status"]) for n in detail["node_runs"]] == [("slow", "cancelled")]
    assert "run_cancelled" in [e["type"] for e in events_of(client, run_id)]
    assert client.post(f"/runs/{run_id}/cancel").status_code == 409  # already over


# ----------------------------------------------------------------------------------- budgets


def chain(n: int):
    ids = [f"n{i}" for i in range(n)]
    return graph([session(i) for i in ids], [edge(f"e{i}", ids[i], ids[i + 1]) for i in range(n - 1)])


def test_max_calls_pauses_the_run_after_the_node_that_reaches_it(client):
    detail = run(client, chain(4), max_calls=2)
    assert detail["status"] == "paused_budget"
    assert [n["node_id"] for n in detail["node_runs"]] == ["n0", "n1"]
    assert detail["calls"] == 2 and "호출" in detail["paused_reason"]
    paused = [e for e in events_of(client, detail["id"]) if e["type"] == "run_paused"]
    assert len(paused) == 1 and paused[0]["reason"] == "budget"


def test_max_tokens_and_max_cost_also_pause(client):
    assert run(client, chain(3), max_tokens=1)["status"] == "paused_budget"
    # the mock costs $0, so a cost budget is never reached and the run completes
    assert run(client, chain(3), max_cost_usd=0.01)["status"] == "completed"


def test_a_budget_reached_by_the_last_node_does_not_pause(client):
    detail = run(client, chain(3), max_calls=3)
    assert detail["status"] == "completed" and detail["calls"] == 3


def test_budget_counts_loop_iterations(client):
    always_no = [{"approved": False, "feedback": "again"} for _ in range(10)]
    detail = run(client, coder_reviewer(always_no, max_iterations=9), max_calls=5)
    assert detail["status"] == "paused_budget" and detail["calls"] == 5


# ----------------------------------------------------------------------------------- records


def test_every_model_call_is_recorded_for_observability(client):
    detail = run(client, graph([session("a", role="be brief", input_template="hello {{inputs.x}}", model="m1",
                                        params={"mock_responses": ["r1"]})], []))
    n = detail["node_runs"][0]
    assert n["rendered_prompt"] == "hello " and n["output_text"] == "r1"
    assert n["attempt"] == 1 and n["retry_reason"] is None
    assert json.loads(n["raw_response"])["reply"] == "r1"
    assert re.fullmatch(r"[0-9a-f]{64}", n["input_hash"])
    assert n["runner"] == "mock" and n["model"] == "m1" and n["duration_ms"] >= 0
    assert n["started_at"] and n["finished_at"]


def test_input_hash_depends_on_the_rendered_prompt_and_settings_only(client):
    def hash_of(**cfg):
        return run(client, graph([session("a", **cfg)], []))["node_runs"][0]["input_hash"]

    base = hash_of(input_template="same")
    assert hash_of(input_template="same") == base
    assert hash_of(input_template="other") != base
    assert hash_of(input_template="same", role="r") != base
    assert hash_of(input_template="same", model="m") != base
    assert hash_of(input_template="same", params={"seed": 1}) != base


def test_texts_over_10kb_go_to_files_and_come_back_whole(client, tmp_path):
    big = "x" * 20000
    detail = run(client, graph([session("a", params={"mock_responses": [big]})], []))
    n = detail["node_runs"][0]
    assert n["output_text"] == big  # the API reads the file back

    con = sqlite3.connect(tmp_path / "agentloom.db")
    text, path = con.execute("select output_text, output_text_path from node_runs where id=?", (n["id"],)).fetchone()
    con.close()
    assert text is None and path
    assert (tmp_path / path).read_text(encoding="utf-8") == big
    assert f"runs/{detail['id']}/" in path


def test_each_run_gets_its_own_shared_workdir(client, tmp_path):
    detail = run(client, graph([session("a")], []))
    assert (tmp_path / "runs" / detail["id"] / "shared").is_dir()


def test_workdir_outside_the_run_folder_is_refused(client):
    detail = run(client, graph([session("a", workdir="../../escape")], []))
    assert detail["status"] == "failed" and "작업 폴더" in detail["error"]


def test_dataset_node_hands_over_one_item(client, tmp_path):
    folder = tmp_path / "papers"
    folder.mkdir()
    (folder / "b.md").write_text("second paper", encoding="utf-8")
    (folder / "a.md").write_text("첫 번째 논문", encoding="utf-8")
    ds = {"id": "ds", "type": "dataset", "label": "papers", "config": {"source": "folder", "path": str(folder), "glob": "*.md"}}
    detail = run(client, graph([ds, session("reader", input_template="read: {{inputs.paper}}")],
                               [edge("e1", "ds", "reader", **{"as": "paper"})]))
    assert detail["status"] == "completed"
    assert runs_of(detail, "reader")[0]["rendered_prompt"] == "read: 첫 번째 논문"


def test_dataset_with_missing_path_fails_with_a_clear_message(client):
    ds = {"id": "ds", "type": "dataset", "label": "d", "config": {"source": "folder", "path": "no/such/dir"}}
    detail = run(client, graph([ds, session("r")], [edge("e1", "ds", "r")]))
    assert detail["status"] == "failed" and "찾을 수 없습니다" in detail["error"]


def test_human_waits_for_an_answer_and_checkpoint_passes_its_input_through(client):
    body = graph([session("a", params={"mock_responses": ["payload"]}),
                  {"id": "h", "type": "human", "label": "h", "config": {}},
                  {"id": "c", "type": "checkpoint", "label": "c", "config": {}},
                  session("z", input_template="{{inputs.c}}")],
                 [edge("e1", "a", "h"), edge("e2", "h", "c"), edge("e3", "c", "z", **{"as": "c"})])
    run_id = start(client, body)
    deadline = time.time() + 10
    while client.get(f"/runs/{run_id}").json()["status"] != "waiting_human" and time.time() < deadline:
        time.sleep(0.02)
    waiting = client.get(f"/runs/{run_id}").json()
    assert waiting["status"] == "waiting_human" and waiting["pending_human"]["node_id"] == "h"
    assert client.post(f"/runs/{run_id}/human/h", json={"decision": "approve"}).status_code == 200
    detail = wait(client, run_id)
    assert detail["status"] == "completed" and runs_of(detail, "z")[0]["rendered_prompt"] == "payload"


def test_list_runs_and_filter_by_graph(client):
    gid = client.post("/graphs", json=graph([session("a")], [])).json()["id"]
    for _ in range(2):
        wait(client, client.post("/runs", json={"graph_id": gid}).json()["id"])
    other = client.post("/graphs", json=graph([session("a")], [])).json()["id"]
    wait(client, client.post("/runs", json={"graph_id": other}).json()["id"])
    assert len(client.get("/runs").json()) == 3
    assert len(client.get("/runs", params={"graph_id": gid}).json()) == 2


def test_unfinished_runs_are_marked_interrupted_after_a_restart(tmp_path):
    from fastapi.testclient import TestClient

    from agentloom.app import create_app

    app = create_app(tmp_path)
    with TestClient(app) as c:
        gid = c.post("/graphs", json=graph([session("a")], [])).json()["id"]
    run_id = app.state.services.runs.create_run(gid, 1, __import__("agentloom.runtime.models", fromlist=["RunConfig"]).RunConfig())
    app.state.services.runs.set_status(run_id, "running")
    app.state.services.engine.dispose()

    app2 = create_app(tmp_path)  # "restart"
    with TestClient(app2) as c:
        detail = c.get(f"/runs/{run_id}").json()
    app2.state.services.engine.dispose()
    assert detail["status"] == "interrupted" and detail["resumable"] and "다시 시작" in detail["paused_reason"]


def test_websocket_for_unknown_run_is_refused(client):
    import pytest
    from starlette.websockets import WebSocketDisconnect

    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/runs/r_nope"):
            pass
