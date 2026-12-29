"""Gemini CLI runner: headless mode with `--output-format json`, prompt on stdin, signed in with a Google account.

Flags and file names were checked against gemini-cli 0.74.1 (`gemini --help` and its bundled docs), see the decision
log in docs/ARCHITECTURE.md. A system settings file, which overrides the person's own, pins the Google-account login,
so a key lying in a `.env` cannot turn the call into paid API use. A policy file denies every tool.
"""

import json
import os
import tempfile
from pathlib import Path

from .base import RunnerInput
from .cli_base import CliRunner, Reply, resolve_cli
from .cli_env import cli_env

SETTINGS = {
    "security": {"auth": {"selectedType": "oauth-personal", "enforcedType": "oauth-personal"}},
    "general": {"enableAutoUpdate": False, "enableAutoUpdateNotification": False},
    "privacy": {"usageStatisticsEnabled": False},
}
DENY_ALL = '[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n'


def gemini_dir() -> Path:
    return Path(os.environ.get("GEMINI_CLI_HOME") or Path.home()) / ".gemini"


class GeminiCliRunner(CliRunner):
    name = "gemini_cli"
    label = "Gemini CLI"
    program = "gemini"

    def resolve(self) -> list[str] | None:
        return resolve_cli("gemini", "GEMINI_BIN", ("@google", "gemini-cli", "bundle", "gemini.js"))

    def args(self, inp: RunnerInput, policy: Path) -> list[str]:
        args = ["--output-format", "json", "--approval-mode", "default", "--skip-trust", "--policy", str(policy),
                "--prompt", "Answer the request above."]  # headless; the request itself arrives on stdin
        if self.model_of(inp):
            args += ["--model", self.model_of(inp)]
        return args

    async def login_state(self) -> str:
        """There is no status command: the file the Google login writes is looked for (never read)."""
        return "ok" if (gemini_dir() / "oauth_creds.json").is_file() else "logged_out"

    async def invoke(self, command: list[str], inp: RunnerInput, prompt: str) -> Reply:
        with tempfile.TemporaryDirectory(prefix="agentloom-gemini-", ignore_cleanup_errors=True) as tmp:
            here = Path(tmp)
            settings, policy, cwd = here / "settings.json", here / "deny.toml", here / "cwd"
            settings.write_text(json.dumps(SETTINGS), encoding="utf-8")
            policy.write_text(DENY_ALL, encoding="utf-8")
            cwd.mkdir()
            extra = {"GEMINI_CLI_SYSTEM_SETTINGS_PATH": str(settings)}
            if inp.system.strip():  # replaces the CLI's coding-agent system prompt with the station's role
                role = here / "system.md"
                role.write_text(inp.system, encoding="utf-8")
                extra["GEMINI_SYSTEM_MD"] = str(role)
            result = await self.execute([*command, *self.args(inp, policy)], prompt, cwd, inp.timeout_s, cli_env(**extra))
        stdout = result.stdout.decode("utf-8", errors="replace")
        stderr = result.stderr.decode("utf-8", errors="replace").strip()
        data = extract_answer(stdout) or extract_answer(stderr)  # errors are printed to stderr
        raw = data or {"stdout": stdout[-2000:], "stderr": stderr[-2000:], "returncode": result.returncode}
        if result.returncode != 0 or data is None or data.get("error") or "response" not in data:
            error = (data or {}).get("error")
            detail = str(error.get("message")) if isinstance(error, dict) else stderr or stdout or f"종료 코드 {result.returncode}"
            if result.returncode == 41:
                detail = f"authentication: {detail}"
            self.fail(detail, raw)
        assert data is not None
        tokens_in = tokens_out = 0
        for model in ((data.get("stats") or {}).get("models") or {}).values():
            tokens = model.get("tokens") or {}
            tokens_in += int(tokens.get("prompt") or 0)
            tokens_out += int(tokens.get("candidates") or 0)
        return Reply(str(data.get("response") or ""), data, tokens_in, tokens_out)


def extract_answer(text: str) -> dict | None:
    """The JSON object the CLI printed, which warnings may surround."""
    decoder = json.JSONDecoder()
    at = text.find("{")
    while at != -1:
        try:
            value, _ = decoder.raw_decode(text, at)
        except ValueError:
            value = None
        if isinstance(value, dict) and ({"response", "error", "session_id"} & value.keys()):
            return value
        at = text.find("{", at + 1)
    return None
