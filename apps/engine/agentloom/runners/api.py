"""API runner (Phase 7a): Anthropic, OpenAI and Gemini through LiteLLM, with keys from the environment (`.env`).

The model is written `provider/model` (LiteLLM style): `anthropic/claude-sonnet-4-5`, `openai/gpt-4o`,
`gemini/gemini-2.5-flash`. A provider without a key counts as unavailable; the palette shows it disabled.
Keys never leave the process: they are read from the environment when a call is made and are not logged or stored.
"""

import asyncio
import os
import time
from collections.abc import Awaitable, Callable, Mapping
from importlib import metadata
from typing import Any

from ..keys import PROVIDERS, KeyStore
from .base import RunnerError, RunnerHealth, RunnerInput, RunnerOutput, Usage
from .json_output import extract_first_json_object, validate_instance

PROVIDER_KEYS = PROVIDERS  # provider prefix -> variables that hold its key (the first one that is set is used)
_PASSTHROUGH = ("temperature", "top_p", "seed", "max_tokens")

Completion = Callable[..., Awaitable[Any]]


def _litellm() -> Any:
    # No network at import: LiteLLM would otherwise download its price table, and the engine stays local-first.
    os.environ.setdefault("LITELLM_LOCAL_MODEL_COST_MAP", "True")
    os.environ.setdefault("LITELLM_LOG", "ERROR")
    import litellm

    litellm.suppress_debug_info = True
    return litellm


class ApiRunner:
    name = "api"
    local = False

    def __init__(self, completion: Completion | None = None, env: Mapping[str, str] | None = None):
        self._completion = completion  # tests inject a fake `acompletion`
        self._env = env

    def _environ(self) -> Mapping[str, str]:
        return self._env if self._env is not None else KeyStore()

    def providers(self) -> dict[str, bool]:
        env = self._environ()
        return {p: any(env.get(k, "").strip() for k in keys) for p, keys in PROVIDER_KEYS.items()}

    def _key_for(self, model: str) -> str | None:
        provider = model.split("/", 1)[0] if "/" in model else ""
        env = self._environ()
        for k in PROVIDER_KEYS.get(provider, ()):
            if env.get(k, "").strip():
                return env[k].strip()
        return None

    async def run(self, inp: RunnerInput) -> RunnerOutput:
        model = inp.model.strip()
        if "/" not in model or model.split("/", 1)[0] not in PROVIDER_KEYS:
            raise RunnerError("other", f"api 노드의 모델은 '제공자/모델' 형식이어야 합니다 (제공자: {', '.join(PROVIDER_KEYS)}). 받은 값: '{model}'")
        key = self._key_for(model)
        if key is None:
            provider = model.split("/", 1)[0]
            raise RunnerError("unavailable", f"{provider} API 키가 없습니다. .env 에 {PROVIDER_KEYS[provider][0]} 를 넣으세요.")
        messages: list[dict[str, str]] = []
        system = inp.system
        if inp.output_format == "json":
            system = (system + "\n\n" if system.strip() else "") + "Reply with a single JSON object and nothing else."
            if inp.output_schema:
                system += f" It must match this JSON Schema: {inp.output_schema}"
        if system.strip():
            messages.append({"role": "system", "content": system})
        messages.append({"role": "user", "content": inp.prompt})
        kwargs: dict[str, Any] = {k: inp.params[k] for k in _PASSTHROUGH if inp.params.get(k) is not None}
        completion = self._completion
        if completion is None:
            completion = (await asyncio.to_thread(_litellm)).acompletion
        started = time.perf_counter()
        resp = None
        for use_json_mode in ((True, False) if inp.output_format == "json" else (False,)):
            extra = {"response_format": {"type": "json_object"}} if use_json_mode else {}
            try:
                resp = await completion(model=model, messages=messages, api_key=key, timeout=inp.timeout_s, **kwargs, **extra)
                break
            except Exception as exc:  # LiteLLM raises OpenAI-style exception classes; classify by name
                err = _classify(exc)
                if err.kind == "other" and use_json_mode and "response_format" in str(exc).lower():
                    continue  # this model has no JSON mode: ask again without it
                raise err from exc
        assert resp is not None
        try:
            text = str(resp.choices[0].message.content or "")
        except (AttributeError, IndexError, KeyError, TypeError) as exc:
            raise RunnerError("other", "API 응답 형식을 해석할 수 없습니다.", raw=_raw(resp)) from exc
        usage_obj = getattr(resp, "usage", None)
        cost = await _cost(resp, self._completion is not None)
        usage = Usage(input_tokens=int(getattr(usage_obj, "prompt_tokens", 0) or 0),
                      output_tokens=int(getattr(usage_obj, "completion_tokens", 0) or 0), cost_usd=cost)
        obj: dict[str, Any] | None = None
        if inp.output_format == "json":
            obj = extract_first_json_object(text)
            if obj is None:
                raise RunnerError("bad_output", "API 응답에서 JSON 객체를 찾지 못했습니다.", raw=_raw(resp))
            if inp.output_schema:
                problems = validate_instance(obj, inp.output_schema)
                if problems:
                    raise RunnerError("bad_output", "API 응답이 output_schema 와 맞지 않습니다: " + "; ".join(problems), raw=_raw(resp))
        return RunnerOutput(text=text, json_=obj, usage=usage, duration_ms=int((time.perf_counter() - started) * 1000), raw=_raw(resp))

    async def health(self) -> RunnerHealth:
        have = self.providers()
        usable = [p for p, ok in have.items() if ok]
        if not usable:
            return RunnerHealth(available=False, message="API 키가 없습니다 (.env 에 ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY 중 하나).",
                                version=self._version(), providers=have)
        return RunnerHealth(available=True, message="키가 있는 제공자: " + ", ".join(usable), version=self._version(), providers=have)

    def _version(self) -> str | None:
        try:
            return "litellm " + metadata.version("litellm")
        except metadata.PackageNotFoundError:
            return None

    async def version(self) -> str:
        return self._version() or "litellm"

    def deterministic(self, params: dict[str, Any]) -> bool:
        return params.get("temperature") == 0 or params.get("seed") is not None

    async def fingerprint(self, model: str) -> dict[str, Any]:
        return {"version": self._version(), "model": model}


def _raw(resp: Any) -> Any:
    fn = getattr(resp, "model_dump", None)
    if callable(fn):
        try:
            return fn()
        except Exception:
            pass
    return str(resp)[:4000]


async def _cost(resp: Any, injected: bool) -> float | None:
    if injected:
        hidden = getattr(resp, "_hidden_params", None)
        value = hidden.get("response_cost") if isinstance(hidden, dict) else None
        return float(value) if isinstance(value, (int, float)) else None
    try:
        lit = await asyncio.to_thread(_litellm)
        value = lit.completion_cost(completion_response=resp)
        return float(value) if value is not None else None
    except Exception:
        return None  # a model missing from the price table: unknown, not zero


def _classify(exc: Exception) -> RunnerError:
    name = type(exc).__name__
    text = str(exc)
    if name == "RateLimitError" or "rate limit" in text.lower() or "usage limit" in text.lower():
        return RunnerError("rate_limited", f"API 사용량 한도에 걸렸습니다: {text[:300]}", raw=text)
    if name in ("Timeout", "APITimeoutError", "TimeoutError") or isinstance(exc, asyncio.TimeoutError):
        return RunnerError("timeout", "API 응답이 제한 시간 안에 오지 않았습니다.", raw=text)
    if name in ("AuthenticationError", "PermissionDeniedError", "NotFoundError", "APIConnectionError", "ServiceUnavailableError", "InternalServerError"):
        return RunnerError("unavailable", f"API 호출을 할 수 없습니다 ({name}): {text[:300]}", raw=text)
    return RunnerError("other", f"API 오류 ({name}): {text[:300]}", raw=text)
