"""Graph validation (docs/ARCHITECTURE.md section 2). Messages are Korean.

Rule of thumb: structural mistakes that would break execution are errors; things that are
merely unfinished (empty model, empty dataset path, node without input) are warnings.
"""

import re
from typing import Any

from ..training.presets import project_root
from .josa import josa
from .josa import josa
from .condition import ConditionSyntaxError, condition_fields, parse_condition
from .names import input_aliases, screen_name, screen_name
from .schema import (
    RESERVED_NODE_TYPES,
    STAGE_NODE_TYPES,
    DatasetNode,
    Edge,
    EvalNode,
    ExportNode,
    GraphBody,
    Issue,
    Node,
    PromoteNode,
    ScicheckNode,
    RegisterNode,
    RouterNode,
    SessionNode,
    TrainNode,
)

_MODEL_NAME = re.compile(r"[A-Za-z0-9][\w.\-:/]*")
_SCALAR_TYPES = {"string", "number", "integer", "boolean"}
_TEMPLATE_REF = re.compile(r"\{\{\s*inputs\.([^{}]+?)\s*\}\}")


def _name(node: Node) -> str:
    return node.label.strip() or "이름 없는 정거장"


KINDS = {"train": "학습", "register": "모델 등록", "eval": "평가", "promote": "승격 규칙", "scicheck": "scicheck 단계", "export": "학습 데이터 내보내기"}


def _kind(node: Node) -> str:
    return KINDS.get(node.type, "이 정거장")


def validate_graph(graph: GraphBody) -> list[Issue]:
    issues: list[Issue] = []

    def err(message: str, node_id: str | None = None, edge_id: str | None = None) -> None:
        issues.append(Issue(level="error", node_id=node_id, edge_id=edge_id, message=message))

    def warn(message: str, node_id: str | None = None, edge_id: str | None = None) -> None:
        issues.append(Issue(level="warning", node_id=node_id, edge_id=edge_id, message=message))

    # ---- ids ------------------------------------------------------------------------------
    nodes: dict[str, Node] = {}
    for n in graph.nodes:
        if n.id in nodes:
            err(f"{josa(_name(n), '와/과')} 같은 정거장이 두 번 들어 있습니다.", node_id=n.id)
        else:
            nodes[n.id] = n
    seen_edges: set[str] = set()
    for e in graph.edges:
        if e.id in seen_edges:
            err("같은 선이 두 번 들어 있습니다.", edge_id=e.id)
        seen_edges.add(e.id)

    # ---- dangling edges -------------------------------------------------------------------
    edges: list[Edge] = []
    for e in graph.edges:
        missing = [x for x in (e.source, e.target) if x not in nodes]
        if missing:
            err(f"끊어진 선입니다: 없는 정거장 {len(missing)}곳을 가리킵니다.", edge_id=e.id)
        else:
            edges.append(e)

    forward = [e for e in edges if e.type != "loop"]
    loops = [e for e in edges if e.type == "loop"]

    # ---- cycles made of non-loop edges ----------------------------------------------------
    for comp in _cyclic_components(list(nodes), forward):
        names = ", ".join(_name(nodes[i]) for i in comp)
        for node_id in comp:
            err(
                f"'{_name(nodes[node_id])}' 노드가 되돌림이 아닌 선으로 만든 순환에 속합니다 (순환: {names}). "
                "되돌아가는 선은 종류를 '되돌아가기'로 바꾸세요.",
                node_id=node_id,
            )
        for e in forward:
            if e.source in comp and e.target in comp:
                err("이 선이 순환을 만듭니다. 되돌아가는 선이면 종류를 '되돌아가기'로 바꾸세요.", edge_id=e.id)

    # ---- loop edges -----------------------------------------------------------------------
    adjacency = _adjacency(forward)
    for e in loops:
        n = e.config.max_iterations
        if n is None:
            err("되돌아가는 선에 최대 횟수가 없습니다. 끝없이 반복하지 않으려면 꼭 필요합니다.", edge_id=e.id)
        elif n < 1:
            err("최대 횟수는 1 이상이어야 합니다.", edge_id=e.id)
        if not (e.config.condition or "").strip():
            warn("되돌아가는 선에 조건이 없어서 항상 최대 횟수만큼 반복합니다.", edge_id=e.id)
        if e.target != e.source and e.source not in _reachable(adjacency, e.target):
            warn(
                f"되돌아가는 선이 앞쪽으로 가지 않습니다: '{_name(nodes[e.target])}' 에서 "
                f"'{_name(nodes[e.source])}'까지 이어지는 일반 선이 없습니다.",
                edge_id=e.id,
            )

    # ---- conditions and field handoff -----------------------------------------------------
    for e in edges:
        src = nodes[e.source]
        cond = (e.config.condition or "").strip()
        if cond:
            try:
                expr = parse_condition(cond)
            except ConditionSyntaxError as exc:
                err(f"조건식 오류 — {exc}", edge_id=e.id)
            else:
                if not _is_json_session(src) and src.type not in STAGE_NODE_TYPES:  # a stage node's result is always a JSON object (eval: delta.f1_strict, promote: promote)
                    err(
                        f"JSON 출력이 아닌 노드('{_name(src)}')에는 조건을 걸 수 없습니다. "
                        "노드의 출력 형식을 JSON 으로 바꾸거나 조건을 지우세요.",
                        edge_id=e.id,
                    )
                else:
                    for path in condition_fields(expr):
                        if _schema_lacks(src, path):
                            err(f"조건식의 필드 '{path}' 가 '{_name(src)}' 의 출력 스키마에 없습니다.", edge_id=e.id)
        if e.config.mode == "field":
            fld = (e.config.field or "").strip()
            if not fld:
                err("전달 방식이 '필드'인데 필드 이름이 비어 있습니다.", edge_id=e.id)
            elif not _is_json_session(src):
                err(f"JSON 출력이 아닌 노드('{_name(src)}')에서는 필드를 골라 전달할 수 없습니다.", edge_id=e.id)
            elif _schema_lacks(src, fld):
                err(f"전달할 필드 '{fld}' 가 '{_name(src)}' 의 출력 스키마에 없습니다.", edge_id=e.id)

    # ---- incoming input names (`as`) ------------------------------------------------------
    incoming: dict[str, list[Edge]] = {i: [] for i in nodes}
    for e in edges:
        incoming[e.target].append(e)
    for node_id, ins in incoming.items():
        by_name: dict[str, list[Edge]] = {}
        for e in ins:
            by_name.setdefault(e.config.as_ or e.source, []).append(e)
        for as_name, group in by_name.items():
            if len(group) > 1:
                for e in group:
                    warn(f"같은 정거장으로 들어오는 선들의 입력 이름 '{screen_name(as_name, _name(nodes[e.source]))}'이 겹칩니다. 입력 이름을 서로 다르게 정하세요.", edge_id=e.id)

    # ---- per node -------------------------------------------------------------------------
    datasets = [n for n in nodes.values() if n.type in ("dataset", "input")]
    if len(datasets) > 1:
        for n in datasets:
            err("데이터셋 노드는 그래프에 하나만 둘 수 있습니다 (항목마다 그래프 전체를 한 번씩 실행하기 때문입니다).", node_id=n.id)
    for node in nodes.values():
        if node.type in RESERVED_NODE_TYPES:
            warn(f"'{node.type}' 노드는 {RESERVED_NODE_TYPES[node.type]} 에서 지원됩니다. 지금은 실행할 수 없습니다.", node_id=node.id)
        elif node.type == "session":
            _check_session(node, incoming[node.id], nodes, warn, err)
        elif node.type == "input":
            if incoming[node.id]:
                err("넣기 칸에는 들어오는 선을 이을 수 없어요.", node_id=node.id)
        elif node.type == "output":
            if not incoming[node.id]:
                warn("받기 칸에 들어오는 선이 없어요.", node_id=node.id)
        elif node.type == "dataset":
            if not node.config.path.strip():
                warn("데이터셋 경로가 비어 있습니다.", node_id=node.id)
            if node.config.limit is not None and node.config.limit < 1:
                err("항목 수 제한은 1 이상이어야 합니다.", node_id=node.id)
            if incoming[node.id]:
                warn("데이터셋 노드는 입력을 받지 않습니다. 들어오는 연결은 무시됩니다.", node_id=node.id)
        elif isinstance(node, ExportNode):
            _check_export(node, nodes, forward, adjacency, incoming[node.id], warn, err)
        elif isinstance(node, RouterNode):
            _check_router(node, nodes, incoming[node.id], [e for e in forward if e.source == node.id], warn, err)
        elif node.type in STAGE_NODE_TYPES:
            _check_stage(node, nodes, incoming[node.id], edges, warn, err)

    # ---- parallel edges ---------------------------------------------------------------------
    par_out: dict[str, list[Edge]] = {}
    for e in forward:
        if e.type == "parallel":
            par_out.setdefault(e.source, []).append(e)
    for src_id, group in par_out.items():
        if len(group) == 1:
            warn(f"동시에 넘기는 선이 하나뿐입니다. '{_name(nodes[src_id])}'에서 나가는 동시 선을 둘 이상 만드세요.", edge_id=group[0].id)
    return issues


def _check_stage(node: Node, nodes: dict[str, Node], ins: list[Edge], edges: list[Edge], warn, err) -> None:
    """train / register / eval run once after all items. They take what the export node wrote (or the stage before)."""
    nid = node.id
    for e in edges:
        if e.source != nid and e.target != nid:
            continue
        if e.type == "loop":
            err(f"'{_name(node)}'({_kind(node)})는 항목이 모두 끝난 뒤 한 번만 실행되어 되돌아가는 선을 가질 수 없습니다.", node_id=nid, edge_id=e.id)
        if e.source == nid and nodes[e.target].type not in STAGE_NODE_TYPES:
            err(f"'{_name(node)}'({_kind(node)}) 뒤에는 학습, 모델 등록, 평가 정거장만 이을 수 있습니다.", node_id=nid, edge_id=e.id)
        if e.target == nid and e.config.condition and e.config.condition.strip() and isinstance(nodes[e.source], ExportNode):
            warn(f"'{_name(node)}'({_kind(node)})로 들어오는 선의 조건은 쓰지 않습니다. 내보내기 결과는 파일이라 조건은 평가와 승격 결과에만 걸 수 있습니다.", node_id=nid, edge_id=e.id)
    for e in ins:
        src = nodes[e.source]
        if not isinstance(src, ExportNode) and src.type not in STAGE_NODE_TYPES:
            err(f"'{_name(node)}'({_kind(node)})는 학습 데이터 내보내기나 앞 학습 단계에서만 받을 수 있습니다. 지금은 '{_name(src)}'에서 들어옵니다.", node_id=nid, edge_id=e.id)
    from_export = any(isinstance(nodes[e.source], ExportNode) for e in ins)
    from_stage = [nodes[e.source] for e in ins if nodes[e.source].type in STAGE_NODE_TYPES]
    if isinstance(node, TrainNode):
        c = node.config
        if c.preset == "custom" and not (c.python.strip() and c.train_script.strip()):
            err("직접 설정을 쓰려면 python 실행 파일과 학습 스크립트가 필요합니다.", node_id=nid)
        if c.convert and c.preset == "custom" and not c.convert_script.strip():
            err("변환을 켰다면 변환 스크립트가 필요합니다.", node_id=nid)
        if not c.data.strip() and not from_export and not any(isinstance(s, ScicheckNode) and s.config.step == "build_data" for s in from_stage):
            warn("학습 데이터가 없습니다. 데이터 경로를 정하거나 학습 데이터 내보내기를 앞에 이으세요.", node_id=nid)
    elif isinstance(node, RegisterNode):
        c = node.config
        if not c.model_name.strip():
            err("등록할 모델 이름이 비어 있습니다.", node_id=nid)
        elif not _MODEL_NAME.fullmatch(c.model_name.strip().replace("{round}", "00")):
            err("모델 이름에는 글자·숫자·. _ - : / 만 쓸 수 있습니다 (예: ells-distill:v1).", node_id=nid)
        if not c.base_model.strip():
            err("기반 모델(어댑터를 학습시킨 Ollama 모델)이 비어 있습니다.", node_id=nid)
        if not c.adapter.strip() and not any(isinstance(s, TrainNode) for s in from_stage):
            warn("어댑터 파일이 없습니다. 어댑터 경로를 정하거나 학습 정거장을 앞에 이으세요.", node_id=nid)
    elif isinstance(node, EvalNode):
        c = node.config
        if not c.baseline_model.strip():
            warn("학습 전 모델이 비어 있습니다.", node_id=nid)
        if not c.model.strip() and not any(isinstance(s, RegisterNode) for s in from_stage):
            warn("평가할 새 모델이 없습니다. 새 모델을 정하거나 모델 등록을 앞에 이으세요.", node_id=nid)
        if c.scorer == "scicheck-f1" and c.preset != "scicheck-dev":
            err("채점 방식 scicheck-f1은 평가 세트 scicheck-dev에서만 쓸 수 있습니다 (정답표가 scicheck 의 문항 형식이어야 합니다).", node_id=nid)
        if c.preset == "scicheck-dev":
            if c.scorer != "scicheck-f1":
                warn("평가 세트 scicheck-dev는 항상 scicheck-f1로 채점합니다.", node_id=nid)
            dev = project_root() / "data" / "items" / "dev.jsonl"
            if not dev.is_file():
                warn(f"scicheck-distill 의 dev 평가 세트를 찾을 수 없습니다: {dev}", node_id=nid)
        else:
            if c.scorer == "json_field" and not c.field.strip():
                err("JSON 필드 일치로 채점하려면 비교할 필드가 필요합니다.", node_id=nid)
            if not c.path.strip():
                warn("평가 세트가 없어 학습에 쓴 데이터로 평가합니다. 새 모델에 유리하게 나오니 따로 둔 평가 세트를 지정하세요.", node_id=nid)
    elif isinstance(node, ScicheckNode):
        if node.config.step != "prepare" and not any(isinstance(nodes[i], ScicheckNode) and nodes[i].config.step == "prepare"
                                                      for i in _ancestors(edges, nid)):
            err(f"'{_name(node)}' 앞에는 scicheck 준비 단계가 있어야 합니다.", node_id=nid)
        if node.config.step == "check_stop" and not any(isinstance(s, PromoteNode) for s in from_stage):
            err("종료 조건 판정은 승격 규칙 바로 뒤에 이어야 합니다.", node_id=nid)
    elif isinstance(node, PromoteNode):
        c = node.config
        evals = [s for s in from_stage if isinstance(s, EvalNode)]
        if not evals:
            err("승격 규칙은 평가 바로 뒤에 이어야 합니다.", node_id=nid)
        elif any(s.config.scorer != "scicheck-f1" and s.config.preset != "scicheck-dev" for s in evals):
            err("승격 규칙은 지표 묶음(metrics)이 있는 scicheck-f1 채점 결과만 판정할 수 있습니다 (평가 세트를 scicheck-dev로 정하세요).", node_id=nid)
        if (c.min_delta is not None and c.min_delta < 0) or (c.fp_slack is not None and c.fp_slack < 0):
            err("최소 개선과 오탐 허용 폭은 0 이상이어야 합니다.", node_id=nid)
        if c.preset == "custom":
            if c.metric is None or c.min_delta is None or c.fp_metric is None or c.fp_slack is None:
                err("직접 설정을 쓰려면 지표, 최소 개선, 오탐 지표, 오탐 허용 폭을 모두 정해야 합니다.", node_id=nid)
            if (c.big_gain is None) != (c.big_fp_slack is None):
                err("큰 개선 기준과 그때의 오탐 허용 폭은 함께 정하거나 함께 비워야 합니다.", node_id=nid)


def _ancestors(edges: list[Edge], start: str) -> set[str]:
    reverse: dict[str, list[str]] = {}
    for e in edges:
        if e.type != "loop":
            reverse.setdefault(e.target, []).append(e.source)
    return _reachable(reverse, start)


def _check_router(node: RouterNode, nodes: dict[str, Node], ins: list[Edge], outs: list[Edge], warn, err) -> None:
    cfg = node.config
    nid = node.id
    out_ids = {e.id for e in outs}
    if not outs:
        warn("라우터에서 나가는 연결이 없습니다.", node_id=nid)
    if not cfg.rules and not cfg.default_edge:
        warn("라우터에 규칙도 기본 연결도 없어 어느 쪽으로도 보내지 않습니다.", node_id=nid)
    json_inputs = [nodes[e.source] for e in ins if _is_json_session(nodes.get(e.source))]
    if cfg.rules and not json_inputs:
        warn("라우터는 규칙의 조건을 JSON 출력에서 읽는데, JSON 출력 노드에서 들어오는 연결이 없습니다. 규칙은 항상 거짓이 됩니다.", node_id=nid)
    for i, rule in enumerate(cfg.rules, start=1):
        if not rule.condition.strip():
            err(f"라우터 규칙 {i} 에 조건이 없습니다.", node_id=nid)
        else:
            try:
                expr = parse_condition(rule.condition)
            except ConditionSyntaxError as exc:
                err(f"라우터 규칙 {i} 조건식 오류 — {exc}", node_id=nid)
            else:
                for src in json_inputs:
                    for path in condition_fields(expr):
                        if _schema_lacks(src, path):
                            err(f"라우터 규칙 {i} 의 필드 '{path}' 가 '{_name(src)}' 의 출력 스키마에 없습니다.", node_id=nid)
        if rule.edge not in out_ids:
            err(f"라우터 규칙 {i}이 이 라우터에서 나가지 않는 선을 가리킵니다.", node_id=nid)
    if cfg.default_edge and cfg.default_edge not in out_ids:
        err("라우터의 기본 선이 이 라우터에서 나가는 선이 아닙니다.", node_id=nid)


def _check_export(node: ExportNode, nodes: dict[str, Node], forward: list[Edge], adjacency: dict[str, list[str]],
                  ins: list[Edge], warn, err) -> None:
    cfg = node.config
    nid = node.id
    if not re.fullmatch(r"[\w\-]+", cfg.name.strip(), flags=re.UNICODE):
        err("내보내기 이름은 글자·숫자·_·- 만 쓸 수 있습니다 (파일 이름이 됩니다).", node_id=nid)
    if not cfg.source_node.strip():
        warn("내보낼 정거장이 정해지지 않았습니다.", node_id=nid)
    else:
        src = nodes.get(cfg.source_node)
        if not isinstance(src, SessionNode):
            err("내보낼 정거장이 없거나 모델을 부르는 정거장이 아닙니다.", node_id=nid)
        elif nid not in _reachable(adjacency, src.id):
            err(f"내보내기는 '{_name(src)}' 뒤에 이어야 합니다.", node_id=nid)
    score_node = nodes.get(cfg.score_node) if cfg.score_node.strip() else None
    if cfg.score_node.strip():
        if score_node is None:
            err("점수 정거장이 그래프에 없습니다.", node_id=nid)
        elif not _is_json_session(score_node):
            err(f"점수 정거장 '{_name(score_node)}'의 출력 형식은 JSON이어야 합니다.", node_id=nid)
        elif nid not in _reachable(adjacency, score_node.id):
            err(f"내보내기는 점수 정거장 '{_name(score_node)}' 뒤에 이어야 합니다.", node_id=nid)
    if cfg.condition.strip():
        try:
            expr = parse_condition(cfg.condition)
        except ConditionSyntaxError as exc:
            err(f"내보내기 조건식 오류 — {exc}", node_id=nid)
        else:
            judge = score_node if score_node is not None else nodes.get(cfg.source_node)
            if not _is_json_session(judge):
                err("내보내기에 조건을 걸려면 점수 정거장(JSON 출력)을 정하세요.", node_id=nid)
            elif judge is not None:
                for path in condition_fields(expr):
                    if _schema_lacks(judge, path):
                        err(f"내보내기 조건식의 필드 '{path}' 가 '{_name(judge)}' 의 출력 스키마에 없습니다.", node_id=nid)
    if cfg.format == "pair" and not cfg.score_node.strip():
        warn("pair 형식의 점수는 점수 정거장이 있어야 채워집니다. 지금은 빈 값으로 기록됩니다.", node_id=nid)
    if not ins:
        warn("내보내기에 들어오는 선이 없어 실행되지 않습니다. 마지막 노드 뒤에 연결하세요.", node_id=nid)


def _check_session(node: SessionNode, ins: list[Edge], nodes: dict[str, Node], warn, err) -> None:
    cfg = node.config
    nid = node.id
    if cfg.runner != "mock" and not cfg.model.strip():
        warn("모델이 지정되지 않았습니다.", node_id=nid)
    elif cfg.runner == "api" and "/" not in cfg.model:
        warn("api 실행기의 모델은 '제공자/모델' 형식이어야 합니다 (예: anthropic/claude-sonnet-4-5, openai/gpt-4o, gemini/gemini-2.5-flash).", node_id=nid)
    if not ins and not cfg.input_template.strip():
        warn("입력이 없습니다. 들어오는 선을 잇거나 보낼 내용을 직접 적으세요.", node_id=nid)
    sources = {e.source: nodes[e.source].label or e.source for e in ins if e.source in nodes}
    available, clashes = input_aliases([(e.config.as_ or e.source, sources.get(e.source, e.source)) for e in ins])
    for label, names in clashes.items():
        listed = ", ".join(f"'{n}'" for n in sorted(names))
        warn(f"들어오는 선 {listed}이 화면에서 같은 이름 '{label}'입니다. 선의 입력 이름을 서로 다르게 정하세요.", node_id=nid)
    if cfg.input_template.strip():
        for ref in dict.fromkeys(_TEMPLATE_REF.findall(cfg.input_template)):
            if ref not in available:
                warn(f"보낼 내용에 '{ref}' 값이 있지만 그 이름으로 들어오는 선이 없습니다.", node_id=nid)
    if cfg.output_format == "json" and cfg.output_schema:
        for problem in check_schema(cfg.output_schema):
            err(f"출력 필드 오류 — {problem}", node_id=nid)
    if cfg.output_format != "json" and cfg.output_schema:
        warn("출력 형식이 JSON이 아니라서 출력 필드는 쓰지 않습니다.", node_id=nid)


def _is_json_session(node: Node | None) -> bool:
    """Has a JSON object output that `field` handoff and conditions can read: a JSON session, or a JSONL dataset."""
    if isinstance(node, DatasetNode):
        return node.config.source == "jsonl"
    return isinstance(node, SessionNode) and node.config.output_format == "json"


def _schema_lacks(node: Node, path: str) -> bool:
    """True only when the node has a usable schema with explicit properties and the path is not in it."""
    if not isinstance(node, SessionNode):
        return False
    schema: Any = node.config.output_schema
    if not isinstance(schema, dict) or not isinstance(schema.get("properties"), dict):
        return False
    for part in path.split("."):
        props = schema.get("properties") if isinstance(schema, dict) else None
        if not isinstance(props, dict):
            return False  # cannot tell below a non-object (e.g. free-form): do not guess
        if part not in props:
            return True
        schema = props[part]
    return False


def check_schema(schema: Any, where: str = "(최상위)") -> list[str]:
    """Check the JSON Schema subset: object/array/string/number/integer/boolean/enum, nested."""
    if not isinstance(schema, dict):
        return [f"{where}: 스키마는 객체여야 합니다."]
    out: list[str] = []
    if "enum" in schema:
        values = schema["enum"]
        if not isinstance(values, list) or not values:
            out.append(f"{where}: enum 은 값이 하나 이상 있는 목록이어야 합니다.")
        return out
    kind = schema.get("type")
    if kind in _SCALAR_TYPES:
        return out
    if kind == "object":
        props = schema.get("properties", {})
        if not isinstance(props, dict):
            return [f"{where}: properties 는 객체여야 합니다."]
        for key, sub in props.items():
            out.extend(check_schema(sub, f"{where}.{key}" if where != "(최상위)" else key))
        required = schema.get("required", [])
        if not isinstance(required, list) or any(r not in props for r in required):
            out.append(f"{where}: required 에 properties 에 없는 이름이 있습니다.")
        return out
    if kind == "array":
        if "items" not in schema:
            return [f"{where}: array 에는 items 가 필요합니다."]
        return check_schema(schema["items"], f"{where}[]")
    return [f"{where}: 지원하지 않는 타입 {kind!r} 입니다 (object, array, string, number, integer, boolean, enum 만 가능)."]


# ---------------------------------------------------------------------------- graph helpers


def _adjacency(edges: list[Edge]) -> dict[str, list[str]]:
    adj: dict[str, list[str]] = {}
    for e in edges:
        adj.setdefault(e.source, []).append(e.target)
    return adj


def _reachable(adj: dict[str, list[str]], start: str) -> set[str]:
    seen: set[str] = set()
    stack = [start]
    while stack:
        cur = stack.pop()
        for nxt in adj.get(cur, []):
            if nxt not in seen:
                seen.add(nxt)
                stack.append(nxt)
    return seen


def _cyclic_components(node_ids: list[str], edges: list[Edge]) -> list[set[str]]:
    """Strongly connected components that contain a cycle (size > 1 or a self edge). Tarjan, iterative."""
    adj = _adjacency(edges)
    self_loops = {e.source for e in edges if e.source == e.target}
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    on_stack: set[str] = set()
    stack: list[str] = []
    result: list[set[str]] = []
    counter = 0

    for root in node_ids:
        if root in index:
            continue
        work: list[tuple[str, int]] = [(root, 0)]
        while work:
            v, i = work.pop()
            if i == 0:
                index[v] = low[v] = counter
                counter += 1
                stack.append(v)
                on_stack.add(v)
            children = adj.get(v, [])
            recursed = False
            while i < len(children):
                w = children[i]
                i += 1
                if w not in index:
                    work.append((v, i))
                    work.append((w, 0))
                    recursed = True
                    break
                if w in on_stack:
                    low[v] = min(low[v], index[w])
            if recursed:
                continue
            if low[v] == index[v]:
                comp: set[str] = set()
                while True:
                    w = stack.pop()
                    on_stack.discard(w)
                    comp.add(w)
                    if w == v:
                        break
                if len(comp) > 1 or comp & self_loops:
                    result.append(comp)
            if work:
                parent = work[-1][0]
                low[parent] = min(low[parent], low[v])
    return result
