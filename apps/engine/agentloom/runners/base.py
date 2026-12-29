"""Runner interface (docs/ARCHITECTURE.md section 4). New models/execution modes are added only as Runner implementations."""

from pathlib import Path
from typing import Any, Literal, Protocol

from pydantic import BaseModel, Field

from ..graph.josa import josa

ErrorKind = Literal["unavailable", "rate_limited", "timeout", "bad_output", "other"]


class Usage(BaseModel):
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float | None = None  # None = unknown


class RunnerInput(BaseModel):
    model: str
    system: str  # role
    prompt: str  # rendered input
    output_format: Literal["text", "json"] = "text"
    output_schema: dict[str, Any] | None = None
    params: dict[str, Any] = Field(default_factory=dict)
    workdir: Path
    allowed_tools: list[str] = Field(default_factory=list)
    timeout_s: int = 600
    # How many times this node already ran in this run (0 = first). The mock runner picks its scripted reply by it.
    iteration: int = 0


class RunnerOutput(BaseModel):
    text: str
    json_: dict[str, Any] | None = None  # parsed result when output_format == "json"
    usage: Usage = Field(default_factory=Usage)
    duration_ms: int = 0
    raw: Any = None  # original response(s), kept for observability (RESEARCH L3)
    attempts: int = 1  # model calls made for this node (a JSON re-ask is a second call)
    retry_reasons: list[str] = Field(default_factory=list)


class RunnerHealth(BaseModel):
    available: bool
    message: str = ""
    version: str | None = None
    providers: dict[str, bool] | None = None  # api runner: which providers have a key


class RunnerError(Exception):
    """Every runner failure is normalised to one of the kinds (`rate_limited` is used by the Phase 6 scheduler)."""

    def __init__(self, kind: ErrorKind, message: str, raw: Any = None):
        super().__init__(message)
        self.kind: ErrorKind = kind
        self.message = message
        self.raw = raw

    def __str__(self) -> str:
        return f"[{self.kind}] {self.message}"


class Runner(Protocol):
    name: str

    async def run(self, inp: RunnerInput) -> RunnerOutput: ...

    async def health(self) -> RunnerHealth: ...

    async def version(self) -> str:
        """Part of the cache key (`input_hash`): a different runner version may answer differently."""
        ...

    def deterministic(self, params: dict[str, Any]) -> bool:
        """True when the same rendered input is expected to give the same answer (temperature 0 or a fixed seed)."""
        ...

    async def fingerprint(self, model: str) -> dict[str, Any]:
        """What to record so a run can be reproduced later: runner version, and the model digest where there is one."""
        ...


class RunnerRegistry:
    def __init__(self) -> None:
        self._runners: dict[str, Runner] = {}

    def register(self, runner: Runner) -> None:
        self._runners[runner.name] = runner

    def get(self, name: str) -> Runner:
        try:
            return self._runners[name]
        except KeyError:
            raise RunnerError("unavailable", f"{josa(name, '이/가')} 실행 방식으로 등록되어 있지 않습니다.") from None

    def names(self) -> list[str]:
        return list(self._runners)


def default_registry(
    ollama_url: str | None = None,
    ollama_transport: Any = None,
    claude_command: list[str] | None = None,
) -> RunnerRegistry:
    # Imported here so base.py stays free of the concrete runners (they import base).
    from .api import ApiRunner
    from .claude_code import ClaudeCodeRunner
    from .codex import CodexRunner
    from .gemini_cli import GeminiCliRunner
    from .mock import MockRunner
    from .ollama import OllamaRunner

    reg = RunnerRegistry()
    reg.register(MockRunner())
    reg.register(OllamaRunner(ollama_url, ollama_transport))
    reg.register(ClaudeCodeRunner(claude_command))
    reg.register(CodexRunner())
    reg.register(GeminiCliRunner())
    reg.register(ApiRunner())
    return reg
