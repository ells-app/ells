"""Codex CLI runner: `codex exec --json`, prompt on stdin, signed in with a ChatGPT account.

Flags were checked against `codex exec --help` of codex-cli 0.180.0, see the decision log in docs/ARCHITECTURE.md.
The CLI has no system-prompt flag, so the role goes in front of the prompt. Its tools are switched off: a station is
one question and one answer.
"""

import json
import tempfile
from pathlib import Path

from .base import RunnerError, RunnerInput
from .cli_base import CliRunner, Reply, resolve_cli
from .cli_env import cli_env

OFF = ("shell_tool", "unified_exec", "apps", "plugins", "hooks", "computer_use", "browser_use", "image_generation")


class CodexRunner(CliRunner):
    name = "codex"
    label = "Codex CLI"
    program = "codex"

    def resolve(self) -> list[str] | None:
        return resolve_cli("codex", "CODEX_BIN", ("@openai", "codex", "bin", "codex.js"))

    def args(self, inp: RunnerInput) -> list[str]:
        args = ["exec", "--json", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules",
                "--sandbox", "read-only", "--web-search", "disabled", "--no-subagents"]
        for feature in OFF:
            args += ["--disable", feature]
        if self.model_of(inp):
            args += ["--model", self.model_of(inp)]
        return [*args, "-"]  # the prompt is read from stdin

    async def login_state(self) -> str:
        command = self.command
        if command is None:
            return "unknown"
        try:
            result = await self.execute([*command, "login", "status"], "", Path(tempfile.gettempdir()), 20.0)
        except RunnerError:
            return "unknown"
        text = (result.stdout + b"\n" + result.stderr).decode("utf-8", errors="replace")
        if "Logged in using ChatGPT" in text:
            return "ok"
        if "Logged in using" in text:
            return "api_key"  # an API key (or token) is billed per use: not what this runner is for
        return "logged_out" if "Not logged in" in text else "unknown"

    async def invoke(self, command: list[str], inp: RunnerInput, prompt: str) -> Reply:
        state = await self.login_state()
        if state == "api_key":
            raise RunnerError("unavailable", "Codex CLI 가 API 키로 로그인되어 있습니다. codex login 으로 ChatGPT 계정에 로그인하세요.")
        if state == "logged_out":
            raise RunnerError("unavailable", "Codex CLI 에 로그인되어 있지 않습니다. codex login 을 실행하세요.")
        text = f"{inp.system}\n\n{prompt}" if inp.system.strip() else prompt
        with tempfile.TemporaryDirectory(prefix="agentloom-codex-", ignore_cleanup_errors=True) as cwd:
            result = await self.execute([*command, *self.args(inp)], text, Path(cwd), inp.timeout_s, cli_env())
        stdout = result.stdout.decode("utf-8", errors="replace")
        stderr = result.stderr.decode("utf-8", errors="replace").strip()
        answer: str | None = None
        errors: list[str] = []
        events: list[dict] = []
        tokens_in = tokens_out = 0
        for line in stdout.splitlines():
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if not isinstance(event, dict):
                continue
            events.append(event)
            kind = event.get("type")
            item = event.get("item") or {}
            if kind == "item.completed" and item.get("type") == "agent_message":
                answer = str(item.get("text") or "")
            elif kind == "turn.completed":
                usage = event.get("usage") or {}
                tokens_in += int(usage.get("input_tokens") or 0)
                tokens_out += int(usage.get("output_tokens") or 0)
            elif kind == "turn.failed":
                errors.append(str((event.get("error") or {}).get("message") or ""))
            elif kind == "error":
                errors.append(str(event.get("message") or ""))
        raw = {"events": events, "stderr": stderr[-2000:], "returncode": result.returncode}
        if result.returncode != 0 or answer is None:
            self.fail("\n".join(errors) or stderr or stdout or f"종료 코드 {result.returncode}", raw)
        assert answer is not None
        return Reply(answer, raw, tokens_in, tokens_out)
