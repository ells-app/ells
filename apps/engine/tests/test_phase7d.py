"""Phase 7d: natural-language editing — a sentence becomes a patch that is checked, previewed and only then applied."""

import json

from test_phase3 import engine

from agentloom.editing.patch import GraphPatch, apply_patch, build_prompt, parse_patch
from agentloom.graph.schema import GraphBody
from agentloom.runners.base import RunnerRegistry
from agentloom.runners.mock import MockRunner
from conftest import edge, graph, session


def base() -> GraphBody:
    draft, grade = session("draft"), session("grade", output_format="json", output_schema={"type": "object", "properties": {"score": {"type": "number"}}})
    draft["position"], grade["position"] = {"x": 0, "y": 0}, {"x": 240, "y": 0}
    return GraphBody.model_validate(graph([draft, grade], [edge("e1", "draft", "grade", **{"as": "text"})]))

def patch(**kw) -> GraphPatch:
    p, why = parse_patch(kw)
    assert p is not None, why
    return p


HUMAN = {"id": "ok", "type": "human", "label": "승인", "config": {"message": "채점 결과를 확인하세요"}}


def test_a_node_is_inserted_between_two_nodes():
    out = apply_patch(base(), patch(summary="채점 뒤에 사람 승인", add_nodes=[HUMAN], add_edges=[edge("e2", "grade", "ok")]))
    assert out.ok and out.errors == []
    assert [n.id for n in out.graph.nodes] == ["draft", "grade", "ok"]
    assert out.diff.added_nodes == ["ok"] and out.diff.added_edges == ["e2"] and out.diff.removed_nodes == []
    added = out.graph.nodes[-1]
    assert added.position.x == 480 and added.position.y == 0  # new nodes go in a column to the right of the others


def test_removing_a_node_removes_its_edges_and_the_patch_never_touches_the_original():
    g = base()
    out = apply_patch(g, patch(remove_nodes=["grade"]))
    assert out.ok and [n.id for n in out.graph.nodes] == ["draft"] and out.graph.edges == []
    assert out.diff.removed_nodes == ["grade"] and out.diff.removed_edges == ["e1"]
    assert len(g.nodes) == 2 and len(g.edges) == 1


def test_update_config_merges_into_the_node_and_checks_the_result():
    out = apply_patch(base(), patch(update_config=[{"node_id": "draft", "config": {"model": "haiku", "params": {"temperature": 0}}, "label": "초안"}]))
    assert out.ok
    node = next(n for n in out.graph.nodes if n.id == "draft")
    assert (node.config.model, node.config.runner, node.label, node.config.params) == ("haiku", "mock", "초안", {"temperature": 0})
    assert out.diff.updated_nodes == ["draft"]

    bad = apply_patch(base(), patch(update_config=[{"node_id": "draft", "config": {"output_format": "xml"}}]))
    assert not bad.ok and "설정을 바꿀 수 없습니다" in bad.errors[0] and "output_format" in bad.errors[0]
    typo = apply_patch(base(), patch(update_config=[{"node_id": "draft", "config": {"modell": "x"}}]))
    assert not typo.ok and "modell" in typo.errors[0]


def test_every_reason_a_patch_is_refused_is_listed_in_plain_words():
    out = apply_patch(base(), patch(
        remove_nodes=["nope"], add_nodes=[{"id": "grade", "type": "session"}, {"id": "x", "type": "teleporter"}, {"type": "session"}],
        add_edges=[edge("e1", "draft", "grade"), edge("e9", "draft", "ghost")], update_config=[{"node_id": "missing", "config": {}}]))
    assert not out.ok and out.graph is None
    text = "\n".join(out.errors)
    for needle in ("지우려는 정거장", "정거장과 겹칩니다", "정거장을 만들 수 없습니다", "내용이 빠져", "선이 이미 있습니다", "선의 끝에 있는 정거장", "바꾸려는 정거장"):
        assert needle in text, needle


def test_a_patch_that_breaks_the_graph_is_refused_but_old_problems_are_not_blamed_on_it():
    cyc = apply_patch(base(), patch(add_edges=[edge("back", "grade", "draft")]))  # a cycle without a loop edge
    assert not cyc.ok and cyc.errors[0].startswith("적용하면 그래프에 오류가 생깁니다")

    broken = GraphBody.model_validate(graph([session("a"), session("b")], [edge("e1", "a", "b"), edge("e2", "b", "a")]))  # already a cycle
    fine = apply_patch(broken, patch(update_config=[{"node_id": "a", "config": {"role": "r"}}]))
    assert fine.ok  # the cycle was there before; this patch did not cause it


def test_unknown_patch_keys_and_empty_patches_are_explained():
    p, why = parse_patch({"add_node": []})
    assert p is None and "add_node" in why and "알 수 없는 항목" in why
    assert parse_patch([1])[0] is None
    empty = apply_patch(base(), patch(summary="이 스키마로는 할 수 없음"))
    assert not empty.ok and "바꿀 내용이 없습니다: 이 스키마로는 할 수 없음" in empty.errors[0]


def test_the_prompt_carries_the_request_the_graph_and_the_schema_summary():
    text = build_prompt("채점을 haiku 로", base())
    assert "채점을 haiku 로" in text and '"id": "draft"' in text and "add_nodes" in text and "router" in text and "parallel" in text


# ------------------------------------------------------------------------------------ over HTTP


class Editor(MockRunner):
    def __init__(self, reply) -> None:
        self.reply, self.seen = reply, []

    async def run(self, inp):
        self.seen.append(inp)
        inp.params["mock_responses"] = [self.reply]
        return await super().run(inp)


def registry(reply):
    reg = RunnerRegistry()
    reg.register(Editor(reply))
    return reg


def body(g: GraphBody, instruction="채점 뒤에 사람 승인 노드를 넣어 줘") -> dict:
    return {"instruction": instruction, "graph": json.loads(g.model_dump_json(by_alias=True, exclude_none=True)), "runner": "mock"}


def test_a_proposal_is_checked_recorded_and_not_saved(tmp_path):
    reply = {"summary": "채점 뒤에 사람 승인 노드를 넣습니다.", "add_nodes": [HUMAN], "add_edges": [edge("e2", "grade", "ok")]}
    reg = registry(reply)
    with engine(tmp_path, registry=reg) as c:
        saved = c.post("/graphs", json=graph([session("draft"), session("grade")], [edge("e1", "draft", "grade")])).json()
        res = c.post("/edit/propose", json=body(base()))
        assert res.status_code == 200
        d = res.json()
        assert c.get(f"/graphs/{saved['id']}").json()["version"] == 1  # nothing was saved

    assert d["ok"] and d["summary"].startswith("채점 뒤에") and d["diff"]["added_nodes"] == ["ok"]
    assert [n["id"] for n in d["graph"]["nodes"]] == ["draft", "grade", "ok"]
    seen = reg.get("mock").seen[0]
    assert "채점 뒤에 사람 승인 노드를 넣어 줘" in seen.prompt and '"id": "grade"' in seen.prompt and seen.output_format == "json"
    log = json.loads((tmp_path / "edits" / f"{d['edit_id']}.json").read_text(encoding="utf-8"))  # every model call is on record
    assert log["instruction"].startswith("채점 뒤에") and log["prompt"] == seen.prompt and log["ok"] is True and log["patch"]["add_nodes"][0]["id"] == "ok"


def test_a_proposal_that_cannot_be_applied_says_why_and_keeps_the_patch_for_inspection(tmp_path):
    reply = {"summary": "x", "add_edges": [edge("e2", "grade", "nowhere")]}
    with engine(tmp_path, registry=registry(reply)) as c:
        d = c.post("/edit/propose", json=body(base())).json()
    assert d["ok"] is False and "선의 끝에 있는 정거장" in d["errors"][0] and d.get("graph") is None and d["patch"]["add_edges"][0]["id"] == "e2"


def test_an_answer_that_is_not_a_patch_is_reported(tmp_path):
    with engine(tmp_path, registry=registry({"add_node": []})) as c:
        d = c.post("/edit/propose", json=body(base())).json()
    assert d["ok"] is False and "add_node" in d["errors"][0]


def test_a_runner_that_is_not_there_is_reported_not_crashed(tmp_path):
    with engine(tmp_path, registry=registry({})) as c:
        req = body(base())
        req["runner"] = "ollama"
        d = c.post("/edit/propose", json=req).json()
    assert d["ok"] is False and "모델을 부르지 못했습니다" in d["errors"][0]


def test_apply_rechecks_a_patch_without_calling_a_model(tmp_path):
    reg = registry({})
    with engine(tmp_path, registry=reg) as c:
        good = c.post("/edit/apply", json={"graph": body(base())["graph"], "patch": {"remove_nodes": ["grade"]}}).json()
        bad = c.post("/edit/apply", json={"graph": body(base())["graph"], "patch": {"remove_nodes": ["zzz"]}}).json()
        junk = c.post("/edit/apply", json={"graph": body(base())["graph"], "patch": {"bogus": 1}})
    assert good["ok"] and [n["id"] for n in good["graph"]["nodes"]] == ["draft"]
    assert not bad["ok"] and "지우려는" in bad["errors"][0]
    assert junk.status_code == 422
    assert reg.get("mock").seen == []
