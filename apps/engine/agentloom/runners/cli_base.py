"""What the Codex and Gemini CLI runners share with Claude Code's: the JSON check with one more try, the time limit,
cancellation (in `run_process`) and telling a usage limit or a missing login apart from other failures."""

import json
import os
import re
import shutil
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..paths import env
from .base import RunnerError, RunnerHealth, RunnerInput, RunnerOutput, Usage
from .cli_env import cli_env
from .json_output import extract_first_json_object, validate_instance
from .process import ProcessTimeout, run_process

_RATE_LIMIT = re.compile(
    r"usage limit|rate.?limit|limit reached|too many requests|overloaded|quota|exhausted your capacity|capacity exceeded"
    r"|resource_exhausted|hit your (?:[\w-]+ )?limit|\b429\b", re.I
)
_UNAVAILABLE = re.compile(r"not logged in|please set an auth method|log ?in again|authenticat|unauthori[sz]ed|\b401\b|\b403\b", re.I)


@dataclass
class Reply:
    text: str
    raw: Any
    input_tokens: int = 0
    output_tokens: int = 0


def resolve_cli(name: str, override_env: str, script: tuple[str, ...]) -> list[str] | None:
    """argv prefix that starts an npm-installed CLI, or None. On Windows the `.cmd` shim would go through cmd.exe,
    so node runs the package's script directly. `override_env` names a variable that overrides it."""
    override = env(override_env)
    if override:
        return [override]
    found = shutil.which(name)
    if not found:
        return None
    path = Path(found)
    if path.suffix.lower() not in (".cmd", ".bat", ".ps1", ""):
        return [str(path)]
    entry = path.parent.joinpath("node_modules", *script)
    node = shutil.which("node")
    if entry.is_file() and node:
        return [node, str(entry)]
    return [str(path)] if path.suffix == "" and os.name != "nt" else None


def json_guidance(schema: dict[str, Any] | None) -> str:
    text = "Respond with a single JSON object and nothing else (no prose, no code fences)."
    if schema:
        text += " It must conform to this JSON Schema:\n" + json.dumps(schema, ensure_ascii=False)
    return text


class CliRunner:
    name = ""
    label = ""  # product name in messages
    program = ""  # command name in messages

    def __init__(self, command: list[str] | None = None):
        self._command = command
        self._version: str | None = None

    # -- per CLI -------------------------------------------------------------------

    def resolve(self) -> list[str] | None:
        raise NotImplementedError

    async def invoke(self, command: list[str], inp: RunnerInput, prompt: str) -> Reply:
        raise NotImplementedError

    async def login_state(self) -> str:
        """"ok" | "logged_out" | "api_key" | "unknown"; never calls a model."""
        raise NotImplementedError

    # -- shared --------------------------------------------------------------------

    @property
    def command(self) -> list[str] | None:
        return self._command if self._command is not None else self.resolve()

    @staticmethod
    def model_of(inp: RunnerInput) -> str:
        model = inp.model.strip()
        return "" if model == "default" else model

    async def execute(self, argv: list[str], stdin: str, cwd: Path, timeout_s: float, env: dict[str, str] | None = None):
        try:
            return await run_process(argv, stdin.encode("utf-8"), cwd, float(timeout_s), env or cli_env())
        except ProcessTimeout:
            raise RunnerError("timeout", f"{self.label} 응답이 {int(timeout_s)}초 안에 오지 않았습니다.") from None
        except OSError as exc:
            raise RunnerError("unavailable", f"{self.program} 를 실행하지 못했습니다: {exc}") from exc

    def fail(self, detail: str, raw: Any) -> None:
        message = detail.strip()[:300]
        if _RATE_LIMIT.search(detail):
            raise RunnerError("rate_limited", f"사용량 한도에 걸렸거나 요청이 몰렸습니다. {self.label}: {message}", raw=raw)
        if _UNAVAILABLE.search(detail):
            raise RunnerError("unavailable", f"{self.label} 에 로그인되어 있지 않거나 권한이 없습니다. {message}", raw=raw)
        raise RunnerError("other", f"{self.label} 오류: {message}", raw=raw)

    async def run(self, inp: RunnerInput) -> RunnerOutput:
        command = self.command
        if command is None:
            raise RunnerError("unavailable", f"{self.program} 명령을 찾을 수 없습니다. {self.label} 설치를 확인하세요.")
        started = time.perf_counter()
        want_json = inp.output_format == "json"
        base_prompt = inp.prompt + (f"\n\n{json_guidance(inp.output_schema)}" if want_json else "")
        prompt = base_prompt
        raws: list[Any] = []
        reasons: list[str] = []
        tokens_in = tokens_out = 0
        for attempt in (1, 2):
            reply = await self.invoke(command, inp, prompt)
            raws.append(reply.raw)
            tokens_in, tokens_out = tokens_in + reply.input_tokens, tokens_out + reply.output_tokens
            usage = Usage(input_tokens=tokens_in, output_tokens=tokens_out, cost_usd=None)  # a subscription: unknown
            common = {"usage": usage, "duration_ms": int((time.perf_counter() - started) * 1000), "raw": raws,
                      "attempts": attempt, "retry_reasons": reasons}
            if not want_json:
                return RunnerOutput(text=reply.text, **common)
            obj = extract_first_json_object(reply.text)
            if obj is None:
                reason = "응답에서 JSON 객체를 찾지 못했습니다"
            else:
                problems = validate_instance(obj, inp.output_schema) if inp.output_schema else []
                reason = "output_schema 와 맞지 않습니다: " + "; ".join(problems) if problems else ""
            if not reason:
                return RunnerOutput(text=json.dumps(obj, ensure_ascii=False), json_=obj, **common)
            reasons.append(reason)
            prompt = f"{base_prompt}\n\nYour previous reply was rejected ({reason}). Reply again with only the JSON object."
        raise RunnerError("bad_output", f"JSON 출력을 두 번 시도했지만 올바른 응답을 받지 못했습니다: {reasons[-1]}", raw=raws)

    async def health(self) -> RunnerHealth:
        if self.command is None:
            return RunnerHealth(available=False, message=f"{self.program} 명령이 없습니다")
        version = await self.version()
        if version == "unknown":
            return RunnerHealth(available=False, message=f"{self.program} --version 을 실행하지 못했습니다", version=None)
        state = await self.login_state()
        if state in ("logged_out", "api_key"):
            return RunnerHealth(available=False, message="로그인되어 있지 않습니다", version=version)
        return RunnerHealth(available=True, message="설치됨", version=version)

    def deterministic(self, params: dict[str, Any]) -> bool:
        return False

    async def fingerprint(self, model: str) -> dict[str, Any]:
        return {"version": await self.version(), "model": model}

    async def version(self) -> str:
        if self._version is None:
            command = self.command
            if command is None:
                return "unknown"
            try:
                result = await run_process([*command, "--version"], b"", Path(tempfile.gettempdir()), 15.0, cli_env())
            except (ProcessTimeout, OSError):
                return "unknown"
            words = result.stdout.decode("utf-8", errors="replace").split()
            if result.returncode != 0 or not words:
                return "unknown"
            self._version = words[-1]  # "codex-cli 0.180.0" / "0.74.1"
        return self._version
