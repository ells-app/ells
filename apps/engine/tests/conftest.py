import os
import shutil
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

# Tests never use the data folder or the `.env` files of this PC: not the installed app's (%APPDATA%\ells) and not the
# source tree's (data/, .env). These are set before the engine is imported, so what runs at import time obeys them too.
REAL_APPDATA = Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming")
_SESSION = Path(tempfile.mkdtemp(prefix="ells-tests-"))
os.environ["ELLS_DATA_DIR"] = str(_SESSION / "data")
os.environ["ELLS_ENV_FILE"] = str(_SESSION / "test.env")
os.environ["ELLS_LANG"] = "ko"  # the reference copy, whatever language this Windows speaks

from agentloom.app import create_app  # noqa: E402
from agentloom.training import presets  # noqa: E402


def pytest_unconfigure(config):
    shutil.rmtree(_SESSION, ignore_errors=True)


@pytest.fixture(autouse=True)
def temporary_folders(request, tmp_path, monkeypatch):
    """Every test gets its own data folder and settings file."""
    monkeypatch.setenv("ELLS_DATA_DIR", str(tmp_path / "env-data"))
    monkeypatch.setenv("ELLS_ENV_FILE", str(tmp_path / "test.env"))
    # A live test starts the real AI programs, which keep their own settings under APPDATA.
    if not request.node.get_closest_marker("live"):
        monkeypatch.setenv("APPDATA", str(tmp_path / "appdata"))
    yield
    presets.set_paths("", "")


@pytest.fixture
def client(tmp_path):
    app = create_app(tmp_path)
    with TestClient(app) as c:
        yield c
    app.state.store.engine.dispose()  # release SQLite file before tmp cleanup (Windows)


def sample_graph(name: str = "test graph", label_b: str = "grader") -> dict:
    return {
        "name": name,
        "nodes": [
            {"id": "a", "type": "session", "label": "student", "position": {"x": 10, "y": 20},
             "config": {"runner": "mock", "input_template": "hi"}},
            {"id": "b", "type": "session", "label": label_b, "position": {"x": 300, "y": 20},
             "config": {"runner": "mock"}},
        ],
        "edges": [{"id": "e1", "source": "a", "target": "b", "type": "handoff", "config": {}}],
    }


def session(node_id: str, **config) -> dict:
    """A mock session node; mock needs no model, and the template keeps the 'no input' warning away."""
    cfg = {"runner": "mock", "input_template": "x", **config}
    return {"id": node_id, "type": "session", "label": node_id, "config": cfg}


def edge(edge_id: str, source: str, target: str, kind: str = "handoff", **config) -> dict:
    return {"id": edge_id, "source": source, "target": target, "type": kind, "config": config}


def graph(nodes: list[dict], edges: list[dict]) -> dict:
    return {"name": "t", "nodes": nodes, "edges": edges}
