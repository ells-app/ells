"""Phase 11: the read-only digest behind the run list."""

from fastapi.testclient import TestClient

from agentloom.app import create_app
from agentloom.storage.runs import covered


def test_empty(tmp_path):
    with TestClient(create_app(data_dir=tmp_path)) as client:
        assert client.get("/run-digests").json() == {}


def test_digest_reads_node_states(tmp_path):
    with TestClient(create_app(data_dir=tmp_path)) as client:
        store = client.app.state.services.runs
        graph = {"name": "g", "nodes": [{"id": "a", "type": "checkpoint", "position": {"x": 0, "y": 0}, "config": {}}], "edges": []}
        made = client.post("/graphs", json=graph).json()
        run = client.post("/runs", json={"graph_id": made["id"]}).json()
        for _ in range(200):
            if client.get(f"/runs/{run['id']}").json()["status"] == "completed":
                break
        got = client.get("/run-digests").json()[run["id"]]
        assert got.pop("active_ms") >= 0
        assert got == {"nodes": {"a": "completed"}, "promote": None, "experiment_id": None}
        assert store.digests([]) == {}


def test_active_time_counts_overlaps_once():
    assert covered([(0, 10), (5, 15), (20, 30), (22, 25)]) == 25
