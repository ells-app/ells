import json
import logging
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from agentloom import connections
from agentloom.app import create_app
from agentloom.keys import KeyStore, ensure_ignored
from agentloom.training import presets

SECRET = "sk-test-SECRETVALUE-9f3a"


def app_with(tmp_path, handler=None):
    transport = httpx.MockTransport(handler or (lambda r: httpx.Response(200, json={"models": []})))
    return create_app(tmp_path / "data", ollama_transport=transport, ollama_url="http://ollama.test")


def test_a_saved_key_is_in_the_env_file_and_nowhere_else(tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    app = app_with(tmp_path)
    answers = []
    with TestClient(app) as client:
        assert client.get("/connections/api_keys").json()["status"] == "no_key"
        saved = client.post("/connections/keys", json={"provider": "openai", "key": SECRET})
        answers += [saved.text, client.get("/connections/api_keys").text, client.get("/runners").text]
        # broken requests must not be quoted back either
        for body in ({"provider": "openai", "key": [SECRET]}, {"provider": "openai"}, {"provider": "nope", "key": SECRET},
                     {"provider": "openai", "key": SECRET + " x"}):
            bad = client.post("/connections/keys", json=body)
            assert bad.status_code in (404, 422)
            answers.append(bad.text)

        async def refused(**kwargs):
            raise type("AuthenticationError", (Exception,), {})(f"Incorrect API key provided: {kwargs['api_key']}")

        import asyncio

        result = asyncio.run(connections.test_key(app.state.connections, "openai", refused))
        assert (result.ok, result.reason) == (False, "auth")
        info = {k["provider"]: k for k in saved.json()["keys"]}["openai"]
        assert info == {"provider": "openai", "set": True, "last4": "9f3a", "source": "file"}
    app.state.store.engine.dispose()
    assert f"OPENAI_API_KEY={SECRET}" in (tmp_path / "test.env").read_text(encoding="utf-8")
    assert not any("SECRETVALUE" in a for a in answers) and "SECRETVALUE" not in caplog.text
    for file in (tmp_path / "data").rglob("*"):  # database, logs, records
        assert not file.is_file() or b"SECRETVALUE" not in file.read_bytes(), file


def test_a_tried_key_is_recorded_without_the_key(tmp_path):
    import asyncio

    app = app_with(tmp_path)
    links = app.state.connections
    links.keys.save("anthropic", SECRET)

    async def fine(**kwargs):
        assert kwargs["api_key"] == SECRET and kwargs["model"] == connections.CHEAPEST["anthropic"]
        message = SimpleNamespace(content=f"OK {kwargs['api_key']}")  # even a reply that echoes it
        return SimpleNamespace(choices=[SimpleNamespace(message=message)], usage=None)

    assert asyncio.run(connections.test_key(links, "anthropic", fine)).ok
    record = (tmp_path / "data" / "connection_checks.jsonl").read_text(encoding="utf-8")
    assert "SECRETVALUE" not in record and json.loads(record)["prompt"]
    app.state.store.engine.dispose()


def test_keys_stay_out_of_the_environment_and_can_be_removed(tmp_path, monkeypatch):
    import os

    for name in ("OPENAI_API_KEY", "GEMINI_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    store = KeyStore()
    store.save("openai", SECRET)
    store.save("openai", "sk-newer-1234567")
    assert store["OPENAI_API_KEY"] == "sk-newer-1234567" and "OPENAI_API_KEY" not in os.environ
    store.remove("openai")
    assert "OPENAI_API_KEY" not in store


def test_gitignore_gets_env_before_a_key_is_written(tmp_path):
    (tmp_path / ".gitignore").write_text("data/", encoding="utf-8")
    ensure_ignored(tmp_path)
    ensure_ignored(tmp_path)
    assert (tmp_path / ".gitignore").read_text(encoding="utf-8") == "data/\n.env\n"


def test_ollama_states_and_pull(tmp_path, monkeypatch):
    state = {"models": []}

    def handler(request):
        if request.url.path == "/api/pull":
            lines = [{"digest": "a", "total": 10, "completed": 5}, {"status": "success"}]
            return httpx.Response(200, content="\n".join(json.dumps(x) for x in lines))
        if request.url.path == "/api/version":
            return httpx.Response(200, json={"version": "0.9"})
        if state["models"] is None:
            raise httpx.ConnectError("down")
        return httpx.Response(200, json={"models": state["models"]})

    app = app_with(tmp_path, handler)
    with TestClient(app) as client:
        assert client.get("/connections/ollama").json()["status"] == "no_model"
        state["models"] = [{"name": "qwen3:4b", "size": 2_600_000_000}]
        got = client.get("/connections/ollama").json()
        assert (got["status"], got["version"], got["models"][0]["size_gb"]) == ("ok", "0.9", 2.6)
        state["models"] = None
        monkeypatch.setenv("ELLS_OLLAMA_BIN", str(tmp_path / "no-ollama.exe"))
        assert client.get("/connections/ollama").json()["status"] == "missing"
        exe = tmp_path / "ollama.exe"
        exe.write_text("")
        monkeypatch.setenv("ELLS_OLLAMA_BIN", str(exe))
        assert client.get("/connections/ollama").json()["status"] == "off"
        started = []
        monkeypatch.setattr(connections, "spawn_ollama", lambda path, url: (started.append(path), state.update(models=[])))
        assert client.post("/connections/ollama/start").json()["status"] == "no_model" and started == [str(exe)]

        assert client.post("/connections/ollama/pull", json={"model": "rm -rf"}).status_code == 422
        assert client.post("/connections/ollama/pull", json={"model": "qwen3:4b"}).status_code == 202
        for _ in range(100):
            progress = client.get("/connections/ollama/pull").json()["progress"]
            if progress["status"] != "pulling":
                break
        assert progress == {"model": "qwen3:4b", "status": "done", "percent": 100}
    app.state.store.engine.dispose()


def test_other_web_pages_cannot_act(client):
    body = {"provider": "openai", "key": SECRET}
    assert client.post("/connections/keys", json=body, headers={"origin": "http://evil.example"}).status_code == 403
    assert client.post("/connections/ollama/start", headers={"origin": "http://evil.example"}).status_code == 403


def test_claude_missing_project_folder_and_paths(client, tmp_path, monkeypatch):
    monkeypatch.setenv("ELLS_CLAUDE_BIN", str(tmp_path / "no-claude.exe"))
    assert client.get("/connections/claude_code").json()["status"] == "missing"
    empty = tmp_path / "project"
    (empty / ".venv-x" / "Scripts").mkdir(parents=True)
    assert client.put("/connections/paths", json={"project_root": str(empty), "train_python": str(empty)}).status_code == 200
    project = client.get("/connections/project").json()
    assert project["status"] == "incomplete" and "state.json" in project["missing"] and project["default_path"] is False
    assert presets.project_root() == empty
    assert client.get("/connections/training").json()["status"] == "missing"
    assert ".venv-x" in client.get("/connections/folders", params={"path": str(empty)}).json()["folders"]
    assert client.get("/connections/nothing").status_code == 404


def test_find_python_looks_into_a_venv(tmp_path):
    exe = tmp_path / ".venv-train" / ("Scripts/python.exe" if __import__("os").name == "nt" else "bin/python")
    exe.parent.mkdir(parents=True)
    exe.write_text("")
    assert connections.find_python(str(tmp_path)) == str(exe)
    assert connections.find_python("") == ""


@pytest.mark.parametrize("what", ["gpu", "api_keys"])
def test_every_check_answers(client, what):
    assert client.get(f"/connections/{what}").json()["id"] == what


def test_the_library_is_by_size_says_who_uses_what_and_guards_the_best(tmp_path, monkeypatch):
    from agentloom import app as app_module

    monkeypatch.setattr(app_module, "SCICHECK_ROOT", tmp_path / "project")
    (tmp_path / "project" / "metrics").mkdir(parents=True)
    (tmp_path / "project" / "metrics" / "rounds.csv").write_text(
        "round,split,model,f1_strict,clean_fp_rate,n\n4,dev,scicheck:r04,0.59,0.09,105\n", encoding="utf-8")
    (tmp_path / "project" / "state.json").write_text(
        json.dumps({"history": [{"event": "promote", "round": 4, "promoted": True}]}), encoding="utf-8")
    installed = [{"name": "small:latest", "size": 1_000_000_000}, {"name": "scicheck:r04", "size": 9_000_000_000}]
    deleted = []

    def handler(request):
        if request.url.path == "/api/delete":
            name = json.loads(request.content)["model"]
            deleted.append(name)
            installed[:] = [m for m in installed if m["name"] != name]
            return httpx.Response(200)
        return httpx.Response(200, json={"models": installed})

    app = app_with(tmp_path, handler)
    with TestClient(app) as client:
        node = {"id": "a", "type": "session", "label": "a", "config": {"runner": "ollama", "model": "small", "input_template": "x"}}
        assert client.post("/graphs", json={"name": "uses small", "nodes": [node], "edges": []}).status_code == 201
        got = client.get("/connections/ollama/library").json()["models"]
        assert [(m["name"], m["graphs"], m["best"]) for m in got] == [("scicheck:r04", [], True), ("small:latest", ["uses small"], False)]
        assert client.post("/connections/ollama/delete", json={"model": "scicheck:r04"}).status_code == 409
        assert client.post("/connections/ollama/delete", json={"model": "nothing"}).status_code == 404
        assert deleted == []
        assert client.post("/connections/ollama/delete", json={"model": "small:latest"}).status_code == 200
        assert client.post("/connections/ollama/delete", json={"model": "scicheck:r04", "confirm_best": True}).status_code == 200
        assert deleted == ["small:latest", "scicheck:r04"]
    app.state.store.engine.dispose()


def test_round_graphs_use_the_best_model():
    installed = [connections.LocalModel(name="m:r1", size_gb=1)]
    nodes = [{"type": "scicheck", "config": {"step": "prepare"}}]
    assert connections.library(installed, [("round", nodes)], "m:r1")[0].graphs == ["round"]


def test_ollama_is_started_with_the_engine_only_when_asked(tmp_path, monkeypatch):
    started = []

    async def fake(url, transport, wait_s=0):
        started.append(url)

    monkeypatch.setattr(connections, "start_ollama", fake)
    for wanted in (False, True):
        connections.save_paths(tmp_path / "data", connections.Paths(ollama_autostart=wanted))
        app = app_with(tmp_path)
        with TestClient(app) as client:
            client.get("/health")
        app.state.store.engine.dispose()
        assert started == (["http://ollama.test"] if wanted else [])
