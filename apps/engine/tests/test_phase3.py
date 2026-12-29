"""Phase 3: state.json + checkpoints, pause/resume across engine restarts, run history, node rerun, branch, prune."""

import json
import sqlite3
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient
from test_runs import coder_reviewer, events_of, run, runs_of, start, wait

from agentloom.app import create_app
from agentloom.cli import EXIT_OK, main
from agentloom.runners.base import RunnerRegistry
from agentloom.runners.mock import MockRunner
from agentloom.storage.db import make_engine
from conftest import edge, graph, session


@contextmanager
def engine(data_dir, **kw):
    """One engine process: the app and its database connections. Leaving the block is an engine stop."""
    app = create_app(data_dir, **kw)
    with TestClient(app) as c:
        yield c
    app.state.services.engine.dispose()


def chain(n: int, delay_ms: int = 0, prefix: str = "n"):
    """n0 -> n1 -> ... each node answers `r<i>` and its prompt is the previous answer, so a repeated or
    skipped call would show in the recorded prompts."""
    nodes = [session(f"{prefix}0", input_template="start", params={"mock_delay_ms": delay_ms, "mock_responses": ["r0"]})]
    edges = []
    for i in range(1, n):
        nodes.append(session(f"{prefix}{i}", input_template="from {{inputs.p}}",
                             params={"mock_delay_ms": delay_ms, "mock_responses": [f"r{i}"]}))
        edges.append(edge(f"e{i}", f"{prefix}{i - 1}", f"{prefix}{i}", **{"as": "p"}))
    return graph(nodes, edges)


def record(detail: dict) -> list[tuple]:
    """What a finished run produced, in order, independent of run ids and timing."""
    return [(n["node_id"], n["iteration"], n["rendered_prompt"], n["output_text"], n["input_hash"])
            for n in detail["node_runs"] if n["status"] == "completed"]


def wait_for(client, run_id: str, predicate, timeout: float = 10.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        d = client.get(f"/runs/{run_id}").json()
        if predicate(d):
            return d
        time.sleep(0.02)
    raise AssertionError(f"condition not reached; run is {client.get(f'/runs/{run_id}').json()['status']}")


def node_status(d: dict, node_id: str) -> str | None:
    rows = runs_of(d, node_id)
    return rows[-1]["status"] if rows else None


class CountingMock(MockRunner):
    """Mock runner that counts model calls per rendered prompt, to prove what was (not) called again."""

    def __init__(self) -> None:
        self.calls: list[str] = []

    async def run(self, inp):
        self.calls.append(inp.prompt)
        return await super().run(inp)


def counting_registry() -> tuple[RunnerRegistry, CountingMock]:
    reg, mock = RunnerRegistry(), CountingMock()
    reg.register(mock)
    return reg, mock


# ------------------------------------------------------------------------------- pause / resume


def test_pause_after_the_third_node_then_resume_in_a_new_engine_gives_the_uninterrupted_result(tmp_path):
    body = chain(5, delay_ms=150)
    with engine(tmp_path) as c1:
        gid = c1.post("/graphs", json=body).json()["id"]
        run_id = c1.post("/runs", json={"graph_id": gid}).json()["id"]
        wait_for(c1, run_id, lambda d: node_status(d, "n2") == "running")  # the third node is in flight
        assert c1.post(f"/runs/{run_id}/pause").status_code == 200
        paused = wait_for(c1, run_id, lambda d: d["status"] == "paused")
        assert [n["node_id"] for n in paused["node_runs"]] == ["n0", "n1", "n2"] and paused["calls"] == 3
        assert paused["resumable"] and "일시정지" in paused["paused_reason"]
        assert [c["reason"] for c in paused["checkpoints"]] == ["pause"]
        assert (tmp_path / "runs" / run_id / "state.json").exists()
        assert "run_paused" in [e["type"] for e in events_of(c1, run_id)]

    with engine(tmp_path) as c2:  # a brand-new engine object over the same data folder
        assert c2.get(f"/runs/{run_id}").json()["status"] == "paused"  # a paused run stays paused after a restart
        assert c2.post(f"/runs/{run_id}/resume").status_code == 200
        resumed = wait(c2, run_id)
        baseline = run(c2, body)  # the same graph, never interrupted

    assert resumed["status"] == "completed"
    assert record(resumed) == record(baseline)
    assert resumed["calls"] == 5 and len(resumed["node_runs"]) == 5  # nothing was called twice
    assert resumed["finished_at"] and resumed["error"] is None


def test_engine_restart_during_a_run_marks_it_interrupted_and_resume_finishes_it(tmp_path):
    body = chain(5, delay_ms=300)
    with engine(tmp_path) as c1:
        gid = c1.post("/graphs", json=body).json()["id"]
        run_id = c1.post("/runs", json={"graph_id": gid}).json()["id"]
        wait_for(c1, run_id, lambda d: node_status(d, "n1") == "running")
    # leaving the block stopped the engine in the middle of n1

    with engine(tmp_path) as c2:
        d = c2.get(f"/runs/{run_id}").json()
        assert d["status"] == "interrupted" and d["resumable"]
        assert [(n["node_id"], n["status"]) for n in d["node_runs"]] == [("n0", "completed"), ("n1", "interrupted")]
        assert "중단" in d["node_runs"][1]["error"]
        assert c2.post(f"/runs/{run_id}/resume").status_code == 200
        done = wait(c2, run_id)
        baseline = run(c2, body)

    assert done["status"] == "completed"
    assert record(done) == record(baseline)
    assert len(runs_of(done, "n0")) == 1  # the finished node was not run again
    assert [n["status"] for n in runs_of(done, "n1")] == ["interrupted", "completed"]
    assert done["calls"] == 5


def test_a_run_left_running_in_the_database_becomes_interrupted_at_start(tmp_path):
    with engine(tmp_path) as c:
        gid = c.post("/graphs", json=chain(2)).json()["id"]
        services = c.app.state.services
        rid = services.runs.create_run(gid, 1, __import__("agentloom.runtime.models", fromlist=["RunConfig"]).RunConfig())
        services.runs.set_status(rid, "running")
    with engine(tmp_path) as c:
        d = c.get(f"/runs/{rid}").json()
        assert d["status"] == "interrupted" and d["resumable"]
        assert c.post(f"/runs/{rid}/resume").status_code == 200  # no state.json yet: starts from the first node
        assert wait(c, rid)["status"] == "completed"


def test_pause_resume_and_checkpoint_refusals(client):
    assert client.post("/runs/r_nope/pause").status_code == 404
    assert client.post("/runs/r_nope/resume").status_code == 404
    assert client.post("/runs/r_nope/checkpoint").status_code == 404
    done = run(client, chain(2))
    assert client.post(f"/runs/{done['id']}/pause").status_code == 409  # not going
    assert client.post(f"/runs/{done['id']}/resume").status_code == 409  # nothing to continue
    assert client.post(f"/runs/{done['id']}/checkpoint").status_code == 409


def test_pause_requested_during_the_last_node_just_completes(client):
    run_id = start(client, chain(2, delay_ms=150))
    wait_for(client, run_id, lambda d: node_status(d, "n1") == "running")
    client.post(f"/runs/{run_id}/pause")
    assert wait(client, run_id)["status"] == "completed"


def test_resume_after_a_budget_pause_with_a_larger_budget(client):
    d = run(client, chain(4), max_calls=2)
    assert d["status"] == "paused_budget" and d["resumable"]
    assert [c["reason"] for c in d["checkpoints"]] == ["budget"]
    res = client.post(f"/runs/{d['id']}/resume", json={"max_calls": 10})
    assert res.status_code == 200 and res.json()["config"]["max_calls"] == 10
    done = wait(client, d["id"])
    assert done["status"] == "completed" and done["calls"] == 4 and len(done["node_runs"]) == 4
    types = [e["type"] for e in events_of(client, d["id"])]  # what a viewer connecting now is shown: since the resume
    assert types[0] == "run_resumed" and "run_paused" not in types and types[-1] == "run_finished"
    assert types.count("node_finished") == 2  # the two nodes that ran after the resume


def test_resume_keeps_loop_counters(client):
    """A loop paused halfway continues counting from where it was instead of getting its iterations back."""
    always_no = [{"approved": False, "feedback": f"no{i}"} for i in range(20)]
    d = run(client, coder_reviewer(always_no, max_iterations=3), max_calls=4)  # coder, reviewer, coder, reviewer
    assert d["status"] == "paused_budget"
    state = json.loads((client.app.state.data_dir / "runs" / d["id"] / "state.json").read_text(encoding="utf-8"))
    assert list(state["loop_counts"].values()) == [2]  # the 4th call (reviewer) sent it back for the 2nd time
    client.post(f"/runs/{d['id']}/resume", json={"max_calls": 99})
    done = wait(client, d["id"])
    assert done["status"] == "completed"
    assert len(runs_of(done, "coder")) == 4 and len(runs_of(done, "reviewer")) == 4  # 1 first pass + 3 loops


# ------------------------------------------------------------------------------- state.json and checkpoints


def test_state_json_holds_ids_and_counters_not_output_bodies(client):
    big = "z" * 30000
    body = graph([session("a", params={"mock_responses": [big]}), session("b", input_template="{{inputs.p}}")],
                 [edge("e1", "a", "b", **{"as": "p"})])
    d = run(client, body)
    text = (client.app.state.data_dir / "runs" / d["id"] / "state.json").read_text(encoding="utf-8")
    assert "zzzz" not in text and len(text) < 2000
    state = json.loads(text)
    assert state["version"] == 1 and state["run_id"] == d["id"] and state["pending"] == []
    assert state["done"] == ["a", "b"] and state["executions"] == {"a": 1, "b": 1}
    assert state["results"] == {"a": runs_of(d, "a")[0]["id"], "b": runs_of(d, "b")[0]["id"]}
    assert state["item_index"] == 0 and state["edge_active"] == {"e1": True}


def test_state_json_names_the_nodes_still_waiting(client):
    d = run(client, chain(4), max_calls=2)
    state = json.loads((client.app.state.data_dir / "runs" / d["id"] / "state.json").read_text(encoding="utf-8"))
    assert state["done"] == ["n0", "n1"] and state["pending"] == ["n2", "n3"] and state["reason"] == "budget"


def test_checkpoint_node_saves_a_checkpoint_and_passes_its_input_on(client):
    body = graph([session("a", params={"mock_responses": ["payload"]}),
                  {"id": "ck", "type": "checkpoint", "label": "ck", "config": {}},
                  session("z", input_template="{{inputs.c}}")],
                 [edge("e1", "a", "ck"), edge("e2", "ck", "z", **{"as": "c"})])
    d = run(client, body)
    assert d["status"] == "completed" and runs_of(d, "z")[0]["rendered_prompt"] == "payload"
    (cp,) = d["checkpoints"]
    assert cp["reason"] == "checkpoint_node" and cp["node_id"] == "ck"
    saved = json.loads((client.app.state.data_dir / cp["path"]).read_text(encoding="utf-8"))
    assert saved["done"] == ["a", "ck"] and saved["pending"] == ["z"]  # the state at that moment, not the end
    assert "checkpoint_saved" in [e["type"] for e in events_of(client, d["id"])]


def test_manual_checkpoint_of_a_running_run_is_saved_after_the_current_node(client):
    run_id = start(client, chain(4, delay_ms=150))
    wait_for(client, run_id, lambda d: node_status(d, "n1") == "running")
    assert client.post(f"/runs/{run_id}/checkpoint").json() == {"result": "scheduled"}
    d = wait(client, run_id)
    (cp,) = d["checkpoints"]
    assert cp["reason"] == "manual" and cp["node_id"] == "n1"


def test_manual_checkpoint_of_a_stopped_run_copies_its_saved_state(client):
    d = run(client, chain(3), max_calls=1)
    assert client.post(f"/runs/{d['id']}/checkpoint").json() == {"result": "saved"}
    cps = client.get(f"/runs/{d['id']}").json()["checkpoints"]
    assert [c["reason"] for c in cps] == ["budget", "manual"]
    assert json.loads((client.app.state.data_dir / cps[1]["path"]).read_text(encoding="utf-8"))["done"] == ["n0"]


# ------------------------------------------------------------------------------- reproducibility info


def ollama_transport(seen: list):
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/chat":
            seen.append(json.loads(request.content))
            return httpx.Response(200, json={"message": {"content": "ok"}, "prompt_eval_count": 1, "eval_count": 1})
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": "m1:latest", "digest": "sha256:abc123"}]})
        return httpx.Response(200, json={"version": "0.9.9"})

    return httpx.MockTransport(handler)


def test_run_records_runner_versions_model_digest_graph_version_and_seed(tmp_path):
    body = graph([session("o", runner="ollama", model="m1:latest"), session("m", input_template="{{inputs.x}}")],
                 [edge("e1", "o", "m", **{"as": "x"})])
    with engine(tmp_path, ollama_transport=ollama_transport([])) as c:
        d = run(c, body, seed=42)
    repro = d["repro"]
    assert repro["graph_version"] == 1 and repro["seed"] == 42
    assert repro["runners"]["ollama"] == {"version": "0.9.9", "models": {"m1:latest": {"digest": "sha256:abc123"}}}
    assert repro["runners"]["mock"]["version"] == "mock-1"
    assert repro["recorded_at"]
    assert d["graph_version"] == 1 and runs_of(d, "o")[0]["rendered_prompt"] == "x"  # prompt is recorded too


def test_replayable_means_temperature_zero_or_fixed_seed_or_mock(tmp_path):
    seen: list = []
    nodes = [session("a", runner="ollama", model="m1:latest", params={"temperature": 0}),
             session("b", runner="ollama", model="m1:latest", params={"temperature": 0.7}),
             session("c", runner="ollama", model="m1:latest", params={"temperature": 0.7, "seed": 3}),
             session("d", runner="mock")]
    with engine(tmp_path, ollama_transport=ollama_transport(seen)) as c:
        gid = c.post("/graphs", json=graph(nodes[:4], [])).json()["id"]
        d = wait(c, c.post("/runs", json={"graph_id": gid}).json()["id"])
    flags = {n["node_id"]: n["replayable"] for n in d["node_runs"]}
    assert flags == {"a": True, "b": False, "c": True, "d": True}
    # claude_code has neither seed nor temperature: never replayable
    from agentloom.runners.claude_code import ClaudeCodeRunner

    assert ClaudeCodeRunner(["x"]).deterministic({"temperature": 0, "seed": 1}) is False


def test_run_seed_is_sent_to_ollama_unless_the_node_sets_its_own(tmp_path):
    seen: list = []
    nodes = [session("a", runner="ollama", model="m1:latest"),
             session("b", runner="ollama", model="m1:latest", params={"seed": 5})]
    with engine(tmp_path, ollama_transport=ollama_transport(seen)) as c:
        d = run(c, graph(nodes, []), seed=11)
    assert sorted(b["options"]["seed"] for b in seen) == [5, 11]
    assert {n["node_id"]: n["replayable"] for n in d["node_runs"]} == {"a": True, "b": True}
    assert len({n["input_hash"] for n in d["node_runs"]}) == 2


# ------------------------------------------------------------------------------- node rerun


def finished_chain(c, n=3):
    return run(c, chain(n))


def test_node_rerun_uses_the_recorded_rendered_input(tmp_path):
    reg, mock = counting_registry()
    with engine(tmp_path, registry=reg) as c:
        orig = finished_chain(c, 3)
        n1 = runs_of(orig, "n1")[0]
        assert len(mock.calls) == 3
        before = len(mock.calls)
        res = c.post(f"/runs/{orig['id']}/rerun", json={"node_run_id": n1["id"], "force": True})
        assert res.status_code == 201
        body = res.json()
        assert body["kind"] == "node_rerun" and body["parent_run_id"] == orig["id"]
        assert body["parent_node_id"] == "n1" and body["parent_node_run_id"] == n1["id"]
        again = wait(c, body["id"])

    assert again["status"] == "completed" and [n["node_id"] for n in again["node_runs"]] == ["n1"]
    new = again["node_runs"][0]
    assert new["rendered_prompt"] == n1["rendered_prompt"] and new["input_text"] == n1["input_text"]
    assert new["input_hash"] == n1["input_hash"] and new["output_text"] == n1["output_text"]  # mock: replayable
    assert len(mock.calls) == before + 1 and mock.calls[-1] == n1["rendered_prompt"]  # exactly one call, same prompt
    assert again["calls"] == 1 and again["repro"]["runners"]["mock"]["version"] == "mock-1"


def test_node_rerun_needs_force_and_a_model_node_of_that_run(client):
    orig = finished_chain(client, 2)
    n0 = runs_of(orig, "n0")[0]
    r = client.post(f"/runs/{orig['id']}/rerun", json={"node_run_id": n0["id"]})
    assert r.status_code == 422 and "force" in r.json()["detail"]
    other = finished_chain(client, 2)
    r = client.post(f"/runs/{orig['id']}/rerun", json={"node_run_id": runs_of(other, "n0")[0]["id"], "force": True})
    assert r.status_code == 422
    r = client.post(f"/runs/{orig['id']}/rerun", json={"node_run_id": 99999, "force": True})
    assert r.status_code == 422
    ds = {"id": "ds", "type": "dataset", "label": "d", "config": {"source": "folder", "path": str(client.app.state.data_dir), "glob": "*.db"}}
    d = run(client, graph([ds, session("r")], [edge("e1", "ds", "r")]))
    r = client.post(f"/runs/{d['id']}/rerun", json={"node_run_id": runs_of(d, "ds")[0]["id"], "force": True})
    assert r.status_code == 422 and "다시 실행할 수 없습니다" in r.json()["detail"]
    assert client.post("/runs/r_nope/rerun", json={"node_run_id": 1, "force": True}).status_code == 404


def test_node_rerun_of_a_failed_node_can_be_retried(client):
    d = run(client, graph([session("a", params={"mock_error": "timeout"})], []))  # (a usage limit waits instead, Phase 6)
    failed = runs_of(d, "a")[0]
    assert failed["status"] == "failed"
    res = client.post(f"/runs/{d['id']}/rerun", json={"node_run_id": failed["id"], "force": True})
    assert wait(client, res.json()["id"])["status"] == "failed"  # still scripted to fail, but it was tried again


# ------------------------------------------------------------------------------- branch


def test_branch_does_not_call_the_nodes_before_the_chosen_one(tmp_path):
    reg, mock = counting_registry()
    with engine(tmp_path, registry=reg) as c:
        orig = run(c, chain(4))
        assert len(mock.calls) == 4
        res = c.post(f"/runs/{orig['id']}/branch", json={"node_id": "n2", "force": True})
        assert res.status_code == 201 and res.json()["kind"] == "branch"
        assert res.json()["parent_run_id"] == orig["id"] and res.json()["parent_node_id"] == "n2"
        branch = wait(c, res.json()["id"])

    assert branch["status"] == "completed"
    assert len(mock.calls) == 4 + 2  # only n2 and n3 called again
    assert mock.calls[4:] == [runs_of(orig, "n2")[0]["rendered_prompt"], runs_of(orig, "n3")[0]["rendered_prompt"]]
    assert [(n["node_id"], n["status"]) for n in branch["node_runs"]] == [
        ("n0", "reused"), ("n1", "reused"), ("n2", "completed"), ("n3", "completed")]
    assert branch["calls"] == 2
    reused = runs_of(branch, "n1")[0]
    assert reused["output_text"] == runs_of(orig, "n1")[0]["output_text"] and reused["tokens_in"] == 0
    assert "n0" in str(branch["node_runs"][0]["error"] or "") or orig["id"] in branch["node_runs"][0]["error"]
    assert record(branch)[-2:] == record(orig)[-2:]  # the continued part ends up identical (mock is deterministic)


def test_branch_inside_a_loop_continues_from_the_recorded_producer(tmp_path):
    reg, mock = counting_registry()
    replies = [{"approved": False, "feedback": "fix"}, {"approved": True, "feedback": "ok"}]
    with engine(tmp_path, registry=reg) as c:
        orig = run(c, coder_reviewer(replies))
        assert len(mock.calls) == 4  # coder, reviewer, coder, reviewer
        branch = wait(c, c.post(f"/runs/{orig['id']}/branch", json={"node_id": "reviewer", "force": True}).json()["id"])
    assert branch["status"] == "completed"
    # reviewer (first scripted reply: not approved) -> loops back -> coder -> reviewer (approved): 3 calls, coder#1 reused
    assert [n["status"] for n in runs_of(branch, "coder")] == ["reused", "completed"]
    assert len(mock.calls) == 4 + 3 and branch["calls"] == 3


def test_branch_needs_force_and_a_node_of_the_graph_and_a_stopped_run(client):
    orig = run(client, chain(3))
    assert client.post(f"/runs/{orig['id']}/branch", json={"node_id": "n1"}).status_code == 422
    r = client.post(f"/runs/{orig['id']}/branch", json={"node_id": "zzz", "force": True})
    assert r.status_code == 422 and "정거장" in r.json()["detail"]
    assert client.post("/runs/r_nope/branch", json={"node_id": "n1", "force": True}).status_code == 404
    live = start(client, chain(3, delay_ms=300))
    assert client.post(f"/runs/{live}/branch", json={"node_id": "n1", "force": True}).status_code == 409
    client.post(f"/runs/{live}/cancel")


def test_branch_from_a_failed_run_runs_the_nodes_it_never_reached(client):
    body = graph([session("a"), session("b", input_template="{{inputs.p}}", params={"mock_error": "other"}),
                  session("c", input_template="{{inputs.q}}")],
                 [edge("e1", "a", "b", **{"as": "p"}), edge("e2", "b", "c", **{"as": "q"})])
    failed = run(client, body)
    assert failed["status"] == "failed"
    branch = wait(client, client.post(f"/runs/{failed['id']}/branch", json={"node_id": "b", "force": True}).json()["id"])
    assert branch["status"] == "failed" and runs_of(branch, "a")[0]["status"] == "reused"


# ------------------------------------------------------------------------------- history API


def test_run_list_carries_what_the_history_screen_shows(client):
    d = run(client, chain(2))
    (row,) = client.get("/runs").json()
    assert row["graph_name"] == "t" and row["graph_version"] == 1 and row["status"] == "completed"
    assert row["tokens_in"] > 0 and row["started_at"] and row["finished_at"] and row["kind"] == "run"
    assert row["id"] == d["id"] and row["resumable"] is False


# ------------------------------------------------------------------------------- database upgrade


def test_database_made_by_phase_2_gets_the_new_columns(tmp_path):
    first = make_engine(tmp_path)
    with first.begin() as conn:
        conn.exec_driver_sql("DROP TABLE checkpoints")
        for col in ("kind", "repro_json"):
            conn.exec_driver_sql(f"ALTER TABLE runs DROP COLUMN {col}")
        conn.exec_driver_sql("ALTER TABLE node_runs DROP COLUMN replayable")
    first.dispose()

    again = make_engine(tmp_path)
    con = sqlite3.connect(tmp_path / "agentloom.db")
    cols = {r[1] for r in con.execute("pragma table_info(runs)")}
    con.close()
    again.dispose()
    assert {"kind", "repro_json"} <= cols
    with engine(tmp_path) as c:  # and the app works on it
        assert run(c, chain(2))["status"] == "completed"


# ------------------------------------------------------------------------------- prune


def backdate(data_dir, run_id: str, days: int) -> None:
    con = sqlite3.connect(data_dir / "agentloom.db")
    when = (datetime.now(timezone.utc) - timedelta(days=days)).replace(tzinfo=None).isoformat(sep=" ")
    con.execute("update runs set started_at=? where id=?", (when, run_id))
    con.commit()
    con.close()


def prune_setup(tmp_path):
    with engine(tmp_path) as c:
        old, new = run(c, chain(2)), run(c, chain(2))
    backdate(tmp_path, old["id"], 40)
    return old["id"], new["id"]


def run_ids(tmp_path) -> set[str]:
    con = sqlite3.connect(tmp_path / "agentloom.db")
    ids = {r[0] for r in con.execute("select id from runs")}
    con.close()
    return ids


def test_prune_lists_old_runs_and_deletes_nothing_without_yes(tmp_path, capsys):
    old, new = prune_setup(tmp_path)
    assert main(["prune", "--older-than", "30d", "--data-dir", str(tmp_path)]) == EXIT_OK
    out = capsys.readouterr().out
    assert old in out and new not in out and "--yes" in out
    assert main(["prune", "--older-than", "30d", "--dry-run", "--yes", "--data-dir", str(tmp_path)]) == EXIT_OK  # dry-run wins
    assert run_ids(tmp_path) == {old, new} and (tmp_path / "runs" / old).exists()


def test_prune_with_yes_deletes_old_runs_their_rows_and_files_only(tmp_path, capsys):
    old, new = prune_setup(tmp_path)
    assert main(["prune", "--older-than", "30d", "--yes", "--data-dir", str(tmp_path)]) == EXIT_OK
    assert run_ids(tmp_path) == {new}
    assert not (tmp_path / "runs" / old).exists() and (tmp_path / "runs" / new).exists()
    con = sqlite3.connect(tmp_path / "agentloom.db")
    assert con.execute("select count(*) from node_runs where run_id=?", (old,)).fetchone()[0] == 0
    assert con.execute("select count(*) from node_runs where run_id=?", (new,)).fetchone()[0] == 2
    con.close()
    assert "1개 실행을 지웠습니다" in capsys.readouterr().out


def test_prune_never_lists_runs_that_are_still_going(tmp_path):
    from agentloom.runtime.models import RunConfig
    from agentloom.storage.runs import RunStore

    eng = make_engine(tmp_path)
    store = RunStore(eng, tmp_path)
    with engine(tmp_path / "other") as c:  # only to get a stored graph id
        gid = c.post("/graphs", json=chain(2)).json()["id"]
    con = sqlite3.connect(tmp_path / "agentloom.db")
    con.execute("insert into graphs (id, name, created_at, updated_at) values (?, 'g', '2020-01-01 00:00:00', '2020-01-01 00:00:00')", (gid,))
    con.commit()
    con.close()
    ids = {s: store.create_run(gid, 1, RunConfig()) for s in ("running", "queued", "paused", "completed")}
    for status, rid in ids.items():
        store.set_status(rid, status)
        backdate(tmp_path, rid, 90)
    listed = {r.status for r in store.runs_started_before(datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=30))}
    eng.dispose()
    assert listed == {"paused", "completed"}

def test_prune_rejects_a_bad_age(tmp_path, capsys):
    with pytest.raises(SystemExit):
        main(["prune", "--older-than", "soon", "--data-dir", str(tmp_path)])
    capsys.readouterr()
