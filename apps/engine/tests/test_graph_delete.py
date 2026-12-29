"""Deleting a graph takes it out of the list; what runs point at stays."""

from fastapi.testclient import TestClient

from agentloom.app import create_app


def test_delete_hides_the_graph_and_keeps_its_versions(tmp_path):
    with TestClient(create_app(data_dir=tmp_path)) as client:
        made = client.post("/graphs", json={"name": "a", "nodes": [], "edges": []}).json()
        assert client.delete(f"/graphs/{made['id']}").status_code == 204
        assert client.get("/graphs").json() == []
        assert client.get(f"/graphs/{made['id']}?version=1").json()["name"] == "a"
        assert client.delete("/graphs/g_none").status_code == 404
