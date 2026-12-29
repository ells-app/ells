"""Phase 22: the installed app — its port, its data folder, and the engine serving the exported pages."""

from fastapi.testclient import TestClient

from agentloom import paths
from agentloom.app import create_app
from agentloom.desktop import bind
from agentloom.web import serve


def test_the_preferred_port_is_used_while_it_is_free_and_another_one_when_taken():
    first = bind(0)
    taken = first.getsockname()[1]
    first.listen()
    try:
        second = bind(taken)
        assert second.getsockname()[0] == "127.0.0.1" and second.getsockname()[1] not in (0, taken)
        second.close()
    finally:
        first.close()
    again = bind(taken)
    assert again.getsockname()[1] == taken
    again.close()


def test_the_installed_app_and_the_source_tree_keep_data_in_different_places(monkeypatch, tmp_path):
    monkeypatch.delenv("ELLS_DATA_DIR", raising=False)
    monkeypatch.delenv("ELLS_ENV_FILE", raising=False)  # this test is about the places used when nothing is set
    monkeypatch.setenv("APPDATA", str(tmp_path))
    assert paths.default_data_dir(packaged=True) == tmp_path / "ells"
    assert paths.env_file(packaged=True) == tmp_path / "ells" / ".env"
    assert paths.default_data_dir(packaged=False) == paths.REPO_ROOT / "data"
    assert paths.env_file(packaged=False) == paths.REPO_ROOT / ".env"
    monkeypatch.setenv("ELLS_DATA_DIR", str(tmp_path / "x"))
    assert paths.default_data_dir(packaged=True) == (tmp_path / "x").resolve()


def site(tmp_path):
    web = tmp_path / "web"
    (web / "runs").mkdir(parents=True)
    (web / "_next").mkdir()
    for name, body in {"index.html": "home", "runs.html": "runs", "runs/view.html": "one run", "404.html": "gone",
                       "_next/app.js": "1", "runs.txt": "payload"}.items():
        (web / name).write_text(body, encoding="utf-8")
    (tmp_path / "secret.txt").write_text("no", encoding="utf-8")
    return web


def test_the_engine_serves_the_exported_pages_and_the_api_beside_them(tmp_path):
    with TestClient(serve(create_app(tmp_path / "data"), site(tmp_path)), base_url="http://127.0.0.1:47831") as c:
        assert c.get("/").text == "home" and c.get("/runs").text == "runs"
        assert c.get("/runs/view?id=r_1").text == "one run" and c.get("/runs.txt").text == "payload"
        assert c.get("/").headers["cache-control"] == "no-cache"
        assert c.get("/_next/app.js").headers["content-type"].startswith("text/javascript")
        missing = c.get("/nothing")
        assert missing.status_code == 404 and missing.text == "gone"
        assert c.get("/..%2fsecret.txt").text != "no"
        old = c.get("/runs/r_1", follow_redirects=False)
        assert old.status_code == 307 and old.headers["location"] == "/runs/view?id=r_1"
        assert c.get("/api/health").json()["ok"] is True
        assert c.get("/api/runs").json() == []
        assert c.get("/api/about").json()["data_dir"] == str(tmp_path / "data")


def test_only_this_app_may_act_on_the_pc(tmp_path, monkeypatch):
    opened = []
    monkeypatch.setattr("agentloom.about.open_folder", opened.append)
    with TestClient(serve(create_app(tmp_path)), base_url="http://127.0.0.1:47831") as c:
        url = "/api/about/open-data-folder"
        assert c.post(url, headers={"origin": "https://elsewhere.example"}).status_code == 403
        assert c.put("/api/connections/paths", json={}, headers={"origin": "https://elsewhere.example"}).status_code == 403
        assert opened == []
        assert c.post(url, headers={"origin": "http://127.0.0.1:47831"}).status_code == 204
        assert c.post(url, headers={"origin": "http://localhost:3000"}).status_code == 204
        assert opened == [tmp_path, tmp_path]
        assert c.get("/api/health", headers={"host": "elsewhere.example"}).status_code == 400
        # a refused key request still quotes nothing back
        bad = c.post("/api/connections/keys", json={"provider": "openai", "key": 12345})
        assert bad.status_code == 422 and "12345" not in bad.text
