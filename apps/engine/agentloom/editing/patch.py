"""Graph change patches (Phase 7d): what a sentence like "채점 뒤에 사람 승인 노드를 넣어 줘" turns into.

A patch is data: it is checked and applied here, never trusted. `apply_patch` returns the changed graph and the
list of what changed (for the canvas preview), or the reasons the patch cannot be applied. Nothing is saved.
"""

import copy
import json
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError

from ..graph.josa import josa
from ..graph.josa import josa
from ..i18n import pick
from ..graph.schema import Edge, GraphBody, Node
from ..graph.validate import validate_graph

NODE = TypeAdapter(Node)
EDGE = TypeAdapter(Edge)

GAP_X = 240.0
GAP_Y = 110.0


class ConfigUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    node_id: str
    config: dict[str, Any] = Field(default_factory=dict)  # merged into the node's config (nested objects merge, everything else is replaced)
    label: str | None = None


class GraphPatch(BaseModel):
    """`add_nodes` / `add_edges` are full node / edge objects as in the graph JSON; `update_config` changes existing nodes."""

    model_config = ConfigDict(extra="forbid")

    summary: str = ""  # one sentence: what the change does (shown above the preview)
    title: str = ""  # a short name for the graph, when a whole graph is drafted
    add_nodes: list[dict[str, Any]] = Field(default_factory=list)
    remove_nodes: list[str] = Field(default_factory=list)
    add_edges: list[dict[str, Any]] = Field(default_factory=list)
    remove_edges: list[str] = Field(default_factory=list)
    update_config: list[ConfigUpdate] = Field(default_factory=list)


class PatchDiff(BaseModel):
    """What the patch changes, as ids, for the canvas preview: additions dashed, removals faded."""

    added_nodes: list[str] = Field(default_factory=list)
    removed_nodes: list[str] = Field(default_factory=list)
    updated_nodes: list[str] = Field(default_factory=list)
    added_edges: list[str] = Field(default_factory=list)
    removed_edges: list[str] = Field(default_factory=list)


class PatchOutcome(BaseModel):
    ok: bool
    errors: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    graph: GraphBody | None = None
    diff: PatchDiff = Field(default_factory=PatchDiff)


def parse_patch(data: Any) -> tuple[GraphPatch | None, str]:
    """A patch from model output, or why it is not one."""
    if not isinstance(data, dict):
        return None, "응답이 JSON 객체가 아닙니다."
    try:
        return GraphPatch.model_validate(data), ""
    except ValidationError as exc:
        first = exc.errors()[0]
        where = ".".join(str(p) for p in first["loc"])
        if first["type"] == "extra_forbidden":
            return None, f"답에 알 수 없는 항목 '{where}'이 있어서 적용할 수 없습니다."
        return None, f"패치 형식이 맞지 않습니다 ({where}): {first['msg']}"


def _merge(base: dict[str, Any], extra: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(base)
    for k, v in extra.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict) and k != "output_schema":
            out[k] = _merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


def _err(exc: ValidationError) -> str:
    first = exc.errors()[0]
    where = ".".join(str(p) for p in first["loc"][1:] if not isinstance(p, int)) or "형식"
    return f"{where}: {first['msg']}"


def _dump(graph: GraphBody) -> dict[str, Any]:
    return graph.model_dump(mode="json", by_alias=True, exclude_none=True)


def apply_patch(graph: GraphBody, patch: GraphPatch) -> PatchOutcome:
    """Applies `patch` to a copy of `graph` and checks the result. Every problem is listed (not only the first)."""
    errors: list[str] = []
    data = _dump(graph)
    nodes: dict[str, dict[str, Any]] = {n["id"]: n for n in data["nodes"]}
    edges: dict[str, dict[str, Any]] = {e["id"]: e for e in data["edges"]}
    diff = PatchDiff()
    before = {(i.level, i.node_id, i.edge_id, i.message) for i in validate_graph(graph)}

    for node_id in dict.fromkeys(patch.remove_nodes):
        if node_id not in nodes:
            errors.append("지우려는 정거장이 그래프에 없습니다.")
            continue
        del nodes[node_id]
        diff.removed_nodes.append(node_id)
    for edge_id in dict.fromkeys(patch.remove_edges):
        if edge_id not in edges:
            errors.append("지우려는 선이 그래프에 없습니다.")
            continue
        del edges[edge_id]
        diff.removed_edges.append(edge_id)
    for edge_id, e in list(edges.items()):  # a connection cannot outlive its end
        if e["source"] not in nodes or e["target"] not in nodes:
            del edges[edge_id]
            diff.removed_edges.append(edge_id)

    right = max((n.get("position", {}).get("x", 0.0) for n in nodes.values()), default=-GAP_X)
    anchor_y = next(iter(nodes.values())).get("position", {}).get("y", 0.0) if nodes else 0.0
    placed = 0
    for raw in patch.add_nodes:
        node_id = raw.get("id") if isinstance(raw, dict) else None
        if not isinstance(node_id, str) or not node_id.strip():
            errors.append("추가하려는 정거장의 내용이 빠져 있습니다.")
            continue
        if node_id in nodes:
            errors.append(f"추가하려는 정거장 '{raw.get('label') or '이름 없음'}'이 이미 있는 정거장과 겹칩니다.")
            continue
        item = dict(raw)
        item.setdefault("label", pick("새 정거장", "New station"))
        if "position" not in item:  # the model does not know the canvas: put new nodes in a column to the right
            item["position"] = {"x": right + GAP_X, "y": anchor_y + placed * GAP_Y}
            placed += 1
        try:
            nodes[node_id] = NODE.validate_python(item).model_dump(mode="json", by_alias=True, exclude_none=True)
        except ValidationError as exc:
            errors.append(f"'{item['label']}' 정거장을 만들 수 없습니다 - {_err(exc)}")
            continue
        diff.added_nodes.append(node_id)

    for upd in patch.update_config:
        cur = nodes.get(upd.node_id)
        if cur is None:
            errors.append("바꾸려는 정거장이 그래프에 없습니다.")
            continue
        item = dict(cur)
        item["config"] = _merge(cur.get("config", {}), upd.config)
        if upd.label is not None:
            item["label"] = upd.label
        try:
            nodes[upd.node_id] = NODE.validate_python(item).model_dump(mode="json", by_alias=True, exclude_none=True)
        except ValidationError as exc:
            errors.append(f"'{cur.get('label') or '이름 없음'}'의 설정을 바꿀 수 없습니다 - {_err(exc)}")
            continue
        if upd.node_id not in diff.updated_nodes and upd.node_id not in diff.added_nodes:
            diff.updated_nodes.append(upd.node_id)

    for raw in patch.add_edges:
        edge_id = raw.get("id") if isinstance(raw, dict) else None
        if not isinstance(edge_id, str) or not edge_id.strip():
            errors.append("추가하려는 선의 내용이 빠져 있습니다.")
            continue
        if edge_id in edges:
            errors.append("추가하려는 선이 이미 있습니다.")
            continue
        try:
            edge = EDGE.validate_python(raw).model_dump(mode="json", by_alias=True, exclude_none=True)
        except ValidationError as exc:
            errors.append(f"추가하려는 선을 만들 수 없습니다 - {_err(exc)}")
            continue
        missing = [x for x in (edge["source"], edge["target"]) if x not in nodes]
        if missing:
            errors.append("추가하려는 선의 끝에 있는 정거장이 그래프에 없습니다.")
            continue
        edges[edge_id] = edge
        diff.added_edges.append(edge_id)

    if errors:
        return PatchOutcome(ok=False, errors=errors, diff=diff)

    try:
        result = GraphBody.model_validate({"name": graph.name, "nodes": list(nodes.values()), "edges": list(edges.values())})
    except ValidationError as exc:  # should not happen: every part was validated above
        return PatchOutcome(ok=False, errors=[f"패치를 적용한 그래프가 올바르지 않습니다: {_err(exc)}"], diff=diff)
    issues = validate_graph(result)
    fresh = [i for i in issues if (i.level, i.node_id, i.edge_id, i.message) not in before]  # what this patch broke, not what was already wrong
    bad = [i.message for i in fresh if i.level == "error"]
    warnings = [i.message for i in fresh if i.level == "warning"]
    if not (patch.add_nodes or patch.remove_nodes or patch.add_edges or patch.remove_edges or patch.update_config):
        return PatchOutcome(ok=False, errors=["바꿀 내용이 없습니다" + (f": {patch.summary}" if patch.summary else ".")], diff=diff)
    if bad:
        return PatchOutcome(ok=False, errors=[f"적용하면 그래프에 오류가 생깁니다: {m}" for m in bad], warnings=warnings, diff=diff)
    return PatchOutcome(ok=True, warnings=warnings, graph=result, diff=diff)


# ------------------------------------------------------------------------------------------ prompt

SCHEMA_SUMMARY = """\
Graph JSON: {"name", "nodes": [...], "edges": [...]}.

Node = {"id": str (unique), "type": ..., "label": str, "position": {"x","y"} (optional for new nodes), "config": {...}, "ui": {"memo": str} (optional: one line shown on the station)}
- "session": one AI session. config: runner ("claude_code"|"codex"|"gemini_cli"|"ollama"|"api"|"mock"), model (str; claude_code: "haiku"|"sonnet"|"opus"; codex and gemini_cli: "default"; ollama: a local model name; api: "provider/model"),
  role (system prompt; {<name>} of an incoming edge is replaced by its value), input_template (text with {{inputs.<name>}} where <name> is the "as" of an incoming edge), output_format ("text"|"json"),
  output_schema (JSON Schema object, only for json output), params (object), workdir ("shared"), allowed_tools (list of str)
- "dataset": config: source ("folder"|"jsonl"), path, glob, limit, shuffle, seed. The graph runs once per item; a dataset has no incoming edge.
- "human": asks a person to approve. config: once_per_run (bool), message (str)
- "checkpoint": config: {}
- "export": config: name, format ("chat"|"pair"), source_node, input_of ("first"|"last"), score_node, condition
- "router": sends its input along exactly one outgoing edge. config: rules [{"condition", "edge" (id of an outgoing edge), "label"}], default_edge
- Stage nodes run ONCE after all dataset items are done, take their input from an "export" node (or the stage before), and only lead to other stage nodes:
  "train": runs an external training command. config: preset ("scicheck-qlora"|"custom"), data (jsonl; empty = the export file), model, max_steps, convert (bool), python, train_script, convert_script, config_file, workdir, base_dir, timeout_min
  "register": makes an Ollama model from a base model + the trained adapter. config: model_name, base_model (Ollama model), adapter (empty = the train node's), system, parameters
  "eval": compares two Ollama models on the same set. config: baseline_model, model (empty = the registered one), path (jsonl of chat examples), limit, scorer ("exact"|"json_field"|"json_equal"), field, user_suffix, think, temperature, seed, num_predict
Edge = {"id": str (unique), "source": node id, "target": node id, "type": "handoff"|"parallel"|"loop", "config": {...}}
- edge config: "as" (input name for the target's template), mode ("full"|"field"|"file"), field, condition (e.g. "score >= 85", read from the source's JSON output), max_iterations (loop only, required for loop), required (bool)
- "parallel": targets of the same source run at the same time; a node after them waits for all. "loop": goes back to an earlier node while its condition holds, at most max_iterations times.

Patch = {"summary": one sentence, "title"?: a short graph name (only when asked), "add_nodes": [Node], "remove_nodes": [id], "add_edges": [Edge], "remove_edges": [id], "update_config": [{"node_id", "config": {partial config merged into the node's}, "label"?}]}
Rules: removing a node also removes its edges. New ids must not exist yet. Every edge needs existing endpoints (after the patch). Keep the change as small as the request needs.
To put a node between A and B: remove_edges the old A->B edge, add the node, add_edges A->new and new->B (reuse the old edge's "as" for the one that feeds B).
"""

SYSTEM = (
    "You edit ells graphs. Given a request in natural language and the current graph, answer with ONE JSON object: a patch that "
    "makes the change. No prose, no code fences. If the request cannot be done with the schema, answer {\"summary\": \"<why not>\"} with no changes."
)

PATCH_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "title": {"type": "string"},
        "add_nodes": {"type": "array", "items": {"type": "object"}},
        "remove_nodes": {"type": "array", "items": {"type": "string"}},
        "add_edges": {"type": "array", "items": {"type": "object"}},
        "remove_edges": {"type": "array", "items": {"type": "string"}},
        "update_config": {"type": "array", "items": {"type": "object"}},
    },
}


def build_prompt(instruction: str, graph: GraphBody) -> str:
    return (
        f"## Schema\n{SCHEMA_SUMMARY}\n## Current graph\n{json.dumps(_dump(graph), ensure_ascii=False, indent=1)}\n\n"
        f"## Request\n{instruction.strip()}\n\nAnswer with the patch JSON only."
        + pick("", " Write the summary, the title and every station label, role and memo in English.")
    )
