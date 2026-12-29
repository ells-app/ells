"""`{name}` in a role text is replaced by the value of the incoming connection with exactly that name."""

from agentloom.graph.names import input_aliases
from agentloom.graph.schema import GraphBody
from agentloom.graph.validate import validate_graph
from agentloom.runtime.render import render_inputs, render_role

from conftest import edge, graph, session
from test_runs import start, wait


def test_only_incoming_names_are_replaced():
    role = 'Read {paper}. {answer} {Paper} {{paper}} {{inputs.paper}} {"ok": true}'
    out = render_role(role, {"paper": "P"}, {"paper": "paper", "answer": "answer"})
    assert out == 'Read P.  {Paper} {{paper}} {{inputs.paper}} {"ok": true}'
    assert render_role("{paper}", {}, {}) == "{paper}"


def test_a_run_sends_and_records_the_filled_role(client):
    body = graph(
        [session("a", input_template="the text"), session("b", role="Grade {answer}; keep {other}.", input_template="go"),
         session("c", role="plain {braces}")],
        [edge("e1", "a", "b", **{"as": "answer"}), edge("e2", "b", "c")],
    )
    run = wait(client, start(client, body))
    assert run["status"] == "completed"
    rows = {r["node_id"]: r for r in run["node_runs"]}
    assert rows["b"]["rendered_system"] == "Grade [mock] the text; keep {other}."
    assert rows["c"]["rendered_system"] is None  # nothing to replace: the role is sent as written


def test_the_screen_name_works_like_the_input_name():
    aliases, clashes = input_aliases([("answer", "학생"), ("verdict", "검증")])
    assert clashes == {}
    inputs = {"answer": "A", "verdict": "V"}
    assert render_role("{답}={answer} {검증 결과} {학생}", inputs, aliases) == "A=A V {학생}"
    assert render_inputs("{{inputs.답}} {{inputs.answer}} {{ inputs.검증 결과 }} {{inputs.gone}}.", inputs, aliases) == "A A V ."


def test_a_shared_screen_name_stands_for_neither_and_warns():
    aliases, clashes = input_aliases([("answer", "학생"), ("답", "채점")])
    assert aliases == {"answer": "answer", "답": "답"}
    assert clashes == {"답": {"answer", "답"}}
    body = graph(
        [session("a"), session("b"), session("c", role="{답}")],
        [edge("e1", "a", "c", **{"as": "answer"}), edge("e2", "b", "c", **{"as": "답"})],
    )
    issues = validate_graph(GraphBody.model_validate(body))
    assert [i.node_id for i in issues if "같은 이름 '답'" in i.message] == ["c"]


def test_a_run_fills_both_spellings(client):
    body = graph(
        [session("a", input_template="the text"), session("b", role="R {답} {answer}", input_template="T {{inputs.답}}")],
        [edge("e1", "a", "b", **{"as": "answer"})],
    )
    rows = {r["node_id"]: r for r in wait(client, start(client, body))["node_runs"]}
    assert rows["b"]["rendered_system"] == "R [mock] the text [mock] the text"
    assert rows["b"]["rendered_prompt"] == "T [mock] the text"
