"""Runner implementations: Ollama (mock HTTP transport), Claude Code (fake CLI script), mock, process helper."""

import asyncio
import json
import os
import sys
from pathlib import Path

import httpx
import pytest

from agentloom.runners.base import RunnerError, RunnerInput, default_registry
from agentloom.runners.claude_code import ClaudeCodeRunner, resolve_claude_command
from agentloom.runners.mock import MockRunner
from agentloom.runners.ollama import OllamaRunner
from agentloom.runners.process import ProcessTimeout, run_process
from agentloom.training.command import run_external

FAKE = str(Path(__file__).parent / "fake_claude.py")
SCHEMA = {"type": "object", "properties": {"greeting": {"type": "string"}, "n": {"type": "number"}}, "required": ["greeting", "n"]}


def inp(tmp_path, **kw) -> RunnerInput:
    base = dict(model="m", system="", prompt="hello", workdir=tmp_path / "work")
    return RunnerInput(**{**base, **kw})


# ------------------------------------------------------------------------------------------- mock


async def test_mock_replies_by_iteration_and_repeats_the_last(tmp_path):
    r = MockRunner()
    p = {"mock_responses": ["a", {"x": 1}, "c"]}
    assert (await r.run(inp(tmp_path, params=p, iteration=0))).text == "a"
    assert (await r.run(inp(tmp_path, params=p, iteration=1))).text == '{"x": 1}'
    assert (await r.run(inp(tmp_path, params=p, iteration=7))).text == "c"


async def test_mock_json_without_script_builds_an_object_from_the_schema(tmp_path):
    out = await MockRunner().run(inp(tmp_path, output_format="json", output_schema=SCHEMA))
    assert out.json_ == {"greeting": "", "n": 0}


async def test_mock_error_kinds(tmp_path):
    for kind in ("unavailable", "rate_limited", "timeout", "bad_output", "other"):
        with pytest.raises(RunnerError) as info:
            await MockRunner().run(inp(tmp_path, params={"mock_error": kind}))
        assert info.value.kind == kind


async def test_mock_delay_is_real(tmp_path):
    loop = asyncio.get_running_loop()
    t0 = loop.time()
    await MockRunner().run(inp(tmp_path, params={"mock_delay_ms": 120}))
    assert loop.time() - t0 >= 0.1


# ------------------------------------------------------------------------------------------- ollama


def ollama(handler) -> OllamaRunner:
    return OllamaRunner("http://ollama.test", httpx.MockTransport(handler))


def chat_reply(content: str, **extra):
    return httpx.Response(200, json={"message": {"role": "assistant", "content": content}, "prompt_eval_count": 11,
                                     "eval_count": 5, **extra})


async def test_ollama_sends_chat_request_with_options_and_reads_usage(tmp_path):
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["path"] = request.url.path
        seen["body"] = json.loads(request.content)
        return chat_reply("hello back")

    out = await ollama(handler).run(inp(tmp_path, model="qwen3:8b", system="be nice", prompt="hi",
                                        params={"temperature": 0.2, "seed": 7, "mock_responses": ["ignored"]}))
    body = seen["body"]
    assert seen["path"] == "/api/chat"
    assert body["model"] == "qwen3:8b" and body["stream"] is False
    assert body["messages"] == [{"role": "system", "content": "be nice"}, {"role": "user", "content": "hi"}]
    assert body["options"] == {"temperature": 0.2, "seed": 7}  # unrelated params are not forwarded
    assert "format" not in body
    assert out.text == "hello back" and (out.usage.input_tokens, out.usage.output_tokens) == (11, 5)
    assert out.json_ is None and out.attempts == 1


async def test_ollama_json_mode_passes_the_schema_as_format(tmp_path):
    bodies = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return chat_reply(json.dumps({"greeting": "hey", "n": 1}))

    r = ollama(handler)
    out = await r.run(inp(tmp_path, output_format="json", output_schema=SCHEMA))
    assert bodies[0]["format"] == SCHEMA and out.json_ == {"greeting": "hey", "n": 1}
    await r.run(inp(tmp_path, output_format="json"))
    assert bodies[1]["format"] == "json"  # no schema: plain JSON mode


async def test_ollama_json_that_breaks_the_schema_is_bad_output(tmp_path):
    r = ollama(lambda req: chat_reply('{"greeting": 5}'))
    with pytest.raises(RunnerError) as info:
        await r.run(inp(tmp_path, output_format="json", output_schema=SCHEMA))
    assert info.value.kind == "bad_output"
    with pytest.raises(RunnerError) as info:
        await ollama(lambda req: chat_reply("no json here")).run(inp(tmp_path, output_format="json"))
    assert info.value.kind == "bad_output"


@pytest.mark.parametrize(
    "make, kind",
    [
        (lambda: httpx.ConnectError("refused"), "unavailable"),
        (lambda: httpx.ReadTimeout("slow"), "timeout"),
        (lambda: httpx.Response(404, text="model not found"), "unavailable"),
        (lambda: httpx.Response(500, text="oops"), "other"),
        (lambda: httpx.Response(200, text="<html>"), "other"),
    ],
)
async def test_ollama_errors_are_normalised(tmp_path, make, kind):
    def handler(request: httpx.Request) -> httpx.Response:
        value = make()
        if isinstance(value, Exception):
            raise value
        return value

    with pytest.raises(RunnerError) as info:
        await ollama(handler).run(inp(tmp_path))
    assert info.value.kind == kind


async def test_ollama_requires_a_model(tmp_path):
    with pytest.raises(RunnerError) as info:
        await ollama(lambda req: chat_reply("x")).run(inp(tmp_path, model=" "))
    assert info.value.kind == "other" and "모델" in info.value.message


async def test_ollama_health(tmp_path):
    def ok(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": "a"}, {"name": "b"}]})
        return httpx.Response(200, json={"version": "0.33.2"})

    h = await ollama(ok).health()
    assert h.available and h.version == "0.33.2" and "2" in h.message

    def down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused")

    assert not (await ollama(down).health()).available


# ------------------------------------------------------------------------------------------- claude code


@pytest.fixture
def fake(tmp_path, monkeypatch):
    calls = tmp_path / "calls"
    calls.mkdir()
    monkeypatch.setenv("FAKE_CLAUDE_DIR", str(calls))

    def make(mode: str) -> ClaudeCodeRunner:
        monkeypatch.setenv("FAKE_CLAUDE_MODE", mode)
        return ClaudeCodeRunner([sys.executable, FAKE])

    make.calls = lambda: [json.loads(p.read_text(encoding="utf-8")) for p in sorted(calls.glob("call*.json"))]  # type: ignore[attr-defined]
    return make


async def test_claude_text_call_builds_a_headless_command_and_reads_result(tmp_path, fake):
    out = await fake("ok").run(inp(tmp_path, model="sonnet", system="You are terse.", prompt="say hi 한글"))
    assert out.text == "hi there" and out.json_ is None and out.attempts == 1
    # input = 3 + cache creation 100 + cache read 20 (everything the model read); cost comes from the CLI
    assert (out.usage.input_tokens, out.usage.output_tokens, out.usage.cost_usd) == (123, 7, 0.01)

    (call,) = fake.calls()
    a = call["args"]
    assert call["prompt"] == "say hi 한글"  # prompt goes through stdin, not the command line
    assert a[:6] == ["-p", "--output-format", "json", "--no-session-persistence", "--permission-prompts", "none"]
    assert a[a.index("--model") + 1] == "sonnet"
    assert a[a.index("--append-system-prompt") + 1] == "You are terse."
    assert a[a.index("--tools") + 1] == ""  # no allowed tools -> no built-in tools at all
    assert "--allowedTools" not in a and "--json-schema" not in a
    assert Path(call["cwd"]).resolve() == (tmp_path / "work").resolve()  # cwd = the node's workdir


async def test_claude_allowed_tools_are_passed_as_names_and_patterns(tmp_path, fake):
    await fake("ok").run(inp(tmp_path, allowed_tools=["Read", "Bash(git *)"]))
    a = fake.calls()[0]["args"]
    assert a[a.index("--tools") + 1] == "Bash,Read"
    assert a[a.index("--allowedTools") + 1] == "Read,Bash(git *)"


async def test_claude_json_uses_json_schema_and_structured_output(tmp_path, fake):
    out = await fake("structured").run(inp(tmp_path, output_format="json", output_schema=SCHEMA))
    assert out.json_ == {"greeting": "hi", "n": 3} and out.attempts == 1
    call = fake.calls()[0]
    assert json.loads(call["args"][call["args"].index("--json-schema") + 1]) == SCHEMA
    assert "JSON Schema" in call["prompt"] and call["prompt"].startswith("hello")  # guidance is appended too


async def test_claude_json_falls_back_to_the_first_object_in_the_text(tmp_path, fake):
    out = await fake("fenced_text").run(inp(tmp_path, output_format="json", output_schema=SCHEMA))
    assert out.json_ == {"greeting": "hi", "n": 3}


async def test_claude_json_is_asked_again_once_then_succeeds(tmp_path, fake):
    out = await fake("bad_then_good").run(inp(tmp_path, output_format="json", output_schema=SCHEMA))
    assert out.json_ == {"greeting": "hi", "n": 3}
    assert out.attempts == 2 and len(out.retry_reasons) == 1 and "JSON 객체를 찾지 못했습니다" in out.retry_reasons[0]
    assert out.usage.input_tokens == 246 and out.usage.cost_usd == pytest.approx(0.02)  # both calls are counted
    first, second = fake.calls()
    assert "previous reply was rejected" in second["prompt"] and "previous reply" not in first["prompt"]
    assert isinstance(out.raw, list) and len(out.raw) == 2


@pytest.mark.parametrize("mode", ["always_bad", "wrong_schema"])
async def test_claude_json_gives_up_after_one_retry_as_bad_output(tmp_path, fake, mode):
    with pytest.raises(RunnerError) as info:
        await fake(mode).run(inp(tmp_path, output_format="json", output_schema=SCHEMA))
    assert info.value.kind == "bad_output" and len(fake.calls()) == 2


async def test_claude_retries_without_json_schema_when_the_cli_gives_up_on_it(tmp_path, fake):
    out = await fake("structured_gives_up").run(inp(tmp_path, output_format="json", output_schema=SCHEMA))
    assert out.json_ == {"greeting": "hi", "n": 3} and out.attempts == 2
    first, second = fake.calls()
    assert "--json-schema" in first["args"] and "--json-schema" not in second["args"]


@pytest.mark.parametrize("mode, kind", [("rate_limit", "rate_limited"), ("auth", "unavailable"), ("garbage", "other")])
async def test_claude_errors_are_classified(tmp_path, fake, mode, kind):
    with pytest.raises(RunnerError) as info:
        await fake(mode).run(inp(tmp_path))
    assert info.value.kind == kind


async def test_claude_missing_command_is_unavailable(tmp_path):
    runner = ClaudeCodeRunner([str(tmp_path / "no-such-claude.exe")])
    with pytest.raises(RunnerError) as info:
        await runner.run(inp(tmp_path))
    assert info.value.kind == "unavailable"
    assert not (await runner.health()).available


async def test_claude_timeout_kills_the_process(tmp_path, fake):
    runner = fake("sleep")
    loop = asyncio.get_running_loop()
    t0 = loop.time()
    with pytest.raises(RunnerError) as info:
        await runner.run(inp(tmp_path, timeout_s=1))
    assert info.value.kind == "timeout" and loop.time() - t0 < 20


async def test_claude_cancellation_kills_the_process(tmp_path, fake):
    runner = fake("sleep")
    task = asyncio.create_task(runner.run(inp(tmp_path, timeout_s=120)))
    await asyncio.sleep(1.0)
    task.cancel()
    loop = asyncio.get_running_loop()
    t0 = loop.time()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert loop.time() - t0 < 10


async def test_claude_health_and_version(tmp_path, fake):
    h = await fake("ok").health()
    assert h.available and h.version == "9.9.9"
    assert await fake("ok").version() == "9.9.9"


def test_resolve_claude_command_prefers_the_override(monkeypatch):
    monkeypatch.setenv("ELLS_CLAUDE_BIN", "C:/x/claude.exe")
    assert resolve_claude_command() == ["C:/x/claude.exe"]


# ------------------------------------------------------------------------------------------- process helper


def test_process_helper_works_on_a_selector_loop_too(tmp_path):
    """`uvicorn --reload` runs the app on a Selector loop, where asyncio subprocesses are not implemented on Windows."""

    async def go():
        r = await run_process([sys.executable, "-c", "import sys; print(sys.stdin.read().upper())"], "héllo".encode(), tmp_path, 20)
        assert r.returncode == 0 and r.stdout.decode().strip() == "HÉLLO"
        with pytest.raises(ProcessTimeout):
            await run_process([sys.executable, "-c", "import time; time.sleep(30)"], b"", tmp_path, 0.5)
        with pytest.raises(OSError):
            await run_process([str(tmp_path / "missing.exe")], b"", tmp_path, 5)

    asyncio.run(go(), loop_factory=asyncio.SelectorEventLoop)
    asyncio.run(go())


@pytest.mark.parametrize("loop_factory", [asyncio.SelectorEventLoop, None])
def test_korean_instructions_survive_external_commands(tmp_path, monkeypatch, loop_factory):
    """Both ways a child is started, with an environment that asks for cp949 as Korean Windows would."""
    monkeypatch.setenv("PYTHONIOENCODING", "cp949")
    monkeypatch.setenv("PYTHONUTF8", "0")
    text = "보고서를 읽고 고칠 점을 알려 주세요 — héllo ✓"
    log = tmp_path / "out.log"

    async def go():
        echo = "import sys; sys.stdout.write(sys.stdin.read())"
        for env in (None, dict(os.environ)):
            r = await run_process([sys.executable, "-c", echo], text.encode("utf-8"), tmp_path, 20, env)
            assert r.returncode == 0 and r.stdout.decode("utf-8") == text
        say = "import sys; print(sys.argv[1])"
        assert await run_external([sys.executable, "-c", say, text], cwd=tmp_path, env=dict(os.environ), log_path=log,
                                  timeout_s=20, poll_s=0.05) == 0

    asyncio.run(go(), loop_factory=loop_factory)
    assert log.read_text(encoding="utf-8").splitlines()[-1] == text


# ------------------------------------------------------------------------------------------- registry


def test_registry_knows_the_runners_and_rejects_unknown_names():
    reg = default_registry()
    assert reg.names() == ["mock", "ollama", "claude_code", "codex", "gemini_cli", "api"]
    with pytest.raises(RunnerError) as info:
        reg.get("gpt")
    assert info.value.kind == "unavailable"
