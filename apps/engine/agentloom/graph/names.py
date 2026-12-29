"""The names an incoming connection can be written under in a role text or an input template.

The engine's name is the edge's `as` (else the source node id). The screen shows many of them in Korean, so that word
works too. A screen name that two connections would share stands for neither. Mirrors web `lib/names.ts`.
"""

import re

_PORTS = {
    "paper": "논문",
    "answer": "답",
    "feedback": "피드백",
    "grade": "채점",
    "verdict": "검증 결과",
    "approved": "승인 결과",
    "score": "점수",
    "errors": "오류",
    "ok": "통과 여부",
    "reason": "이유",
    "plan": "계획",
    "code": "코드",
    "review": "검토",
    "item": "항목",
    "question": "문제",
    "problem": "지문",
    "student": "학생 답",
    "graded": "채점 결과",
    "correct": "정답 여부",
    "explanation": "설명",
    "summary": "요약",
    "category": "갈래",
    "result": "결과",
    "draft": "초안",
    "title": "제목",
    "topic": "주제",
    "solution": "풀이",
    "comment": "의견",
}
_HANGUL = re.compile("[가-힣]")


def screen_name(name: str, source_label: str) -> str:
    """A known name in Korean, a Korean name as it is, otherwise the sending node's label."""
    return _PORTS.get(name) or (name if _HANGUL.search(name) else source_label)


def input_aliases(inputs: list[tuple[str, str]]) -> tuple[dict[str, str], dict[str, set[str]]]:
    """(name, source label) per incoming connection -> (every accepted name -> engine name, shared screen names)."""
    keys = {name for name, _ in inputs}
    shown: dict[str, set[str]] = {}
    for name, source in inputs:
        shown.setdefault(screen_name(name, source), set()).add(name)
    aliases = {k: k for k in keys}
    clashes: dict[str, set[str]] = {}
    for label, names in shown.items():
        if names == {label}:
            continue
        if len(names) == 1 and label not in keys:
            aliases[label] = next(iter(names))
        else:
            clashes[label] = names | ({label} & keys)
    return aliases, clashes
