"""The helper AI: the one that writes drafts, role texts and edits from a sentence (Phase 19).

The person picks it in the settings; "" means the first connected one. A picked one that is not connected is not
replaced by another: that would spend a different account without being asked.
"""

from pydantic import BaseModel

from .runners.base import RunnerRegistry
from .settings import DEFAULT_MODELS, Settings

ORDER = ("claude_code", "codex", "gemini_cli", "api")  # subscriptions first: an API key is billed per call
API_MODELS = {"anthropic": "anthropic/claude-sonnet-5-6", "openai": "openai/gpt-4o", "gemini": "gemini/gemini-2.5-flash"}


class Helper(BaseModel):
    ready: bool
    runner: str | None = None  # the one that would be asked (or the picked one that is not connected)
    model: str = ""
    provider: str | None = None  # api: whose key is used


async def pick_helper(settings: Settings, registry: RunnerRegistry) -> Helper:
    wanted = settings.helper_ai
    for name in (wanted,) if wanted else ORDER:
        if name not in registry.names():
            continue
        health = await registry.get(name).health()
        if not health.available:
            continue
        if name == "api":
            provider = next((p for p, ok in (health.providers or {}).items() if ok), None)
            if provider is None:
                continue
            return Helper(ready=True, runner=name, model=API_MODELS[provider], provider=provider)
        model = settings.default_models.get(name) or DEFAULT_MODELS.get(name, "")
        return Helper(ready=True, runner=name, model=model)
    return Helper(ready=False, runner=wanted or None)
