"""The rename from AgentLoom to ells: old variable names and the old data folder."""

from agentloom import paths


def test_old_variable_names_are_read_with_one_warning(monkeypatch, caplog):
    paths._warned.clear()
    monkeypatch.delenv("ELLS_CLAUDE_BIN", raising=False)
    monkeypatch.setenv("AGENTLOOM_CLAUDE_BIN", "old")
    assert paths.env("CLAUDE_BIN") == "old" and paths.env("CLAUDE_BIN") == "old"
    assert [r.message for r in caplog.records] == ["AGENTLOOM_CLAUDE_BIN is the old name, use ELLS_CLAUDE_BIN"]
    monkeypatch.setenv("ELLS_CLAUDE_BIN", "new")
    assert paths.env("CLAUDE_BIN") == "new"


def test_old_data_folder_is_copied_once_and_kept(tmp_path):
    old, new = tmp_path / "AgentLoom", tmp_path / "ells"
    (old / "runs").mkdir(parents=True)
    (old / "agentloom.db").write_bytes(b"db")
    (old / "runs" / "a.md").write_text("result", encoding="utf-8")
    assert paths.move_old_data(new, old)
    assert (new / "agentloom.db").read_bytes() == b"db" and (new / "runs" / "a.md").is_file()
    assert (old / "agentloom.db").is_file()
    (old / "agentloom.db").write_bytes(b"newer")
    assert not paths.move_old_data(new, old)
    assert (new / "agentloom.db").read_bytes() == b"db"


def test_nothing_to_copy(tmp_path):
    assert not paths.move_old_data(tmp_path / "ells", tmp_path / "AgentLoom")
    assert not (tmp_path / "ells").exists()
