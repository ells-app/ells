"""HTTP-level tests: schema round trip, validate endpoints, templates, Ollama model list."""

import httpx
from conftest import edge, graph, session
from fastapi.testclient import TestClient

from agentloom.app import create_app


def test_all_node_and_edge_types_round_trip_through_storage(client):
    body = {
        "name": "all types",
        "nodes": [
            {"id": "s", "type": "session", "label": "s", "position": {"x": 1.5, "y": 2},
             "config": {"runner": "ollama", "model": "qwen3:8b", "role": "r", "input_template": "t",
                        "output_format": "json",
                        "output_schema": {"type": "object", "properties": {"a": {"type": "number"}}},
                        "params": {"temperature": 0.7, "seed": 42}, "workdir": "shared", "allowed_tools": ["Read"]}},
            {"id": "d", "type": "dataset", "label": "d", "config": {"source": "jsonl", "path": "x.jsonl", "glob": "*.md", "limit": 5}},
            {"id": "h", "type": "human", "label": "h", "config": {"once_per_run": False, "message": "ok?"}},
            {"id": "c", "type": "checkpoint", "label": "c", "config": {}},
            {"id": "r", "type": "router", "label": "r", "config": {"rules": [{"condition": "x > 1", "edge": "e", "label": "big"}], "default_edge": "e"}},
            {"id": "t", "type": "train", "label": "t", "config": {}},
            {"id": "v", "type": "eval", "label": "v", "config": {}},
        ],
        "edges": [
            {"id": "e1", "source": "d", "target": "s", "type": "handoff",
             "config": {"as": "dataset", "mode": "full"}},
            {"id": "e2", "source": "s", "target": "h", "type": "handoff",
             "config": {"as": "x", "mode": "field", "field": "a", "condition": "a >= 1"}},
            {"id": "e3", "source": "h", "target": "s", "type": "loop",
             "config": {"as": "fb", "mode": "full", "max_iterations": 4}},
        ],
    }
    created = client.post("/graphs", json=body)
    assert created.status_code == 201, created.text
    got = client.get(f"/graphs/{created.json()['id']}").json()
    # defaults were filled in by the schema, everything that was sent is unchanged
    for sent, back in zip(body["nodes"], got["nodes"], strict=True):
        assert back["type"] == sent["type"] and back["id"] == sent["id"]
        for key, value in sent["config"].items():
            assert back["config"][key] == value
    assert got["nodes"][0]["position"] == {"x": 1.5, "y": 2.0}
    assert [e["config"]["as"] for e in got["edges"]] == ["dataset", "x", "fb"]
    assert [e["type"] for e in got["edges"]] == ["handoff", "handoff", "loop"]
    assert got["edges"][2]["config"]["max_iterations"] == 4
    # no nulls are emitted, and the key is "as", not "as_"
    assert "as_" not in got["edges"][0]["config"]
    assert "output_schema" not in got["nodes"][1].get("config", {})


def test_unknown_type_and_unknown_config_key_are_rejected(client):
    bad_type = graph([{"id": "x", "type": "wizard", "config": {}}], [])
    assert client.post("/graphs", json=bad_type).status_code == 422
    bad_key = graph([{"id": "x", "type": "session", "config": {"runnr": "mock"}}], [])
    assert client.post("/graphs", json=bad_key).status_code == 422
    bad_runner = graph([{"id": "x", "type": "session", "config": {"runner": "gpt"}}], [])
    assert client.post("/graphs", json=bad_runner).status_code == 422
    bad_edge = graph([session("a"), session("b")], [edge("e", "a", "b", "teleport")])
    assert client.post("/graphs", json=bad_edge).status_code == 422


def test_validate_endpoint_for_unsaved_body(client):
    g = graph([session("a"), session("b")], [edge("e1", "a", "b"), edge("e2", "b", "a")])
    res = client.post("/validate", json=g)
    assert res.status_code == 200
    issues = res.json()
    assert issues and all(i["level"] == "error" for i in issues)
    assert all("message" in i for i in issues)
    assert "node_id" not in next(i for i in issues if "edge_id" in i)  # nulls omitted


def test_validate_endpoint_for_stored_graph_with_and_without_body(client):
    good = graph([session("a"), session("b")], [edge("e1", "a", "b")])
    gid = client.post("/graphs", json=good).json()["id"]

    assert client.post(f"/graphs/{gid}/validate").json() == []

    broken = graph([session("a"), session("b")], [edge("e1", "a", "b"), edge("e2", "b", "a", "loop")])
    issues = client.post(f"/graphs/{gid}/validate", json=broken).json()
    assert [i["edge_id"] for i in issues if i["level"] == "error"] == ["e2"]

    assert client.post("/graphs/g_missing/validate").status_code == 404
    assert client.post("/graphs/g_missing/validate", json=good).status_code == 404


def test_templates_list_and_validate_without_errors(client):
    res = client.get("/templates")
    assert res.status_code == 200
    templates = {t["id"]: t for t in res.json()}
    assert list(templates)[0] == "blank"
    assert set(templates) >= {"blank", "coding-team"}
    assert templates["blank"]["node_count"] == 0

    team = templates["coding-team"]
    assert (team["node_count"], team["edge_count"]) == (3, 3)
    nodes = {n["id"]: n for n in team["graph"]["nodes"]}
    assert {n["config"]["runner"] for n in nodes.values()} == {"claude_code"}
    loop = next(e for e in team["graph"]["edges"] if e["type"] == "loop")
    assert (loop["source"], loop["target"]) == ("reviewer", "coder")
    assert loop["config"]["condition"] == "approved == false" and loop["config"]["max_iterations"] == 3

    for t in templates.values():
        issues = client.post("/validate", json=t["graph"]).json()
        assert [i for i in issues if i["level"] == "error"] == [], (t["id"], issues)


def test_broken_template_file_is_skipped(tmp_path):
    (tmp_path / "templates").mkdir()
    (tmp_path / "templates" / "broken.json").write_text("{not json", encoding="utf-8")
    (tmp_path / "templates" / "ok.json").write_text('{"name": "ok", "nodes": [], "edges": []}', encoding="utf-8")
    app = create_app(tmp_path / "data", templates_dir=tmp_path / "templates")
    with TestClient(app) as c:
        assert [t["id"] for t in c.get("/templates").json()] == ["ok"]
    app.state.store.engine.dispose()


def _app_with_ollama(tmp_path, handler):
    return create_app(
        tmp_path, ollama_url="http://ollama.test", ollama_transport=httpx.MockTransport(handler)
    )


def test_ollama_models_lists_installed_models(tmp_path):
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/tags"
        return httpx.Response(200, json={"models": [{"name": "qwen3:14b"}, {"name": "qwen3:0.6b"}]})

    app = _app_with_ollama(tmp_path, handler)
    with TestClient(app) as c:
        body = c.get("/runners/ollama/models").json()
    app.state.store.engine.dispose()
    assert body == {"available": True, "models": ["qwen3:0.6b", "qwen3:14b"], "error": None}


def test_ollama_models_failure_is_a_normal_answer(tmp_path):
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused")

    app = _app_with_ollama(tmp_path, handler)
    with TestClient(app) as c:
        res = c.get("/runners/ollama/models")
    app.state.store.engine.dispose()
    assert res.status_code == 200
    body = res.json()
    assert body["available"] is False and body["models"] == [] and "Ollama" in body["error"]
