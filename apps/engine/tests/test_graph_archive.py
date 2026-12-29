from agentloom.graph import templates
from agentloom.paths import default_templates_dir

GRAPH = {"name": "old try", "nodes": [], "edges": []}


def test_archive_keeps_the_graph_and_can_be_undone(client):
    gid = client.post("/graphs", json=GRAPH).json()["id"]
    assert client.get("/graphs").json()[0]["archived"] is False

    assert client.put(f"/graphs/{gid}/archived", json={"archived": True}).status_code == 204
    assert client.get("/graphs").json()[0]["archived"] is True
    assert client.get(f"/graphs/{gid}").status_code == 200

    client.put(f"/graphs/{gid}/archived", json={"archived": False})
    assert client.get("/graphs").json()[0]["archived"] is False
    assert client.put("/graphs/g_missing/archived", json={"archived": True}).status_code == 404


def test_project_templates_are_marked_missing_without_the_folder(tmp_path, monkeypatch):
    def missing() -> set[str]:
        return {t.id for t in templates.list_templates(default_templates_dir()) if t.project_missing}

    monkeypatch.setattr(templates, "SCICHECK_ROOT", tmp_path / "no-such-folder")
    assert missing() == {"scicheck-round", "scicheck-eval"}

    monkeypatch.setattr(templates, "SCICHECK_ROOT", tmp_path)
    assert missing() == set()
