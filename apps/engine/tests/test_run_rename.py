from fastapi.testclient import TestClient

from agentloom.app import create_app
from agentloom.storage.db import make_engine
from sqlalchemy import inspect, text


def test_old_database_gets_the_name_column(tmp_path):
    engine = make_engine(tmp_path)
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE runs DROP COLUMN name"))
    engine.dispose()
    assert "name" in {c["name"] for c in inspect(make_engine(tmp_path)).get_columns("runs")}


def test_rename_unknown_run_is_404(tmp_path):
    with TestClient(create_app(tmp_path)) as client:
        assert client.patch("/runs/none", json={"name": "x"}).status_code == 404
