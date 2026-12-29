"""Phase 27: the English side of the engine. Everything here runs with practice-mode (mock) models."""

import json
import re
import time
from pathlib import Path

import pytest

from agentloom import cli, i18n
from agentloom.editing.patch import parse_patch
from agentloom.experiments import judge_prompts
from agentloom.messages import code_of

HANGUL = re.compile("[가-힣ㄱ-ㅣ]")
TEMPLATES = Path(__file__).resolve().parents[3] / "templates"


@pytest.fixture
def english(monkeypatch):
    monkeypatch.setenv("ELLS_LANG", "en")


def test_auto_follows_windows_and_a_choice_wins(monkeypatch):
    monkeypatch.delenv("ELLS_LANG")
    monkeypatch.setattr(i18n, "system_language", lambda: "en")
    monkeypatch.setattr(i18n, "_choice", lambda: "auto")
    assert i18n.language() == "en"
    monkeypatch.setattr(i18n, "_choice", lambda: "ko")
    assert i18n.language() == "ko"


def test_the_saved_choice_reaches_the_language_address(client, monkeypatch):
    monkeypatch.delenv("ELLS_LANG")
    for choice in ("en", "ko"):
        settings = client.get("/settings").json()
        assert client.put("/settings", json={**settings, "language": choice}).status_code == 200
        assert client.get("/language").json() == {"choice": choice, "language": choice}


def test_every_example_team_has_an_english_twin_of_the_same_shape():
    def shape(path: Path):
        body = json.loads(path.read_text(encoding="utf-8"))
        return [(n["id"], n["type"]) for n in body["nodes"]], [(e["id"], e["source"], e["target"], e["type"]) for e in body["edges"]]

    korean = {p.name for p in TEMPLATES.glob("*.json")}
    assert korean == {p.name for p in (TEMPLATES / "en").glob("*.json")}
    for name in korean:
        assert shape(TEMPLATES / name) == shape(TEMPLATES / "en" / name), name
        assert not HANGUL.search((TEMPLATES / "en" / name).read_text(encoding="utf-8")), name


def test_english_screens_get_english_examples_and_samples(client, english):
    listed = client.get("/templates").text
    assert listed != "[]" and not HANGUL.search(listed)
    folder = Path(client.post("/samples/papers").json()["path"])
    assert folder.name == "papers-en"
    assert all(not HANGUL.search(p.read_text(encoding="utf-8")) for p in folder.glob("*.md"))


def test_what_the_judge_is_told_is_english(english):
    told = "\n".join([judge_prompts.judge_system(), judge_prompts.rubric_system(),
                      judge_prompts.judge_prompt("- clear: d", "in", "one", "two"), judge_prompts.rubric_prompt("t", "- a: b")])
    assert not HANGUL.search(told)


@pytest.mark.parametrize("language", ["ko", "en"])
def test_the_judge_reply_is_read_the_same_way_in_both_languages(client, monkeypatch, language):
    monkeypatch.setenv("ELLS_LANG", language)
    team = json.loads((TEMPLATES / ("en" if language == "en" else "") / "work-minutes.json").read_text(encoding="utf-8"))
    for node in team["nodes"]:
        if node["type"] == "session":
            node["config"] = {**node["config"], "runner": "mock", "model": "", "params": {}}
    graph = client.post("/graphs", json=team).json()
    client.put(f"/graphs/{graph['id']}", json=team | {"name": "second"})
    reason = "Clearer." if language == "en" else "더 읽기 쉬워요."
    reply = {"first": {"scores": {"clear": 4}, "reason": reason}, "second": {"scores": {"clear": 4}, "reason": reason}}
    made = client.post("/compare", json={
        "graph_id": graph["id"], "version_a": 1, "version_b": 2, "items": 1, "inputs": {"kind": "text", "text": "x"},
        "rubric": [{"name": "clear", "description": "d"}], "judge_runner": "mock", "params": {"mock_responses": [reply]},
    }).json()
    for _ in range(600):
        found = client.get(f"/compare/{made['id']}").json()
        if found["status"] in ("done", "failed"):
            break
        time.sleep(0.02)
    assert found["status"] == "done", found
    assert [(c["a"], c["b"]) for c in found["criteria"]] == [(4, 4)]


def test_an_english_edit_reply_is_read(english):
    patch, why = parse_patch({"summary": "Add one station."})
    assert patch is not None and not why
    assert patch.summary == "Add one station."


def test_a_position_in_a_condition_error_stays_a_number():
    said = code_of("조건식 오류 — 8번째 글자 근처: '<' 뒤에 비교할 값(숫자, '문자열', true/false)이 필요합니다. 조건식이 끝났습니다.")
    inner = said["values"][0]
    assert said["code"].startswith("validate_") and inner["values"][0] == "8"


def test_the_terminal_command_speaks_the_chosen_language(english, tmp_path, capsys):
    path = tmp_path / "g.ells.json"
    path.write_text(json.dumps({"name": "t", "nodes": [{"id": "a", "type": "session", "label": "Writer", "config": {
        "runner": "mock", "input_template": "x", "params": {"mock_error": "other"}}}], "edges": []}), encoding="utf-8")
    assert cli.main(["run", str(path), "--data-dir", str(tmp_path / "d")]) == cli.EXIT_FAILED
    out, err = capsys.readouterr()
    assert not HANGUL.search(out + err) and "[other]" not in out
    assert "made on purpose by practice mode" in out


def test_a_stations_name_stays_in_front_of_the_translated_sentence():
    said = code_of("'Writer': [other] 모의 실행에서 일부러 낸 오류입니다. 오류 흉내 설정을 끄고 다시 실행하세요.")
    assert said["parts"][0] == {"text": "'Writer': [other] "} and said["parts"][1]["code"]
