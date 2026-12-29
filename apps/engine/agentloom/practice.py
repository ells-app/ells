"""An example team run once in practice mode (Phase 27b): every model call goes to the mock runner, so it needs no
account and costs nothing. The sample words here are data for a run, not screen messages (messages.py skips this file).
"""

from typing import Any

from .graph.schema import GraphBody
from .i18n import pick

# These run other programs (training, scoring scripts), which cannot be imitated: such teams have no practice button.
UNSUPPORTED = {"train", "register", "eval", "promote", "scicheck"}


def can_practise(body: GraphBody) -> bool:
    return bool(body.nodes) and not any(n.type in UNSUPPORTED for n in body.nodes)


def _sample_input() -> str:
    return pick(
        "식물은 빛의 색에 따라 자라는 속도가 달랐다. 같은 조건에서 세 번 재어 보니 빨간빛에서 가장 빨리 자랐다. "
        "회의에서는 다음 달에 한 번 더 재어 보기로 했고, 정리는 지민이 맡는다.",
        "Plants grew at different speeds under different colours of light. Measured three times under the same "
        "conditions, they grew fastest in red light. The meeting decided to measure once more next month, and Jimin "
        "will write it up.",
    )


def _value(schema: dict[str, Any], score: int) -> Any:
    """A value that fits the schema and reads well: the score given, yes for yes/no, a short sentence for text."""
    if schema.get("enum"):
        return schema["enum"][0]
    kind = schema.get("type")
    if kind == "object":
        return {name: _value(sub, score) for name, sub in (schema.get("properties") or {}).items()}
    if kind == "array":
        return [_value(schema.get("items") or {"type": "string"}, score)]
    if kind in ("integer", "number"):
        return max(schema.get("minimum", score), min(schema.get("maximum", score), score))
    if kind == "boolean":
        return True
    return pick("모의 실행의 예시 문장이에요.", "A sample sentence from practice mode.")


def practice_body(body: GraphBody) -> GraphBody:
    """The same team with every model replaced by written sample replies, and something put in where it asks."""
    data = body.model_dump(mode="json", by_alias=True, exclude_none=True)
    for node in data["nodes"]:
        config = node.setdefault("config", {})
        if node["type"] == "session":
            if config.get("output_format") == "json":
                schema = config.get("output_schema") or {"type": "object"}
                replies = [_value(schema, 72), _value(schema, 90)]  # a low score first, so a send-back line is seen
            else:
                label = node.get("label") or node["id"]
                replies = [pick(f"'{label}' 정거장이 모의 실행으로 쓴 예시 글이에요.\n\n진짜 AI를 고르면 여기에 그 답이 들어가요.",
                                f"Sample text written by the '{label}' station in practice mode.\n\nWith a real AI chosen, its answer goes here.")]
            config.update(runner="mock", model="", params={"mock_responses": replies, "mock_delay_ms": 600})
        elif node["type"] == "input" and not (config.get("kind", "text") == "text" and config.get("text", "").strip()):
            config.update(kind="text", text=_sample_input(), files=[], folder="", csv=False)
    return GraphBody.model_validate(data)
