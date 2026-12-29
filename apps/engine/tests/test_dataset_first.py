"""Phase 11: the editor's look at the first dataset item."""

from fastapi.testclient import TestClient

from agentloom.app import create_app


def test_first_item(tmp_path):
    (tmp_path / "set").mkdir()
    (tmp_path / "set" / "a.md").write_text("first paper", encoding="utf-8")
    (tmp_path / "set" / "b.md").write_text("second", encoding="utf-8")
    with TestClient(create_app(data_dir=tmp_path)) as client:
        got = client.post("/datasets/first", json={"path": str(tmp_path / "set")}).json()
        assert got == {"label": "a.md", "text": "first paper", "length": 11}
        missing = client.post("/datasets/first", json={"path": str(tmp_path / "nope")})
        assert missing.status_code == 400 and "찾을 수 없습니다" in missing.json()["detail"]
