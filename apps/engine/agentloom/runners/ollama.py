"""Ollama runner: POST /api/chat (non-streaming)."""

import os
import time
from typing import Any

import httpx

from ..graph.josa import josa
from .base import RunnerError, RunnerHealth, RunnerInput, RunnerOutput, Usage
from .json_output import extract_first_json_object, validate_instance
from .ollama_models import DEFAULT_OLLAMA_URL

# params forwarded to Ollama's `options` as they are
_PASSTHROUGH_OPTIONS = ("temperature", "seed", "top_p", "top_k", "num_predict", "num_ctx", "repeat_penalty")


MIB = 1024 * 1024
MODEL_OVERHEAD = 1.1  # the weights are most of what a loaded model needs; the context cache and buffers add about this much


class OllamaRunner:
    name = "ollama"
    local = True  # runs on this PC: the scheduler counts its memory against the budget (Phase 6)

    def __init__(self, base_url: str | None = None, transport: httpx.AsyncBaseTransport | None = None):
        self.base_url = base_url or os.environ.get("OLLAMA_URL", DEFAULT_OLLAMA_URL)
        self.transport = transport
        self._version: str | None = None

    def _client(self, timeout: float) -> httpx.AsyncClient:
        return httpx.AsyncClient(base_url=self.base_url, transport=self.transport, timeout=timeout)

    async def run(self, inp: RunnerInput) -> RunnerOutput:
        if not inp.model.strip():
            raise RunnerError("other", "Ollama 노드에 모델이 지정되지 않았습니다.")
        messages: list[dict[str, str]] = []
        if inp.system.strip():
            messages.append({"role": "system", "content": inp.system})
        messages.append({"role": "user", "content": inp.prompt})
        body: dict[str, Any] = {
            "model": inp.model,
            "messages": messages,
            "stream": False,
            "options": {k: inp.params[k] for k in _PASSTHROUGH_OPTIONS if inp.params.get(k) is not None},
        }
        if inp.params.get("think") is not None:
            body["think"] = bool(inp.params["think"])  # models that can reason: false answers directly (a top-level field, not an option)
        if inp.output_format == "json":
            body["format"] = inp.output_schema or "json"  # a schema makes Ollama constrain the output

        started = time.perf_counter()
        try:
            async with self._client(float(inp.timeout_s)) as client:
                res = await client.post("/api/chat", json=body)
        except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
            raise RunnerError("unavailable", f"Ollama({self.base_url})에 연결할 수 없습니다. 실행 중인지 확인하세요.") from exc
        except httpx.TimeoutException as exc:
            raise RunnerError("timeout", f"Ollama 응답이 {inp.timeout_s}초 안에 오지 않았습니다.") from exc
        except httpx.HTTPError as exc:
            raise RunnerError("other", f"Ollama 통신 오류: {type(exc).__name__}: {exc}") from exc

        if res.status_code == 404:
            raise RunnerError("unavailable", f"Ollama에 {josa(inp.model, '이/가')} 없습니다. `ollama pull {inp.model}` 로 받으세요.", raw=res.text)
        if res.status_code >= 400:
            raise RunnerError("other", f"Ollama 오류 {res.status_code}: {res.text[:300]}", raw=res.text)
        try:
            data = res.json()
            text = str(data["message"]["content"])
        except (ValueError, KeyError, TypeError) as exc:
            raise RunnerError("other", "Ollama 응답 형식을 해석할 수 없습니다.", raw=res.text) from exc

        usage = Usage(
            input_tokens=int(data.get("prompt_eval_count") or 0),
            output_tokens=int(data.get("eval_count") or 0),
            cost_usd=0.0,  # local compute
        )
        obj: dict[str, Any] | None = None
        if inp.output_format == "json":
            obj = extract_first_json_object(text)
            if obj is None:
                raise RunnerError("bad_output", "Ollama 응답에서 JSON 객체를 찾지 못했습니다.", raw=data)
            if inp.output_schema:
                problems = validate_instance(obj, inp.output_schema)
                if problems:
                    raise RunnerError("bad_output", "응답이 output_schema 와 맞지 않습니다: " + "; ".join(problems), raw=data)
        return RunnerOutput(
            text=text,
            json_=obj,
            usage=usage,
            duration_ms=int((time.perf_counter() - started) * 1000),
            raw=data,
        )

    async def health(self) -> RunnerHealth:
        try:
            async with self._client(3.0) as client:
                res = await client.get("/api/tags")
                res.raise_for_status()
                count = len(res.json().get("models", []))
        except (httpx.HTTPError, ValueError) as exc:
            return RunnerHealth(available=False, message=f"Ollama({self.base_url})에 연결할 수 없습니다 ({type(exc).__name__})")
        return RunnerHealth(available=True, message=f"설치된 모델 {count}개", version=await self.version())

    async def model_size_mb(self, model: str) -> int:
        """Memory the model needs: the size Ollama reports while it is loaded, else the installed size plus some overhead
        (`/api/tags`). 0 when Ollama does not know the model (the call itself will then fail with a clear message)."""
        try:
            async with self._client(3.0) as client:
                loaded = (await client.get("/api/ps")).json().get("models", [])
                for m in loaded:
                    if model in (m.get("name"), m.get("model")):
                        return int((m.get("size") or 0) / MIB)
                for m in (await client.get("/api/tags")).json().get("models", []):
                    if model in (m.get("name"), m.get("model")):
                        return int((m.get("size") or 0) * MODEL_OVERHEAD / MIB)
        except (httpx.HTTPError, ValueError):
            pass
        return 0

    async def unload(self, model: str) -> None:
        """Takes the model out of memory now (`keep_alive: 0`) so the next, different model has room."""
        try:
            async with self._client(10.0) as client:
                await client.post("/api/generate", json={"model": model, "keep_alive": 0})
        except httpx.HTTPError:
            pass  # best effort: Ollama unloads idle models by itself after a few minutes

    def deterministic(self, params: dict[str, Any]) -> bool:
        seed, temp = params.get("seed"), params.get("temperature")
        return seed is not None or (isinstance(temp, (int, float)) and temp == 0)

    async def fingerprint(self, model: str) -> dict[str, Any]:
        """Runner version plus the digest of the model as installed now (a re-pulled tag gets a new digest)."""
        info: dict[str, Any] = {"version": await self.version(), "model": model, "digest": None}
        try:
            async with self._client(3.0) as client:
                res = await client.get("/api/tags")
                for m in res.json().get("models", []):
                    if m.get("name") == model or m.get("model") == model:
                        info["digest"] = m.get("digest")
        except (httpx.HTTPError, ValueError):
            pass
        return info

    async def version(self) -> str:
        if self._version is None:
            try:
                async with self._client(3.0) as client:
                    res = await client.get("/api/version")
                    self._version = str(res.json().get("version", "unknown"))
            except (httpx.HTTPError, ValueError):
                return "unknown"  # do not cache a failure
        return self._version
