"""Validation rules (docs/ARCHITECTURE.md section 2). One test per rule."""

from conftest import edge, graph, session

from agentloom.graph.schema import GraphBody
from agentloom.graph.validate import check_schema, validate_graph

JSON_GRADER = {
    "output_format": "json",
    "output_schema": {
        "type": "object",
        "properties": {"score": {"type": "number"}, "feedback": {"type": "string"}},
        "required": ["score", "feedback"],
    },
}


def run(g: dict):
    return validate_graph(GraphBody.model_validate(g))


def errors(issues):
    return [i for i in issues if i.level == "error"]


def warnings(issues):
    return [i for i in issues if i.level == "warning"]


def test_clean_graph_has_no_issues():
    assert run(graph([session("a"), session("b")], [edge("e1", "a", "b")])) == []


def test_duplicate_ids():
    g = graph([session("a"), session("a")], [edge("e", "a", "a", "loop", max_iterations=2),
                                              edge("e", "a", "a", "loop", max_iterations=2)])
    msgs = [i.message for i in errors(run(g))]
    assert any("두 번 들어" in m for m in msgs)
    assert any("같은 선이 두 번" in m for m in msgs)


def test_dangling_edge():
    issues = errors(run(graph([session("a")], [edge("e1", "a", "ghost")])))
    assert len(issues) == 1
    assert issues[0].edge_id == "e1" and "끊어진" in issues[0].message


def test_cycle_with_non_loop_edges_is_an_error():
    g = graph([session("a"), session("b"), session("c")],
              [edge("e1", "a", "b"), edge("e2", "b", "c"), edge("e3", "c", "a")])
    issues = errors(run(g))
    assert {i.node_id for i in issues if i.node_id} == {"a", "b", "c"}
    assert {i.edge_id for i in issues if i.edge_id} == {"e1", "e2", "e3"}
    assert all("순환" in i.message for i in issues)


def test_self_edge_without_loop_is_a_cycle():
    issues = errors(run(graph([session("a")], [edge("e1", "a", "a")])))
    assert any(i.edge_id == "e1" for i in issues)


def test_same_shape_with_loop_edge_is_fine():
    g = graph([session("a"), session("b")],
              [edge("e1", "a", "b"), edge("e2", "b", "a", "loop", max_iterations=3)])
    assert errors(run(g)) == []


def test_loop_without_max_iterations_is_an_error():
    g = graph([session("a"), session("b")], [edge("e1", "a", "b"), edge("e2", "b", "a", "loop", condition=None)])
    issues = errors(run(g))
    assert len(issues) == 1 and issues[0].edge_id == "e2" and "최대 횟수" in issues[0].message


def test_loop_with_non_positive_max_iterations_is_an_error():
    g = graph([session("a"), session("b")], [edge("e1", "a", "b"), edge("e2", "b", "a", "loop", max_iterations=0)])
    assert any("1 이상" in i.message for i in errors(run(g)))


def test_loop_without_condition_and_loop_not_going_back_are_warnings():
    g = graph([session("a"), session("b")], [edge("e1", "a", "b"), edge("e2", "b", "a", "loop", max_iterations=2)])
    assert any("조건이 없어서" in i.message for i in warnings(run(g)))

    forward_only = graph([session("a"), session("b")], [edge("e2", "a", "b", "loop", max_iterations=2, condition="x < 1")])
    assert any("앞쪽으로 가지 않습니다" in i.message for i in warnings(run(forward_only)))


def test_condition_syntax_error_is_reported_on_the_edge():
    g = graph([session("a", **JSON_GRADER), session("b")], [edge("e1", "a", "b", condition="score <")])
    issues = errors(run(g))
    assert len(issues) == 1 and issues[0].edge_id == "e1" and "조건식 오류" in issues[0].message


def test_condition_on_non_json_node_is_an_error():
    g = graph([session("a"), session("b")], [edge("e1", "a", "b", condition="score < 85")])
    issues = errors(run(g))
    assert len(issues) == 1 and issues[0].edge_id == "e1" and "JSON 출력이 아닌" in issues[0].message


def test_condition_on_non_session_source_is_an_error():
    g = graph([{"id": "h", "type": "human", "label": "승인", "config": {}}, session("b")],
              [edge("e1", "h", "b", condition="approved == true")])
    assert any("JSON 출력이 아닌" in i.message for i in errors(run(g)))


def test_condition_field_must_exist_in_output_schema():
    g = graph([session("a", **JSON_GRADER), session("b")],
              [edge("ok", "a", "b", condition="score < 85 and feedback != 'x'"),
               edge("bad", "a", "b", condition="grade < 85", **{"as": "other"})])
    issues = errors(run(g))
    assert [i.edge_id for i in issues] == ["bad"] and "'grade'" in issues[0].message


def test_json_node_without_schema_accepts_any_field():
    g = graph([session("a", output_format="json"), session("b")], [edge("e1", "a", "b", condition="whatever > 1")])
    assert errors(run(g)) == []


def test_field_mode_needs_a_field_that_exists():
    g = graph([session("a", **JSON_GRADER), session("b"), session("c")],
              [edge("e1", "a", "b", mode="field"),
               edge("e2", "a", "c", mode="field", field="nope"),
               edge("e3", "a", "c", mode="field", field="feedback", **{"as": "fb"})])
    assert sorted(i.edge_id for i in errors(run(g))) == ["e1", "e2"]


def test_session_without_any_input_warns():
    issues = warnings(run(graph([{"id": "a", "type": "session", "label": "a", "config": {"runner": "mock"}}], [])))
    assert len(issues) == 1 and issues[0].node_id == "a" and "입력이 없습니다" in issues[0].message


def test_session_with_template_or_incoming_edge_does_not_warn_about_input():
    plain = {"id": "b", "type": "session", "label": "b", "config": {"runner": "mock"}}
    g = graph([session("a"), plain], [edge("e1", "a", "b")])
    assert warnings(run(g)) == []


def test_missing_model_warns_except_for_mock():
    claude = {"id": "c", "type": "session", "label": "c", "config": {"runner": "claude_code", "input_template": "x"}}
    issues = warnings(run(graph([claude, session("m")], [])))
    assert [i.node_id for i in issues] == ["c"] and "모델" in issues[0].message


def test_template_reference_without_matching_input_warns():
    a = session("a")
    b = session("b", input_template="{{inputs.answer}} {{inputs.missing}}")
    g = graph([a, b], [edge("e1", "a", "b", **{"as": "answer"})])
    msgs = [i.message for i in warnings(run(g))]
    assert len(msgs) == 1 and "missing" in msgs[0]


def test_duplicate_input_names_warn():
    g = graph([session("a"), session("b"), session("c")],
              [edge("e1", "a", "c", **{"as": "x"}), edge("e2", "b", "c", **{"as": "x"})])
    assert {i.edge_id for i in warnings(run(g))} == {"e1", "e2"}


def test_a_train_node_without_data_warns():
    g = graph([{"id": "r", "type": "train", "label": "r", "config": {}}], [])
    issues = run(g)
    assert [(i.level, i.node_id) for i in issues] == [("warning", "r")] and "학습 데이터" in issues[0].message


def test_dataset_checks():
    ds = {"id": "d", "type": "dataset", "label": "d", "config": {"source": "folder", "path": "", "limit": 0}}
    issues = run(graph([ds], []))
    assert any("항목 수 제한" in i.message for i in errors(issues))
    assert any("경로" in i.message for i in warnings(issues))


def test_output_schema_shape_is_checked():
    bad = session("a", output_format="json", output_schema={"type": "object", "properties": {"x": {"type": "date"}}})
    issues = errors(run(graph([bad], [])))
    assert len(issues) == 1 and "지원하지 않는 타입" in issues[0].message


def test_check_schema_accepts_nested_subset():
    nested = {
        "type": "object",
        "properties": {
            "title": {"type": "string"},
            "tags": {"type": "array", "items": {"type": "string"}},
            "verdict": {"enum": ["pass", "fail"]},
            "issues": {
                "type": "array",
                "items": {"type": "object", "properties": {"line": {"type": "integer"}, "ok": {"type": "boolean"}}},
            },
        },
        "required": ["title"],
    }
    assert check_schema(nested) == []
    assert check_schema({"type": "array"}) != []
    assert check_schema({"enum": []}) != []
    assert check_schema({"type": "object", "properties": {}, "required": ["x"]}) != []
