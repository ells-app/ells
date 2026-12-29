"""Helpers shared by runners that must return a JSON object."""

import json
from typing import Any

from ..graph.josa import josa

_DECODER = json.JSONDecoder()


def extract_first_json_object(text: str) -> dict[str, Any] | None:
    """First `{...}` in the text that parses as a JSON object (models wrap JSON in prose or code fences)."""
    start = text.find("{")
    while start != -1:
        try:
            value, _ = _DECODER.raw_decode(text, start)
        except ValueError:
            start = text.find("{", start + 1)
            continue
        if isinstance(value, dict):
            return value
        start = text.find("{", start + 1)
    return None


def validate_instance(value: Any, schema: dict[str, Any], where: str = "(최상위)") -> list[str]:
    """Checks a value against the schema subset (object/array/string/number/integer/boolean/enum). Korean messages."""
    if "enum" in schema:
        return [] if value in schema["enum"] else [f"{where}: {value!r} 값은 허용된 값 {schema['enum']} 이 아닙니다."]
    kind = schema.get("type")
    if kind == "string":
        return [] if isinstance(value, str) else [f"{where}: 문자열이어야 합니다."]
    if kind == "boolean":
        return [] if isinstance(value, bool) else [f"{where}: true/false 여야 합니다."]
    if kind == "integer":
        ok = isinstance(value, int) and not isinstance(value, bool)
        return [] if ok else [f"{where}: 정수여야 합니다."]
    if kind == "number":
        ok = isinstance(value, (int, float)) and not isinstance(value, bool)
        return [] if ok else [f"{where}: 숫자여야 합니다."]
    if kind == "array":
        if not isinstance(value, list):
            return [f"{where}: 배열이어야 합니다."]
        items = schema.get("items")
        out: list[str] = []
        if isinstance(items, dict):
            for i, item in enumerate(value):
                out.extend(validate_instance(item, items, f"{where}[{i}]"))
        return out
    if kind == "object":
        if not isinstance(value, dict):
            return [f"{where}: 객체여야 합니다."]
        out = []
        for name in schema.get("required", []):
            if name not in value:
                out.append(f"{where}: 필수 필드 {josa(name, '이/가')} 없습니다.")
        props = schema.get("properties", {})
        for name, sub in props.items():
            if name in value and isinstance(sub, dict):
                out.extend(validate_instance(value[name], sub, name if where == "(최상위)" else f"{where}.{name}"))
        return out
    return []  # unknown type: the graph validator already complains about the schema itself


def placeholder_for(schema: dict[str, Any] | None) -> Any:
    """An empty but valid-looking value for a schema (mock runner without scripted replies)."""
    if not schema:
        return {}
    if "enum" in schema:
        return schema["enum"][0]
    kind = schema.get("type")
    if kind == "object":
        return {k: placeholder_for(v) for k, v in schema.get("properties", {}).items() if isinstance(v, dict)}
    if kind == "array":
        return []
    return {"string": "", "number": 0, "integer": 0, "boolean": False}.get(kind, None)
