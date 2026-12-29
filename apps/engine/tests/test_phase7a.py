"""Phase 7a: parallel edges, router nodes, the api runner (LiteLLM, with a fake completion function)."""

import json
import time
from datetime import datetime
from types import SimpleNamespace

import pytest
from test_runs import events_of, run, runs_of, start, wait

from agentloom.graph.schema import GraphBody
from agentloom.graph.validate import validate_graph
from agentloom.paths import load_env_file
from agentloom.runners.api import ApiRunner
from agentloom.runners.base import RunnerError, RunnerInput
from conftest import edge, graph, session

SCORE = {"type": "object", "properties": {"score": {"type": "number"}}, "required": ["score"]}


def issues(body: dict, level: str = "error") -> list[str]:
    return [i.message for i in validate_graph(GraphBody.model_validate(body)) if i.level == level]


def span(detail: dict, node_id: str) -> tuple[datetime, datetime]:
    row = runs_of(detail, node_id)[-1]
    return datetime.fromisoformat(row["started_at"]), datetime.fromisoformat(row["finished_at"])


# ------------------------------------------------------------------------------------ parallel


def fan_out(delay_ms: int = 600):
    nodes = [session("start"), session("left", params={"mock_delay_ms": delay_ms}), session("right", params={"mock_delay_ms": delay_ms}),
             session("join", input_template="{{ inputs.left }} + {{ inputs.right }}")]
    edges = [edge("e1", "start", "left", "parallel"), edge("e2", "start", "right", "parallel"),
             edge("e3", "left", "join"), edge("e4", "right", "join")]
    return graph(nodes, edges)


def test_parallel_siblings_run_at_the_same_time_and_the_join_waits_for_both(client):
    began = time.time()
    detail = run(client, fan_out(600))
    took = time.time() - began
    assert detail["status"] == "completed"
    (l_start, l_end), (r_start, r_end) = span(detail, "left"), span(detail, "right")
    assert l_start < r_end and r_start < l_end  # their running times overlap
    assert took < 1.15  # 2 x 600 ms one after the other would be 1.2 s
    j_start, _ = span(detail, "join")
    assert j_start >= max(l_end, r_end)  # the join started after both had finished
    assert "[mock]" in runs_of(detail, "join")[-1]["output_text"]


def test_the_same_graph_with_plain_handoff_edges_is_sequential(client):
    body = fan_out(300)
    for e in body["edges"]:
        if e["type"] == "parallel":
            e["type"] = "handoff"
    detail = run(client, body)
    (l_start, l_end), (r_start, r_end) = span(detail, "left"), span(detail, "right")
    assert l_end <= r_start or r_end <= l_start  # one after the other


def test_a_failing_parallel_sibling_fails_the_run_but_the_other_one_is_recorded(client):
    body = fan_out(50)
    body["nodes"][2]["config"]["params"] = {"mock_error": "other"}
    detail = run(client, body)
    assert detail["status"] == "failed"
    assert runs_of(detail, "left")[-1]["status"] == "completed"
    assert runs_of(detail, "right")[-1]["status"] == "failed"
    assert not runs_of(detail, "join")


def test_cancel_marks_every_parallel_sibling_cancelled(client):
    run_id = start(client, fan_out(30000))
    time.sleep(0.4)
    assert client.post(f"/runs/{run_id}/cancel").status_code in (200, 202)
    detail = wait(client, run_id)
    assert detail["status"] == "cancelled"
    assert {runs_of(detail, n)[-1]["status"] for n in ("left", "right")} == {"cancelled"}


def test_a_single_parallel_edge_is_only_a_warning():
    body = graph([session("a"), session("b")], [edge("e1", "a", "b", "parallel")])
    assert not issues(body)
    assert any("동시에 넘기는 선" in m for m in issues(body, "warning"))


# ------------------------------------------------------------------------------------ router


def routed(score: float, *, default: str = "", rules=None):
    rules = rules if rules is not None else [{"condition": "score >= 90", "edge": "to_great"}, {"condition": "score >= 60", "edge": "to_ok"}]
    judge = session("judge", output_format="json", output_schema=SCORE, params={"mock_responses": [{"score": score}]})
    router = {"id": "route", "type": "router", "label": "route", "config": {"rules": rules, "default_edge": default}}
    nodes = [judge, router, session("great"), session("ok"), session("bad")]
    edges = [edge("in", "judge", "route"), edge("to_great", "route", "great"), edge("to_ok", "route", "ok"), edge("to_bad", "route", "bad")]
    return graph(nodes, edges)


@pytest.mark.parametrize("score, ran", [(95, "great"), (75, "ok"), (30, "bad")])
def test_the_router_sends_the_input_along_the_first_matching_rule_only(client, score, ran):
    detail = run(client, routed(score, default="to_bad"))
    assert detail["status"] == "completed"
    executed = {n for n in ("great", "ok", "bad") if runs_of(detail, n) and runs_of(detail, n)[-1]["status"] == "completed"}
    assert executed == {ran}
    route = runs_of(detail, "route")[-1]
    assert route["status"] == "completed" and route["output_json"]["target"] == ran
    assert "score" in route["input_text"]  # the input went on unchanged


def test_a_score_of_95_matches_the_first_rule_even_though_the_second_holds_too(client):
    detail = run(client, routed(95))
    assert runs_of(detail, "route")[-1]["output_json"]["rule"] == 0


def test_without_a_matching_rule_and_without_a_default_nothing_is_sent_and_targets_are_skipped(client):
    detail = run(client, routed(30))
    assert detail["status"] == "completed"
    assert runs_of(detail, "route")[-1]["output_json"]["edge"] is None
    assert not [n for n in ("great", "ok", "bad") if runs_of(detail, n) and runs_of(detail, n)[-1]["status"] == "completed"]
    skipped = [e for e in events_of(client, detail["id"]) if e["type"] == "node_skipped"]
    assert {e["node_id"] for e in skipped} == {"great", "ok", "bad"}


def test_router_validation_catches_foreign_edges_and_bad_conditions():
    bad_edge = routed(1, rules=[{"condition": "score >= 1", "edge": "nope"}])
    assert any("나가지 않는" in m for m in issues(bad_edge))
    bad_cond = routed(1, rules=[{"condition": "score >=", "edge": "to_ok"}])
    assert any("조건식 오류" in m for m in issues(bad_cond))
    bad_field = routed(1, rules=[{"condition": "grade >= 1", "edge": "to_ok"}])
    assert any("출력 스키마에 없습니다" in m for m in issues(bad_field))
    bad_default = routed(1, default="in")
    assert any("기본 선" in m for m in issues(bad_default))
    assert not issues(routed(1, default="to_bad"))


def test_a_router_in_a_dataset_run_decides_again_for_every_item(client, tmp_path):
    from test_phase4 import dataset

    body = routed(95)
    items = tmp_path / "items"
    items.mkdir()
    (items / "a.md").write_text("one", encoding="utf-8")
    (items / "b.md").write_text("two", encoding="utf-8")
    ds = dataset(str(items))
    body["nodes"].insert(0, ds)
    body["edges"].append(edge("d", ds["id"], "judge"))
    detail = run(client, body)
    assert detail["status"] == "completed"
    great = [r for r in detail["node_runs"] if r["node_id"] == "great" and r["status"] == "completed"]
    bad = [r for r in detail["node_runs"] if r["node_id"] == "bad" and r["status"] == "completed"]
    assert len(great) == 2 and not bad  # every item starts a fresh pass: both score 95 and both are routed to "great"


# ------------------------------------------------------------------------------------ api runner


class FakeResponse(SimpleNamespace):
    def model_dump(self):
        return {"fake": True, "text": self.choices[0].message.content}


def reply(text: str, tokens=(11, 7), cost=0.0021):
    return FakeResponse(choices=[SimpleNamespace(message=SimpleNamespace(content=text))],
                        usage=SimpleNamespace(prompt_tokens=tokens[0], completion_tokens=tokens[1]), _hidden_params={"response_cost": cost})


def call(model="openai/gpt-4o", **kw) -> RunnerInput:
    from pathlib import Path

    return RunnerInput(model=model, system="be brief", prompt="hi", workdir=Path("."), **kw)


async def test_the_api_runner_calls_litellm_with_the_provider_key_and_reports_usage_and_cost():
    seen = {}

    async def fake(**kwargs):
        seen.update(kwargs)
        return reply("hello")

    runner = ApiRunner(completion=fake, env={"OPENAI_API_KEY": "sk-test"})
    out = await runner.run(call(params={"temperature": 0}))
    assert out.text == "hello" and out.usage.input_tokens == 11 and out.usage.output_tokens == 7 and out.usage.cost_usd == 0.0021
    assert seen["model"] == "openai/gpt-4o" and seen["api_key"] == "sk-test" and seen["temperature"] == 0
    assert seen["messages"] == [{"role": "system", "content": "be brief"}, {"role": "user", "content": "hi"}]
    assert "sk-test" not in json.dumps(out.raw)  # the key is not part of the record
    assert runner.deterministic({"temperature": 0}) and not runner.deterministic({})


async def test_api_json_output_is_parsed_and_checked_against_the_schema():
    async def fake(**kwargs):
        assert kwargs["response_format"] == {"type": "json_object"}
        return reply('Sure: {"score": 88}')

    runner = ApiRunner(completion=fake, env={"ANTHROPIC_API_KEY": "k"})
    out = await runner.run(call("anthropic/claude-sonnet-4-5", output_format="json", output_schema=SCORE))
    assert out.json_ == {"score": 88}

    async def wrong(**kwargs):
        return reply('{"score": "high"}')

    with pytest.raises(RunnerError) as exc:
        await ApiRunner(completion=wrong, env={"ANTHROPIC_API_KEY": "k"}).run(call("anthropic/x", output_format="json", output_schema=SCORE))
    assert exc.value.kind == "bad_output"


async def test_api_json_mode_is_dropped_for_a_model_that_does_not_support_it():
    modes = []

    async def fake(**kwargs):
        modes.append("response_format" in kwargs)
        if "response_format" in kwargs:
            raise ValueError("this model does not support response_format")
        return reply('{"score": 1}')

    out = await ApiRunner(completion=fake, env={"GEMINI_API_KEY": "k"}).run(call("gemini/gemini-2.5-flash", output_format="json"))
    assert out.json_ == {"score": 1} and modes == [True, False]


async def test_api_errors_are_classified():
    class RateLimitError(Exception): ...

    class AuthenticationError(Exception): ...

    async def limited(**kwargs):
        raise RateLimitError("429 too many requests")

    async def denied(**kwargs):
        raise AuthenticationError("bad key")

    env = {"OPENAI_API_KEY": "k"}
    with pytest.raises(RunnerError) as a:
        await ApiRunner(completion=limited, env=env).run(call())
    assert a.value.kind == "rate_limited"
    with pytest.raises(RunnerError) as b:
        await ApiRunner(completion=denied, env=env).run(call())
    assert b.value.kind == "unavailable"
    with pytest.raises(RunnerError) as c:  # no key for this provider
        await ApiRunner(completion=limited, env=env).run(call("anthropic/claude-sonnet-4-5"))
    assert c.value.kind == "unavailable" and "ANTHROPIC_API_KEY" in c.value.message
    with pytest.raises(RunnerError) as d:  # not provider/model
        await ApiRunner(completion=limited, env=env).run(call("gpt-4o"))
    assert d.value.kind == "other"


async def test_api_health_lists_the_providers_that_have_a_key():
    none = await ApiRunner(env={}).health()
    assert not none.available and none.providers == {"anthropic": False, "openai": False, "gemini": False}
    some = await ApiRunner(env={"OPENAI_API_KEY": "k", "GOOGLE_API_KEY": "g"}).health()
    assert some.available and some.providers == {"anthropic": False, "openai": True, "gemini": True}


def test_runners_endpoint_reports_the_api_runner_and_its_providers(client, monkeypatch):
    for k in ("ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-x")
    api = next(r for r in client.get("/runners").json() if r["name"] == "api")
    assert api["available"] and api["providers"] == {"anthropic": False, "openai": True, "gemini": False}
    assert "sk-x" not in json.dumps(api)


def test_dot_env_fills_the_environment_without_overriding_what_is_set(tmp_path, monkeypatch):
    env = tmp_path / ".env"
    env.write_text('# comment\nOPENAI_API_KEY="from-file"\nexport GEMINI_API_KEY=g-file\nEMPTY=\nANTHROPIC_API_KEY=kept\n', encoding="utf-8")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "already")
    load_env_file(env)
    import os

    assert os.environ["OPENAI_API_KEY"] == "from-file" and os.environ["GEMINI_API_KEY"] == "g-file"
    assert os.environ["ANTHROPIC_API_KEY"] == "already" and "EMPTY" not in os.environ
    monkeypatch.delenv("OPENAI_API_KEY")
    monkeypatch.delenv("GEMINI_API_KEY")


def test_an_api_node_without_provider_in_its_model_name_is_warned_about():
    body = graph([session("a", runner="api", model="gpt-4o")], [])
    assert any("제공자/모델" in m for m in issues(body, "warning"))
    assert not [m for m in issues(graph([session("a", runner="api", model="openai/gpt-4o")], []), "warning") if "제공자/모델" in m]
