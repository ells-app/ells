"""Screen messages as a code and values, so the web can word them itself (apps/web/src/copy/ko.ts).

The sentences stay where they are raised. The catalog is read from those same literals, so a response can carry
`<field>_msg = {"code", "values"}` next to the sentence without changing how anything runs, old records included.
"""

import ast
import hashlib
import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from .i18n import language

ROOT = Path(__file__).parent
HANGUL = re.compile("[가-힣]")
# the terminal, particle rules and the port name table are not screen messages
SKIP_FILES = {"cli.py", "messages.py", "graph/josa.py", "graph/names.py", "experiments/judge_prompts.py", "export.py", "practice.py"}
# subtrees that hold what the user or a model wrote
SKIP_KEYS = {"graph", "nodes", "edges", "config", "ui", "label", "name", "role", "memo", "output", "outputs", "output_json",
             "inputs", "prompt", "prompts", "patch", "raw", "response"}
PARTICLES = {"이/가": "(?:이|가)", "은/는": "(?:은|는)", "을/를": "(?:을|를)", "와/과": "(?:와|과)", "로/으로": "(?:으로|로)"}
SUFFIX_STARTS = (", ", " · ", " (", " —", ". ")
MIN_LITERAL = 4
# "'Writer': [timeout] " before a runner's or a stage's sentence: a station's name and a kind, kept as they are
WRAPPER = re.compile(r"((?:'[^'\n]*': )?(?:\[\w+\] )?)(.+)", re.DOTALL)

Part = str | tuple[int, str | None]  # literal text, or (value index, particle pair)


def _parts(node: ast.expr) -> list[Part]:
    if isinstance(node, ast.Constant):
        return [node.value]
    out: list[Part] = []
    index = 0
    for value in node.values:  # type: ignore[attr-defined]
        if isinstance(value, ast.Constant):
            out.append(value.value)
            continue
        call, pair = value.value, None
        if isinstance(call, ast.Call) and getattr(call.func, "id", "") == "josa" and isinstance(call.args[1], ast.Constant):
            pair = call.args[1].value
        out.append((index, pair))
        index += 1
    return out


def _literal(parts: list[Part]) -> str:
    return "".join(p for p in parts if isinstance(p, str))


@lru_cache
def catalog() -> dict[str, list[Part]]:
    found: dict[str, list[Part]] = {}
    for path in sorted(ROOT.rglob("*.py")):
        rel = path.relative_to(ROOT).as_posix()
        if rel in SKIP_FILES:
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"))
        parents = {c: p for p in ast.walk(tree) for c in ast.iter_child_nodes(p)}
        for node in ast.walk(tree):
            if not (isinstance(node, ast.JoinedStr) or (isinstance(node, ast.Constant) and isinstance(node.value, str))):
                continue
            parent = parents.get(node)
            if isinstance(parent, (ast.JoinedStr, ast.Expr, ast.Compare)):  # a piece, a docstring, a test
                continue
            if isinstance(parent, ast.Call) and getattr(parent.func, "id", "") == "josa":
                continue
            parts = _parts(node)
            text = _literal(parts)
            if not HANGUL.search(text):
                continue
            if text.rstrip().endswith(":") and isinstance(parts[-1], str):  # "… 오류: " + the reason
                parts = [*parts, (sum(1 for p in parts if not isinstance(p, str)), None)]
            key = "".join(p if isinstance(p, str) else "{%s}" % (p[1] or "") for p in parts)
            code = f"{path.stem}_{hashlib.sha1(key.encode()).hexdigest()[:6]}"
            found[code] = parts
    return found


@lru_cache
def _matchers() -> tuple[dict[str, str], list[tuple[str, re.Pattern[str]]], list[tuple[str, re.Pattern[str]]]]:
    exact: dict[str, str] = {}
    patterns: list[tuple[int, str, str, bool]] = []
    for code, parts in catalog().items():
        if all(isinstance(p, str) for p in parts):
            exact.setdefault("".join(parts), code)  # type: ignore[arg-type]
        literal = _literal(parts)
        suffix = isinstance(parts[0], str) and parts[0].startswith(SUFFIX_STARTS)
        if len(literal) < MIN_LITERAL and not suffix:
            continue
        regex = "".join(re.escape(p) if isinstance(p, str) else (f"(.+?){PARTICLES[p[1]]}" if p[1] else "(.*?)") for p in parts)
        # a position is a number: "… 오류 — 8번째 글자 근처" must not be read as the position "… 오류 — 8"
        regex = regex.replace("(.*?)" + re.escape("번째 글자"), r"(\d+)" + re.escape("번째 글자"))
        patterns.append((len(literal), code, regex, suffix))
    patterns.sort(key=lambda p: -p[0])
    full = [(code, re.compile(regex, re.DOTALL)) for _, code, regex, _ in patterns]
    tails = [(code, re.compile(f"(.+?){regex}", re.DOTALL)) for _, code, regex, suffix in patterns if suffix]
    return exact, full, tails


def code_of(sentence: str, depth: int = 0) -> dict[str, Any] | None:
    """{"code", "values"} for a sentence the engine wrote, {"parts": [...]} for two of them joined, else None."""
    if depth > 3 or not HANGUL.search(sentence):
        return None
    exact, full, tails = _matchers()

    def value(text: str) -> Any:
        return code_of(text, depth + 1) or text

    if sentence in exact:
        return {"code": exact[sentence], "values": []}
    for code, pattern in full:
        if m := pattern.fullmatch(sentence):
            return {"code": code, "values": [value(g) for g in m.groups()]}
    for code, pattern in tails:
        if m := pattern.fullmatch(sentence):
            head, *rest = m.groups()
            if first := code_of(head, depth + 1):
                return {"parts": [first, {"code": code, "values": [value(g) for g in rest]}]}
    if (m := WRAPPER.fullmatch(sentence)) and m[1] and (inner := code_of(m[2], depth + 1)):
        return {"parts": [{"text": m[1]}, inner]}
    return None


KIND = re.compile(r"\[(?:unavailable|rate_limited|timeout|bad_output|other)\] ")  # for the records, not the screen


@lru_cache
def _english_templates() -> dict[str, str]:
    """The web's English sentences with {0}, {1} for the values: written from copy/en.ts and checked by its tests."""
    return json.loads((ROOT / "messages_en.json").read_text(encoding="utf-8"))


def _say(msg: dict[str, Any] | str) -> str | None:
    if isinstance(msg, str):
        return msg
    if "text" in msg:
        return msg["text"]
    if "parts" in msg:
        said = [_say(p) for p in msg["parts"]]
        return None if None in said else "".join(said)  # type: ignore[arg-type]
    template = _english_templates().get(msg["code"])
    if template is None:
        return None
    values = [_say(v) or "" for v in msg["values"]]
    return re.sub(r"\{(\d+)\}", lambda m: values[int(m[1])] if int(m[1]) < len(values) else "", template)


def shown(sentence: str) -> str:
    """An engine sentence as the terminal shows it: in the chosen language, without the error kind."""
    if language() == "en" and (msg := code_of(sentence)):
        sentence = _say(msg) or sentence
    return KIND.sub("", sentence)


def annotate(body: Any) -> Any:
    """The same body with `<key>_msg` beside every engine sentence."""
    if isinstance(body, list):
        return [annotate(v) for v in body]
    if not isinstance(body, dict):
        return body
    out: dict[str, Any] = {}
    for key, v in body.items():
        if key == "label" and "lower_is_better" in body and (msg := code_of(str(v))):  # a measure's name is the engine's
            out[key], out["label_msg"] = v, msg
            continue
        if key in SKIP_KEYS:
            out[key] = v
            continue
        out[key] = annotate(v)
        if isinstance(v, str):
            if msg := code_of(v):
                out[f"{key}_msg"] = msg
        elif isinstance(v, list) and v and all(isinstance(x, str) for x in v):
            coded = [code_of(x) for x in v]
            if any(coded):
                out[f"{key}_msg"] = coded
    return out
