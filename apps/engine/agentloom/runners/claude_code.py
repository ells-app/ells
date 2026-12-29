"""Claude Code runner: the `claude` CLI in headless mode (`-p --output-format json`), prompt on stdin.

Flags were checked against `claude --help` (2.1.330), see the decision log in docs/ARCHITECTURE.md.
"""

import json
import os
import re
import shutil
import tempfile
import time
from pathlib import Path
from typing import Any

from ..paths import env
from .base import RunnerError, RunnerHealth, RunnerInput, RunnerOutput, Usage
from .cli_env import cli_env
from .json_output import extract_first_json_object, validate_instance
from .process import ProcessTimeout, run_process

_RATE_LIMIT = re.compile(r"usage limit|rate.?limit|limit reached|too many requests|overloaded|quota|hit your (?:[\w-]+ )?limit|(?:session|weekly|5-hour) limit|\b429\b", re.I)
_UNAVAILABLE = re.compile(
    r"not logged in|/login|log in|authenticat|invalid api key|unauthori[sz]ed|credit balance|\b401\b|\b403\b", re.I
)


def resolve_claude_command() -> list[str] | None:
    """argv prefix that starts Claude Code, or None if it cannot be found.

    On Windows npm installs a `claude.cmd` shim. Running a .cmd with arbitrary arguments goes through cmd.exe,
    which mangles quotes in a JSON argument, so we run the real `claude.exe` next to it instead.
    Set ELLS_CLAUDE_BIN to override.
    """
    override = env("CLAUDE_BIN")
    if override:
        return [override]
    found = shutil.which("claude")
    if not found:
        return None
    path = Path(found)
    if path.suffix.lower() in (".cmd", ".bat", ".ps1", ""):
        exe = path.parent / "node_modules" / "@anthropic-ai" / "claude-code" / "bin" / "claude.exe"
        return [str(exe)] if exe.exists() else None
    return [str(path)]


def _json_guidance(schema: dict[str, Any] | None) -> str:
    text = "Respond with a single JSON object and nothing else (no prose, no code fences)."
    if schema:
        text += " It must conform to this JSON Schema:\n" + json.dumps(schema, ensure_ascii=False)
    return text


def _base_tool_names(allowed: list[str]) -> list[str]:
    """`Bash(git *)` -> `Bash`: --tools takes tool names, --allowedTools takes the patterns."""
    return sorted({t.split("(", 1)[0].strip() for t in allowed if t.strip()})


class ClaudeCodeRunner:
    name = "claude_code"

    def __init__(self, command: list[str] | None = None):
        self._command = command
        self._version: str | None = None

    @property
    def command(self) -> list[str] | None:
        return self._command if self._command is not None else resolve_claude_command()

    # ----------------------------------------------------------------------------- invocation

    def _args(self, inp: RunnerInput, use_schema: bool) -> list[str]:
        args = ["-p", "--output-format", "json", "--no-session-persistence", "--permission-prompts", "none"]
        if inp.model.strip():
            args += ["--model", inp.model.strip()]
        if inp.system.strip():
            args += ["--append-system-prompt", inp.system]
        names = _base_tool_names(inp.allowed_tools)
        args += ["--tools", ",".join(names)]  # "" = no built-in tools at all
        if inp.allowed_tools:
            args += ["--allowedTools", ",".join(t.strip() for t in inp.allowed_tools if t.strip())]
        if use_schema and inp.output_schema:
            args += ["--json-schema", json.dumps(inp.output_schema, ensure_ascii=False)]
        budget = inp.params.get("max_budget_usd")
        if isinstance(budget, (int, float)) and budget > 0:
            args += ["--max-budget-usd", str(budget)]
        return args

    async def _invoke(self, inp: RunnerInput, prompt: str, use_schema: bool) -> dict[str, Any]:
        command = self.command
        if command is None:
            raise RunnerError("unavailable", "claude 명령을 찾을 수 없습니다. Claude Code 를 설치했는지, PATH 에 있는지 확인하세요 (ELLS_CLAUDE_BIN 으로 경로 지정 가능).")
        inp.workdir.mkdir(parents=True, exist_ok=True)
        try:
            result = await run_process(
                [*command, *self._args(inp, use_schema)], prompt.encode("utf-8"), inp.workdir, float(inp.timeout_s), cli_env()
            )
        except ProcessTimeout:
            raise RunnerError("timeout", f"Claude Code 응답이 {inp.timeout_s}초 안에 오지 않았습니다.") from None
        except OSError as exc:
            raise RunnerError("unavailable", f"claude 를 실행하지 못했습니다: {exc}") from exc

        stdout = result.stdout.decode("utf-8", errors="replace").strip()
        stderr = result.stderr.decode("utf-8", errors="replace").strip()
        try:
            data = json.loads(stdout)
            if not isinstance(data, dict):
                raise ValueError("not an object")
        except ValueError:
            self._raise_for_text(f"{stderr}\n{stdout}", f"claude 가 종료 코드 {result.returncode} 로 끝났고 JSON 을 돌려주지 않았습니다: {(stderr or stdout)[:300]}", raw={"stdout": stdout, "stderr": stderr, "returncode": result.returncode})
        if data.get("is_error") or result.returncode != 0:
            message = str(data.get("result") or stderr or f"종료 코드 {result.returncode}")
            self._raise_for_text(
                f"{message}\n{data.get('api_error_status')}", f"Claude Code 오류: {message[:300]}", raw=data, status=data.get("api_error_status")
            )
        return data

    @staticmethod
    def _raise_for_text(text: str, message: str, raw: Any, status: Any = None) -> None:
        if status == 429 or _RATE_LIMIT.search(text):
            raise RunnerError("rate_limited", f"사용량 한도에 걸렸거나 요청이 몰렸습니다. {message}", raw=raw)
        if status in (401, 403) or _UNAVAILABLE.search(text):
            raise RunnerError("unavailable", f"Claude Code 에 로그인되어 있지 않거나 권한이 없습니다. {message}", raw=raw)
        raise RunnerError("other", message, raw=raw)

    @staticmethod
    def _usage(data: dict[str, Any]) -> tuple[int, int, float]:
        u = data.get("usage") or {}
        tokens_in = int(u.get("input_tokens") or 0) + int(u.get("cache_creation_input_tokens") or 0) + int(u.get("cache_read_input_tokens") or 0)
        return tokens_in, int(u.get("output_tokens") or 0), float(data.get("total_cost_usd") or 0.0)

    # ----------------------------------------------------------------------------- Runner API

    async def run(self, inp: RunnerInput) -> RunnerOutput:
        started = time.perf_counter()
        want_json = inp.output_format == "json"
        base_prompt = inp.prompt + (f"\n\n{_json_guidance(inp.output_schema)}" if want_json else "")
        prompt = base_prompt

        raws: list[dict[str, Any]] = []
        reasons: list[str] = []
        tokens_in = tokens_out = 0
        cost = 0.0
        use_schema = want_json and bool(inp.output_schema)
        for attempt in (1, 2):
            try:
                data = await self._invoke(inp, prompt, use_schema=use_schema)
            except RunnerError as exc:
                # The CLI gave up on its own schema validation: ask again without --json-schema, relying on the prompt.
                subtype = str(exc.raw.get("subtype", "")) if isinstance(exc.raw, dict) else ""
                if attempt == 1 and use_schema and exc.kind == "other" and "structured" in subtype:
                    raws.append(exc.raw)
                    reasons.append(f"--json-schema 검증 실패 ({subtype})")
                    use_schema = False
                    continue
                raise
            raws.append(data)
            a, b, c = self._usage(data)
            tokens_in, tokens_out, cost = tokens_in + a, tokens_out + b, cost + c
            text = str(data.get("result") or "")
            usage = Usage(input_tokens=tokens_in, output_tokens=tokens_out, cost_usd=cost)
            duration = int((time.perf_counter() - started) * 1000)
            if not want_json:
                return RunnerOutput(text=text, usage=usage, duration_ms=duration, raw=raws, attempts=attempt, retry_reasons=reasons)

            # --json-schema gives a validated `structured_output`; otherwise (or if absent) take the first JSON object of the text.
            structured = data.get("structured_output")
            obj = structured if isinstance(structured, dict) else extract_first_json_object(text)
            if obj is None:
                reason = "응답에서 JSON 객체를 찾지 못했습니다."
            else:
                problems = validate_instance(obj, inp.output_schema) if inp.output_schema else []
                reason = "output_schema 와 맞지 않습니다: " + "; ".join(problems) if problems else ""
            if not reason:
                return RunnerOutput(
                    text=json.dumps(obj, ensure_ascii=False), json_=obj, usage=usage, duration_ms=duration,
                    raw=raws, attempts=attempt, retry_reasons=reasons,
                )
            reasons.append(reason)
            prompt = f"{base_prompt}\n\nYour previous reply was rejected ({reason}). Reply again with only the JSON object."
        raise RunnerError("bad_output", f"JSON 출력을 두 번 시도했지만 올바른 응답을 받지 못했습니다: {reasons[-1]}", raw=raws)

    async def health(self) -> RunnerHealth:
        if self.command is None:
            return RunnerHealth(available=False, message="claude 명령을 찾을 수 없습니다 (Claude Code 미설치 또는 PATH 문제)")
        version = await self.version()
        if version == "unknown":
            return RunnerHealth(available=False, message="`claude --version` 을 실행하지 못했습니다")
        return RunnerHealth(available=True, message="설치됨 (로그인 상태는 실행해 봐야 알 수 있음)", version=version)

    def deterministic(self, params: dict[str, Any]) -> bool:
        return False  # the CLI offers neither a seed nor a temperature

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
            text = result.stdout.decode("utf-8", errors="replace").strip()
            if result.returncode != 0 or not text:
                return "unknown"
            self._version = text.split()[0]  # "2.1.330 (Claude Code)" -> "2.1.330"
        return self._version
