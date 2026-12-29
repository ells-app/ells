"""Lists the models installed in the local Ollama (`GET /api/tags`). Failure is a normal answer, not an error."""

import httpx

from ..graph.schema import OllamaModels

DEFAULT_OLLAMA_URL = "http://localhost:11434"


async def list_ollama_models(
    base_url: str = DEFAULT_OLLAMA_URL,
    transport: httpx.AsyncBaseTransport | None = None,
    timeout_s: float = 2.0,
) -> OllamaModels:
    try:
        async with httpx.AsyncClient(base_url=base_url, transport=transport, timeout=timeout_s) as client:
            res = await client.get("/api/tags")
            res.raise_for_status()
            data = res.json()
        names = sorted(str(m["name"]) for m in data.get("models", []) if isinstance(m, dict) and "name" in m)
        return OllamaModels(available=True, models=names)
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        return OllamaModels(
            available=False,
            error=f"Ollama({base_url})에 연결할 수 없습니다: {type(exc).__name__}. Ollama 가 실행 중인지 확인하세요.",
        )
