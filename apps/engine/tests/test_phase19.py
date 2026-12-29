"""Phase 19: the Codex and Gemini CLI runners (against a fake CLI), what their processes are given, and the helper AI."""

import asyncio
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from agentloom.app import create_app
from agentloom.runners.base import RunnerError, RunnerInput, RunnerRegistry
from agentloom.runners.claude_code import ClaudeCodeRunner
from agentloom.runners.cli_env import BILLING_VARS
from agentloom.runners.codex import CodexRunner
from agentloom.runners.gemini_cli import GeminiCliRunner
from agentloom.runtime.quota import BUFFER_S, parse_reset_time

FAKE = str(Path(__file__).with_name("fake_cli.py"))
SCHEMA = {"type": "object", "properties": {"greeting": {"type": "string"}, "n": {"type": "integer"}}, "required": ["greeting", "n"]}
CLASSES = {"codex": CodexRunner, "gemini": GeminiCliRunner}


@pytest.fixture
def home(tmp_path, monkeypatch):
    """A fake CLI home with a Google login, and a folder the fake records its calls in."""
    calls = tmp_path / "calls"
    calls.mkdir()
    (tmp_path / "home" / ".gemini").mkdir(parents=True)
    (tmp_path / "home" / ".gemini" / "oauth_creds.json").write_text("{}", encoding="utf-8")
    monkeypatch.setenv("GEMINI_CLI_HOME", str(tmp_path / "home"))
    monkeypatch.setenv("FAKE_CLI_DIR", str(calls))
    monkeypatch.delenv("FAKE_CLI_MODE", raising=False)
    return calls


def runner(program: str):
    return CLASSES[program]([sys.executable, FAKE, program])


def inp(tmp_path, **kw) -> RunnerInput:
    return RunnerInput(**{"model": "default", "system": "You grade.", "prompt": "Say hi", "workdir": tmp_path, "timeout_s": 30, **kw})


def calls_in(folder: Path) -> list[dict]:
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted(folder.glob("call*.json"))]


@pytest.mark.parametrize("program", ["codex", "gemini"])
async def test_a_text_answer_with_its_tokens(tmp_path, home, program):
    out = await runner(program).run(inp(tmp_path))
    assert (out.text, out.usage.input_tokens, out.usage.output_tokens, out.usage.cost_usd) == ("hi there", 120, 7, None)
    assert out.raw and out.attempts == 1
    (call,) = calls_in(home)
    assert "Say hi" in call["prompt"]
    assert "--model" not in call["args"]  # "default" = the CLI's own choice
    assert Path(call["cwd"]) != tmp_path  # never the repo: no .env or instruction file is picked up from it


async def test_codex_is_called_without_tools_and_gemini_with_a_pinned_login_and_no_tools(tmp_path, home):
    await runner("codex").run(inp(tmp_path, model="m-1"))
    await runner("gemini").run(inp(tmp_path, model="m-2"))
    codex, gemini = calls_in(home)
    args = codex["args"]
    assert args[0] == "exec" and args[-1] == "-" and args[args.index("--model") + 1] == "m-1"
    assert args[args.index("--sandbox") + 1] == "read-only" and "--ephemeral" in args and "shell_tool" in args
    assert codex["prompt"].startswith("You grade.")
    assert gemini["args"][gemini["args"].index("--model") + 1] == "m-2"
    assert json.loads(gemini["settings"])["security"]["auth"] == {"selectedType": "oauth-personal", "enforcedType": "oauth-personal"}
    assert 'toolName = "*"' in gemini["policy"] and 'decision = "deny"' in gemini["policy"]
    assert gemini["system"] == "You grade."


@pytest.mark.parametrize("program", ["codex", "gemini"])
async def test_json_is_checked_and_asked_again_once(tmp_path, home, monkeypatch, program):
    monkeypatch.setenv("FAKE_CLI_MODE", "bad_then_good")
    out = await runner(program).run(inp(tmp_path, output_format="json", output_schema=SCHEMA))
    assert out.json_ == {"greeting": "hi", "n": 3} and out.attempts == 2 and len(out.retry_reasons) == 1
    assert out.usage.input_tokens == 240


@pytest.mark.parametrize("program", ["codex", "gemini"])
@pytest.mark.parametrize("mode", ["always_bad", "wrong_schema"])
async def test_a_wrong_format_twice_is_bad_output(tmp_path, home, monkeypatch, program, mode):
    monkeypatch.setenv("FAKE_CLI_MODE", mode)
    with pytest.raises(RunnerError) as err:
        await runner(program).run(inp(tmp_path, output_format="json", output_schema=SCHEMA))
    assert err.value.kind == "bad_output" and len(err.value.raw) == 2


@pytest.mark.parametrize("program", ["codex", "gemini"])
@pytest.mark.parametrize("mode,kind", [("rate_limit", "rate_limited"), ("auth", "unavailable"), ("garbage", "other")])
async def test_failures_are_told_apart(tmp_path, home, monkeypatch, program, mode, kind):
    monkeypatch.setenv("FAKE_CLI_MODE", mode)
    with pytest.raises(RunnerError) as err:
        await runner(program).run(inp(tmp_path))
    assert err.value.kind == kind


@pytest.mark.parametrize("program", ["codex", "gemini"])
async def test_the_usage_limit_says_when_to_call_again(tmp_path, home, monkeypatch, program):
    monkeypatch.setenv("FAKE_CLI_MODE", "rate_limit")
    with pytest.raises(RunnerError) as err:
        await runner(program).run(inp(tmp_path))
    now = datetime(2026, 12, 27, 12, 0, tzinfo=timezone.utc)
    assert parse_reset_time(str(err.value), now) == now + timedelta(hours=2, minutes=5, seconds=BUFFER_S)


@pytest.mark.parametrize("program", ["codex", "gemini"])
async def test_time_limit_and_cancel_kill_the_cli(tmp_path, home, monkeypatch, program):
    monkeypatch.setenv("FAKE_CLI_MODE", "sleep")
    with pytest.raises(RunnerError) as err:
        await runner(program).run(inp(tmp_path, timeout_s=2))
    assert err.value.kind == "timeout"
    task = asyncio.create_task(runner(program).run(inp(tmp_path)))
    for _ in range(200):
        await asyncio.sleep(0.05)
        if len(calls_in(home)) == 2:
            break
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await asyncio.wait_for(task, 10)


@pytest.mark.parametrize("program", ["codex", "gemini"])
async def test_no_api_key_reaches_the_cli(tmp_path, home, monkeypatch, program):
    for name in BILLING_VARS:
        monkeypatch.setenv(name, "sk-must-not-travel")
    await runner(program).run(inp(tmp_path))
    env = calls_in(home)[0]["env"]
    assert not {k.upper() for k in env} & BILLING_VARS
    assert "sk-must-not-travel" not in json.dumps(env)


async def test_no_api_key_reaches_claude_code_either(tmp_path, monkeypatch):
    seen = {}

    async def spy(argv, stdin, cwd, timeout_s, env=None):
        seen.update(env or {"ANTHROPIC_API_KEY": "inherited"})
        raise OSError("stop here")

    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-must-not-travel")
    monkeypatch.setattr("agentloom.runners.claude_code.run_process", spy)
    with pytest.raises(RunnerError):
        await ClaudeCodeRunner(["claude"]).run(inp(tmp_path))
    assert seen and "ANTHROPIC_API_KEY" not in seen


async def test_codex_signed_in_with_a_key_is_not_used(tmp_path, home, monkeypatch):
    monkeypatch.setenv("FAKE_CODEX_LOGIN", "api_key")
    codex = runner("codex")
    assert not (await codex.health()).available
    with pytest.raises(RunnerError) as err:
        await codex.run(inp(tmp_path))
    assert err.value.kind == "unavailable" and not calls_in(home)


# ------------------------------------------------------------------ connections and the helper AI


class Missing:
    """A CLI that is not installed."""

    def __init__(self, name: str):
        self.name, self.command = name, None

    async def health(self):
        from agentloom.runners.base import RunnerHealth

        return RunnerHealth(available=False)


def app_with(tmp_path, *names):
    registry = RunnerRegistry()
    for name, program in (("codex", "codex"), ("gemini_cli", "gemini")):
        registry.register(runner(program) if name in names else Missing(name))
    registry.register(Missing("claude_code"))
    return create_app(tmp_path, registry=registry)


def test_connection_states_of_the_two_clis(tmp_path, home, monkeypatch):
    with TestClient(app_with(tmp_path, "codex", "gemini_cli")) as client:
        codex = client.get("/connections/codex").json()
        assert (codex["status"], codex["logged_in"], codex["version"]) == ("ok", True, "9.9.9")
        monkeypatch.setenv("FAKE_CODEX_LOGIN", "none")
        assert client.post("/connections/codex/login").json()["status"] == "logged_out"
        monkeypatch.setenv("FAKE_CODEX_LOGIN", "api_key")
        assert client.get("/connections/codex").json()["api_login"] is True
        assert client.get("/connections/gemini_cli").json()["status"] == "ok"
        assert not calls_in(home)  # looking never calls a model
        assert client.post("/connections/gemini_cli/login").json()["logged_in"] is True
        assert len(calls_in(home)) == 1  # the button does, once, and it is recorded
        record = json.loads((tmp_path / "connection_checks.jsonl").read_text(encoding="utf-8").splitlines()[-1])
        assert record["runner"] == "gemini_cli" and record["response"] == "hi there"
        (tmp_path / "home" / ".gemini" / "oauth_creds.json").unlink()
        assert client.post("/connections/gemini_cli/login").json()["status"] == "logged_out"
        assert len(calls_in(home)) == 1


def test_not_installed_is_missing(tmp_path):
    with TestClient(app_with(tmp_path)) as client:
        assert client.get("/connections/codex").json()["status"] == "missing"
        assert client.get("/connections/gemini_cli").json()["status"] == "missing"


def test_a_draft_goes_to_the_helper_that_is_set(tmp_path, home, monkeypatch):
    monkeypatch.setenv("FAKE_CLI_MODE", "patch")
    body = {"instruction": "draft it", "graph": {"name": "t", "nodes": [], "edges": []}}
    with TestClient(app_with(tmp_path, "codex", "gemini_cli")) as client:
        assert client.get("/helper").json() == {"ready": True, "runner": "codex", "model": "default", "provider": None}
        assert client.post("/edit/propose", json=body).json()["summary"] == "added by codex"
        settings = client.get("/settings").json()
        assert client.put("/settings", json={**settings, "helper_ai": "gemini_cli"}).status_code == 200
        assert client.post("/edit/propose", json=body).json()["summary"] == "added by gemini"
        # a picked one that is not connected is not swapped for another
        client.put("/settings", json={**settings, "helper_ai": "claude_code"})
        assert client.get("/helper").json()["ready"] is False
        assert client.post("/edit/propose", json=body).status_code == 409


def test_with_nothing_connected_there_is_no_helper(tmp_path):
    with TestClient(app_with(tmp_path)) as client:
        assert client.get("/helper").json() == {"ready": False, "runner": None, "model": "", "provider": None}
        body = {"instruction": "x", "graph": {"name": "t", "nodes": [], "edges": []}}
        assert client.post("/edit/propose", json=body).status_code == 409
