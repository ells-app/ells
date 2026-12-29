"""Real-model smoke tests. Excluded from the default run; start them on purpose:

    uv run pytest -m live -k ollama        (needs Ollama with at least one model)
    uv run pytest -m live -k claude_code   (one real call through the Claude Code subscription)
"""

import pytest

from agentloom.runners.base import RunnerInput
from agentloom.runners.claude_code import ClaudeCodeRunner
from agentloom.runners.ollama import OllamaRunner
from agentloom.runners.ollama_models import list_ollama_models

pytestmark = pytest.mark.live


async def test_ollama_one_call_with_an_installed_model(tmp_path):
    info = await list_ollama_models("http://localhost:11434", None)
    if not info.available or not info.models:
        pytest.skip("Ollama is not running or has no model installed")
    # a tiny model keeps this quick; otherwise the first installed one
    model = next((m for m in info.models if "0.6b" in m), info.models[0])
    runner = OllamaRunner()
    health = await runner.health()
    assert health.available, health.message
    out = await runner.run(
        RunnerInput(model=model, system="Answer in one short sentence.", prompt="Say hi.", workdir=tmp_path,
                    params={"temperature": 0, "seed": 1, "num_predict": 256}, timeout_s=300)
    )
    print(f"\n[ollama:{model}] {out.text!r} tokens={out.usage.input_tokens}/{out.usage.output_tokens} {out.duration_ms}ms")
    assert out.text.strip() or out.raw  # reasoning models may spend a small budget on thinking
    assert out.usage.output_tokens > 0


async def test_claude_code_say_hi_once(tmp_path):
    runner = ClaudeCodeRunner()
    health = await runner.health()
    if not health.available:
        pytest.skip(health.message)
    out = await runner.run(
        RunnerInput(model="haiku", system="Reply with one short word.", prompt="say hi", workdir=tmp_path, timeout_s=180)
    )
    print(f"\n[claude_code] {out.text!r} tokens={out.usage.input_tokens}/{out.usage.output_tokens} cost={out.usage.cost_usd}")
    assert out.text.strip()
    assert out.usage.output_tokens > 0
