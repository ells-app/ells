"""Mock runner: scripted replies for tests and UI development (no model, no network)."""

import asyncio
import json
import time
from typing import Any

from .base import RunnerError, RunnerHealth, RunnerInput, RunnerOutput, Usage
from .json_output import extract_first_json_object, placeholder_for, validate_instance

_KINDS = {"unavailable", "rate_limited", "timeout", "bad_output", "other"}


class MockRunner:
    """Reads its behaviour from `params`:

    - `mock_responses`: list; the node's n-th run returns item n (the last item repeats). A dict is a JSON
      reply, anything else a text reply.
    - `mock_delay_ms`: sleeps this long (to watch a node "running" in the UI, or to cancel it in tests).
    - `mock_error`: a RunnerError kind to raise instead of answering.
    Without `mock_responses` it echoes the prompt (text) or builds an empty object from the schema (json).
    """

    name = "mock"

    async def run(self, inp: RunnerInput) -> RunnerOutput:
        started = time.perf_counter()
        params = inp.params
        delay = params.get("mock_delay_ms")
        if isinstance(delay, (int, float)) and delay > 0:
            await asyncio.sleep(delay / 1000)

        error = params.get("mock_error")
        if error:
            kind = str(error) if str(error) in _KINDS else "other"
            raise RunnerError(kind, "모의 실행에서 일부러 낸 오류입니다. 오류 흉내 설정을 끄고 다시 실행하세요.")  # type: ignore[arg-type]

        responses = params.get("mock_responses")
        item: Any
        if isinstance(responses, list) and responses:
            item = responses[min(inp.iteration, len(responses) - 1)]
        elif inp.output_format == "json":
            item = placeholder_for(inp.output_schema)
        else:
            item = f"[mock] {inp.prompt[:200]}"

        obj: dict[str, Any] | None = None
        if isinstance(item, (dict, list)):
            text = json.dumps(item, ensure_ascii=False)
            obj = item if isinstance(item, dict) else None
        else:
            text = str(item)
            if inp.output_format == "json":
                obj = extract_first_json_object(text)

        if inp.output_format == "json":
            if obj is None:
                raise RunnerError("bad_output", "Mock 응답이 JSON 객체가 아닙니다.", raw=text)
            if inp.output_schema:
                problems = validate_instance(obj, inp.output_schema)
                if problems:
                    raise RunnerError("bad_output", "Mock 응답이 output_schema 와 맞지 않습니다: " + "; ".join(problems), raw=text)
            text = json.dumps(obj, ensure_ascii=False)

        return RunnerOutput(
            text=text,
            json_=obj if inp.output_format == "json" else None,
            usage=Usage(input_tokens=len(inp.prompt) // 4, output_tokens=len(text) // 4, cost_usd=0.0),
            duration_ms=int((time.perf_counter() - started) * 1000),
            raw={"mock": True, "iteration": inp.iteration, "reply": item},
        )

    async def health(self) -> RunnerHealth:
        return RunnerHealth(available=True, message="항상 사용 가능 (테스트용)", version="mock-1")

    async def version(self) -> str:
        return "mock-1"

    def deterministic(self, params: dict[str, Any]) -> bool:
        return True  # scripted replies

    async def fingerprint(self, model: str) -> dict[str, Any]:
        return {"version": "mock-1"}
