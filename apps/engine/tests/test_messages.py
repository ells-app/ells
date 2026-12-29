from pathlib import Path

from agentloom.messages import annotate, catalog, code_of

KO = Path(__file__).parents[3] / "apps" / "web" / "src" / "copy" / "ko.ts"


def test_every_engine_sentence_has_wording_in_the_web():
    ko = KO.read_text(encoding="utf-8")
    missing = [code for code in catalog() if f"    {code}: " not in ko]
    assert not missing, f"add these to ko.engine: {missing}"


def test_a_sentence_comes_back_as_its_code_and_values():
    msg = code_of("라우터 규칙 2 에 조건이 없습니다.")
    assert msg is not None and msg["code"].startswith("validate_") and msg["values"] == ["2"]
    assert code_of("the model wrote this") is None


def test_a_particle_is_left_to_the_web():
    msg = code_of("Ollama에 qwen3:0.6b가 없습니다. `ollama pull qwen3:0.6b` 로 받으세요.")
    assert msg is not None and msg["values"][0] == "qwen3:0.6b"


def test_annotate_adds_beside_the_sentence_and_leaves_user_content():
    body = {"message": "같은 선이 두 번 들어 있습니다.", "graph": {"message": "같은 선이 두 번 들어 있습니다."}, "errors": ["바꿀 내용이 없습니다"]}
    out = annotate(body)
    assert out["message"] == body["message"] and out["message_msg"]["code"].startswith("validate_")
    assert out["graph"] == body["graph"] and out["errors_msg"][0]["code"].startswith("patch_")
