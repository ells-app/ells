"""Turning what flowed in over the edges into a node's prompt (docs/ARCHITECTURE.md section 3)."""

import json
import re
from typing import Any

def edge_value(mode: str, field: str | None, text: str, obj: dict[str, Any] | None) -> str:
    """The text an edge carries from its source's output.

    full -> the whole output; field -> one field of the JSON output (strings as they are, everything else as JSON);
    file -> the output is taken to be a file path and is passed on as it is.
    """
    if mode != "field" or not field:
        return text
    cur: Any = obj
    for part in field.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return ""
        cur = cur[part]
    return cur if isinstance(cur, str) else json.dumps(cur, ensure_ascii=False)


def render_role(role: str, inputs: dict[str, str], aliases: dict[str, str]) -> str:
    """`{x}` in a role text -> the value of the connection `x` names (graph/names.py; empty while nothing has arrived
    yet). Every other brace, `{{inputs.x}}` included, stays as written."""
    if not aliases:
        return role
    ref = "|".join(re.escape(n) for n in sorted(aliases, key=len, reverse=True))
    return re.sub(rf"(?<!\{{)\{{({ref})\}}(?!\}})", lambda m: inputs.get(aliases[m.group(1)], ""), role)


def render_inputs(template: str, inputs: dict[str, str], aliases: dict[str, str] | None = None) -> str:
    """`{{inputs.x}}` -> the value of the connection `x` names (empty when nothing arrived yet, e.g. loop feedback on
    the first pass).

    Without a template every input becomes a `## <name>` section, in arrival order.
    """
    if not template.strip():
        return "\n\n".join(f"## {name}\n{value}" for name, value in inputs.items())
    names = aliases or {}
    # Screen names may hold spaces, so they are listed out ahead of the plain identifier form.
    listed = "".join(f"{re.escape(n)}|" for n in sorted(names, key=len, reverse=True))
    ref = rf"\{{\{{\s*inputs\.({listed}[^\W\d]\w*)\s*\}}\}}"
    return re.sub(ref, lambda m: inputs.get(names.get(m.group(1), m.group(1)), ""), template)
