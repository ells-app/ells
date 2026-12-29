"""Phase 27b: the practice button of the example teams never calls anything but the mock runner."""

import time

import pytest

from agentloom.practice import UNSUPPORTED
from agentloom.runners.base import RunnerError


class Forbidden:
    """Stands for every AI that uses an account or money: being asked at all fails the test."""

    def __init__(self, name: str, asked: list[str]):
        self.name, self.asked = name, asked

    async def run(self, inp):
        self.asked.append(self.name)
        raise RunnerError("unavailable", "not allowed here")

    async def version(self) -> str:
        return "none"

    def deterministic(self, params) -> bool:
        return True

    async def fingerprint(self, model: str) -> dict:
        return {}


@pytest.mark.parametrize("language", ["ko", "en"])
def test_every_practicable_example_runs_to_the_end_on_the_mock_runner_only(client, monkeypatch, language):
    monkeypatch.setenv("ELLS_LANG", language)
    registry = client.app.state.services.registry
    asked: list[str] = []
    for name in ("claude_code", "codex", "gemini_cli", "ollama", "api"):
        registry.register(Forbidden(name, asked))
    teams = [t for t in client.get("/templates").json()
             if t["graph"]["nodes"] and not any(n["type"] in UNSUPPORTED for n in t["graph"]["nodes"])]
    assert len(teams) >= 9
    for team in teams:
        made = client.post(f"/templates/{team['id']}/practice")
        assert made.status_code == 201, (team["id"], made.text)
        for _ in range(1500):
            run = client.get(f"/runs/{made.json()['id']}").json()
            if run["status"] in ("completed", "failed", "cancelled", "paused_budget", "waiting_human"):
                break
            time.sleep(0.02)
        assert run["status"] == "completed", (team["id"], run.get("error"))
        assert {n["runner"] for n in run["node_runs"] if n["runner"]} <= {"mock"}, team["id"]
    assert asked == []


def test_a_team_that_runs_other_programs_has_no_practice(client):
    assert client.post("/templates/distill-train-eval/practice").status_code == 404
    assert client.post("/templates/blank/practice").status_code == 404
    assert client.post("/templates/nothing/practice").status_code == 404
