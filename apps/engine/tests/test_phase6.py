"""Phase 6: the resource-aware scheduler (memory budget, concurrency), usage-limit waiting, resource probes, settings."""

import asyncio
import json
import os
import stat
import sys
import time
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from test_phase3 import engine, wait_for
from test_runs import events_of, runs_of, wait

from agentloom.runners.base import RunnerError, RunnerHealth, RunnerRegistry
from agentloom.runners.mock import MockRunner
from agentloom.runners.ollama import OllamaRunner
from agentloom.runtime.clock import ManualClock
from agentloom.runtime.quota import parse_reset_time
from agentloom.runtime.resources import NvidiaSmiProbe, OllamaPsProbe, ProbeReading, ResourceGate
from agentloom.settings import Settings, SettingsStore
from conftest import edge, graph, session

NOW = datetime(2026, 3, 1, 12, 0, tzinfo=timezone.utc)


class FixedProbe:
    """A made-up resource reading (the tests never look at the real GPU)."""

    name = "manual"

    def __init__(self, total_mb: int | None = 10000, used_mb: int | None = None):
        self.total_mb, self.used_mb = total_mb, used_mb

    async def read(self) -> ProbeReading:
        return ProbeReading(name=self.name, available=self.total_mb is not None, total_mb=self.total_mb, used_mb=self.used_mb)


class FakeLocal(MockRunner):
    """Stands for Ollama: local, with made-up model sizes; remembers how many calls overlapped and which models were unloaded."""

    name = "ollama"
    local = True

    def __init__(self, sizes: dict[str, int], delay: float = 0.25) -> None:
        self.sizes, self.delay = sizes, delay
        self.inflight = 0
        self.peak = 0
        self.order: list[tuple[str, str]] = []
        self.unloaded: list[str] = []

    async def model_size_mb(self, model: str) -> int:
        return self.sizes.get(model, 0)

    async def unload(self, model: str) -> None:
        self.unloaded.append(model)

    async def run(self, inp):
        self.inflight += 1
        self.peak = max(self.peak, self.inflight)
        self.order.append(("start", inp.model))
        await asyncio.sleep(self.delay)
        self.order.append(("end", inp.model))
        self.inflight -= 1
        return await super().run(inp)


def one_node(model: str, **cfg) -> dict:
    return graph([session("n", runner="ollama", model=model, **cfg)], [])


def registry_of(*runners) -> RunnerRegistry:
    reg = RunnerRegistry()
    for r in runners:
        reg.register(r)
    return reg


# ------------------------------------------------------------------------------- the gate (admission)


async def test_two_local_models_over_the_budget_run_one_after_the_other_and_the_first_is_unloaded(tmp_path):
    settings = SettingsStore(tmp_path)
    gate = ResourceGate(settings, [FixedProbe(10000)])  # budget = 90% = 9000 MB
    runner = FakeLocal({"big-a": 6000, "big-b": 6000})
    first = await gate.acquire(runner, "big-a", run_id="r1", node_id="n")
    waits: list[str] = []
    second = asyncio.create_task(gate.acquire(runner, "big-b", run_id="r2", node_id="n", on_wait=waits.append))
    await asyncio.sleep(0.05)
    assert not second.done() and gate.active_count == 1  # 6000 + 6000 > 9000: it waits
    assert waits and "예산" in waits[0]
    await gate.release(first)
    lease = await asyncio.wait_for(second, 1)
    assert gate.active_count == 1 and runner.unloaded == ["big-a"]  # the model nobody uses was taken out of memory
    await gate.release(lease)


async def test_models_that_fit_together_run_together_and_a_shared_model_counts_once(tmp_path):
    gate = ResourceGate(SettingsStore(tmp_path), [FixedProbe(10000)])
    runner = FakeLocal({"s-a": 3000, "s-b": 4000, "big": 8000})
    a = await gate.acquire(runner, "s-a", run_id="r1", node_id="n")
    b = await asyncio.wait_for(gate.acquire(runner, "s-b", run_id="r2", node_id="n"), 1)  # 3000 + 4000 <= 9000
    assert gate.active_count == 2 and runner.unloaded == []  # both in use: nothing to unload
    await gate.release(b)
    # the concurrency limit (2) is free again, and the same model twice costs its size once
    c = await asyncio.wait_for(gate.acquire(runner, "s-a", run_id="r3", node_id="n"), 1)
    assert gate.active_count == 2
    await gate.release(a)
    await gate.release(c)
    big = await asyncio.wait_for(gate.acquire(runner, "big", run_id="r4", node_id="n"), 1)  # 8000 fits alone
    await gate.release(big)


async def test_a_model_bigger_than_the_budget_still_runs_but_alone_among_local_models(tmp_path):
    gate = ResourceGate(SettingsStore(tmp_path), [FixedProbe(10000)])
    runner = FakeLocal({"huge": 12000, "tiny": 100})
    huge = await asyncio.wait_for(gate.acquire(runner, "huge", run_id="r1", node_id="n"), 1)
    tiny = asyncio.create_task(gate.acquire(runner, "tiny", run_id="r2", node_id="n"))
    await asyncio.sleep(0.05)
    assert not tiny.done()
    await gate.release(huge)
    await gate.release(await asyncio.wait_for(tiny, 1))


async def test_at_most_max_concurrent_calls_run_at_once_whatever_the_runner(tmp_path):
    settings = SettingsStore(tmp_path)
    settings.put(Settings(max_concurrent=2))
    gate = ResourceGate(settings, [FixedProbe(None)])  # no memory information at all: only the count limits
    remote = MockRunner()
    a = await gate.acquire(remote, "", run_id="r1", node_id="n")
    b = await gate.acquire(remote, "", run_id="r2", node_id="n")
    c = asyncio.create_task(gate.acquire(remote, "", run_id="r3", node_id="n"))
    await asyncio.sleep(0.05)
    assert not c.done() and gate.active_count == 2
    snap = await gate.snapshot()
    assert snap.waiting == 1 and len(snap.active) == 2 and snap.max_concurrent == 2
    await gate.release(a)
    lease = await asyncio.wait_for(c, 1)
    settings.put(Settings(max_concurrent=3))
    d = await asyncio.wait_for(gate.acquire(remote, "", run_id="r4", node_id="n"), 1)  # the new limit applies at once
    for x in (b, lease, d):
        await gate.release(x)


async def test_a_waiting_call_that_is_cancelled_leaves_no_trace(tmp_path):
    gate = ResourceGate(SettingsStore(tmp_path), [FixedProbe(None)])
    remote = MockRunner()
    leases = [await gate.acquire(remote, "", run_id=f"r{i}", node_id="n") for i in range(2)]
    waiting = asyncio.create_task(gate.acquire(remote, "", run_id="r9", node_id="n"))
    await asyncio.sleep(0.05)
    waiting.cancel()
    with pytest.raises(asyncio.CancelledError):
        await waiting
    assert (await gate.snapshot()).waiting == 0
    await gate.release(leases[0])
    again = await asyncio.wait_for(gate.acquire(remote, "", run_id="r10", node_id="n"), 1)
    assert gate.active_count == 2
    await gate.release(again)
    await gate.release(leases[1])


# ------------------------------------------------------------------------------- the gate inside real runs


def start_two(c, gid):
    return [c.post("/runs", json={"graph_id": gid}).json()["id"] for _ in range(2)]


def test_two_runs_with_local_models_over_the_budget_are_placed_one_after_the_other(tmp_path):
    runner = FakeLocal({"model-a": 6000, "model-b": 6000})
    with engine(tmp_path, registry=registry_of(runner), probes=[FixedProbe(10000)]) as c:
        ga = c.post("/graphs", json=one_node("model-a")).json()["id"]
        gb = c.post("/graphs", json=one_node("model-b")).json()["id"]
        ids = [c.post("/runs", json={"graph_id": g}).json()["id"] for g in (ga, gb)]
        done = [wait(c, i) for i in ids]
        events = [events_of(c, i) for i in ids]
    assert [d["status"] for d in done] == ["completed", "completed"]
    assert runner.peak == 1  # never both at once
    assert [k for k, _ in runner.order] == ["start", "end", "start", "end"]
    waited = [e for ev in events for e in ev if e["type"] == "node_waiting"]
    assert len(waited) == 1 and "메모리 예산" in waited[0]["reason"]
    assert runner.unloaded == [runner.order[0][1]]  # the first model went out of memory for the second


def test_two_runs_with_models_that_fit_run_at_the_same_time(tmp_path):
    runner = FakeLocal({"model-a": 3000, "model-b": 3000})
    with engine(tmp_path, registry=registry_of(runner), probes=[FixedProbe(10000)]) as c:
        ga = c.post("/graphs", json=one_node("model-a")).json()["id"]
        gb = c.post("/graphs", json=one_node("model-b")).json()["id"]
        ids = [c.post("/runs", json={"graph_id": g}).json()["id"] for g in (ga, gb)]
        done = [wait(c, i) for i in ids]
        started = [e for e in events_of(c, ids[0]) if e["type"] == "node_started"]
    assert [d["status"] for d in done] == ["completed", "completed"]
    assert runner.peak == 2
    assert started[0]["local"] is True and started[0]["size_mb"] == 3000  # the canvas shows the model size


def test_the_concurrency_limit_from_the_settings_applies_to_runs(tmp_path):
    runner = FakeLocal({"m": 100})
    with engine(tmp_path, registry=registry_of(runner), probes=[FixedProbe(10000)]) as c:
        assert c.put("/settings", json={"max_concurrent": 1}).status_code == 200
        g = c.post("/graphs", json=one_node("m")).json()["id"]
        ids = [c.post("/runs", json={"graph_id": g}).json()["id"] for _ in range(3)]
        assert [wait(c, i)["status"] for i in ids] == ["completed"] * 3
    assert runner.peak == 1


# ------------------------------------------------------------------------------- usage limits


class Limited(MockRunner):
    """Answers, but the `fail_on`-th call (1-based) hits a usage limit, `times` times in a row."""

    name = "mock"

    def __init__(self, fail_on: int = 3, message: str = "usage limit reached, try again in 10 minutes", times: int = 1,
                 healthy_after_checks: int = 0) -> None:
        self.fail_on, self.message, self.times = fail_on, message, times
        self.calls = 0
        self.failures = 0
        self.checks = 0
        self.healthy_after_checks = healthy_after_checks

    async def run(self, inp):
        self.calls += 1
        if self.calls >= self.fail_on and self.failures < self.times:
            self.failures += 1
            raise RunnerError("rate_limited", self.message, raw={"error": self.message})
        return await super().run(inp)

    async def health(self):
        self.checks += 1
        return RunnerHealth(available=self.checks > self.healthy_after_checks, message="still limited")


def advance(c, clock: ManualClock, seconds: float) -> None:
    async def go():
        clock.advance(seconds)
        await asyncio.sleep(0.05)

    c.portal.call(go)


def chain4() -> dict:
    nodes = [session("n0", input_template="start", params={"mock_responses": ["r0"]})]
    edges = []
    for i in range(1, 4):
        nodes.append(session(f"n{i}", input_template="{{inputs.p}}", params={"mock_responses": [f"r{i}"]}))
        edges.append(edge(f"e{i}", f"n{i-1}", f"n{i}", **{"as": "p"}))
    return graph(nodes, edges)


def test_a_usage_limit_on_the_third_call_waits_and_goes_on_by_itself_when_the_time_has_come(tmp_path):
    runner, clock = Limited(fail_on=3), ManualClock(NOW)
    with engine(tmp_path, registry=registry_of(runner), clock=clock) as c:
        gid = c.post("/graphs", json=chain4()).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        d = wait_for(c, run_id, lambda x: x["status"] == "waiting_quota")
        assert runner.calls == 3 and d["resume_at"].startswith("2026-03-01T12:10:30")  # the message said 10 minutes (+30 s)
        assert "사용량 한도" in d["paused_reason"]
        assert any(cp["reason"] == "quota" for cp in d["checkpoints"])  # the state was saved before waiting
        failed = runs_of(d, "n2")[0]
        assert failed["status"] == "failed" and failed["retry_reason"] == "rate_limited"  # the failed call is on record too
        advance(c, clock, 300)  # 5 minutes: not yet
        assert c.get(f"/runs/{run_id}").json()["status"] == "waiting_quota" and runner.calls == 3
        advance(c, clock, 400)  # past the time
        d = wait(c, run_id)
        events = events_of(c, run_id)
    assert d["status"] == "completed" and runner.calls == 5 and d["resume_at"] is None
    assert [n["status"] for n in runs_of(d, "n2")] == ["failed", "completed"]
    assert runs_of(d, "n3")[0]["status"] == "completed"
    kinds = [e["type"] for e in events]
    assert kinds.count("waiting_quota") == 1 and kinds.count("quota_resumed") == 1
    assert kinds.index("waiting_quota") < kinds.index("quota_resumed") < kinds.index("run_finished")


def test_without_a_time_in_the_message_the_runner_is_checked_every_retry_interval(tmp_path):
    runner = Limited(fail_on=2, message="429 too many requests", healthy_after_checks=1)  # healthy from the 2nd check on
    clock = ManualClock(NOW)
    with engine(tmp_path, registry=registry_of(runner), clock=clock) as c:
        c.put("/settings", json={"quota_retry_minutes": 15})
        gid = c.post("/graphs", json=chain4()).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        d = wait_for(c, run_id, lambda x: x["status"] == "waiting_quota")
        assert d["resume_at"].startswith("2026-03-01T12:15:00")
        advance(c, clock, 15 * 60)  # first check: still limited, so wait another interval
        d = wait_for(c, run_id, lambda x: x["resume_at"] and x["resume_at"].startswith("2026-03-01T12:30:00"))
        assert d["status"] == "waiting_quota" and runner.checks == 1
        advance(c, clock, 15 * 60)  # second check: available, the call is made again
        d = wait(c, run_id)
    assert d["status"] == "completed" and runner.checks == 2 and runner.calls == 5


def test_a_limit_that_is_hit_again_after_waking_waits_again(tmp_path):
    runner = Limited(fail_on=1, message="usage limit reached, try again in 5 minutes", times=2)
    clock = ManualClock(NOW)
    with engine(tmp_path, registry=registry_of(runner), clock=clock) as c:
        gid = c.post("/graphs", json=chain4()).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        wait_for(c, run_id, lambda x: x["status"] == "waiting_quota")
        advance(c, clock, 400)
        wait_for(c, run_id, lambda x: runner.failures == 2 and x["status"] == "waiting_quota" and x["resume_at"] > "2026-03-01T12:11")
        advance(c, clock, 400)
        d = wait(c, run_id)
    assert d["status"] == "completed" and [n["status"] for n in runs_of(d, "n0")] == ["failed", "failed", "completed"]


def test_cancelling_a_run_that_waits_for_the_limit_ends_it(tmp_path):
    runner, clock = Limited(fail_on=1, times=99), ManualClock(NOW)
    with engine(tmp_path, registry=registry_of(runner), clock=clock) as c:
        gid = c.post("/graphs", json=chain4()).json()["id"]
        run_id = c.post("/runs", json={"graph_id": gid}).json()["id"]
        wait_for(c, run_id, lambda x: x["status"] == "waiting_quota")
        assert c.post(f"/runs/{run_id}/cancel").status_code == 200
        d = wait(c, run_id)
    assert d["status"] == "cancelled"


def test_an_engine_stop_while_waiting_for_the_limit_leaves_a_run_that_can_be_resumed(tmp_path):
    clock = ManualClock(NOW)
    with engine(tmp_path, registry=registry_of(Limited(fail_on=3)), clock=clock) as c1:
        gid = c1.post("/graphs", json=chain4()).json()["id"]
        run_id = c1.post("/runs", json={"graph_id": gid}).json()["id"]
        wait_for(c1, run_id, lambda x: x["status"] == "waiting_quota")
    runner = Limited(fail_on=99)
    with engine(tmp_path, registry=registry_of(runner), clock=ManualClock(NOW)) as c2:
        d = c2.get(f"/runs/{run_id}").json()
        assert d["status"] == "interrupted" and d["resumable"] and d["resume_at"] is None
        assert c2.post(f"/runs/{run_id}/resume").status_code in (200, 202)
        d = wait(c2, run_id)
    assert d["status"] == "completed" and runner.calls == 2  # only n2 and n3 ran again; n0 and n1 were reused


def test_reading_the_time_a_limit_lifts_out_of_the_message():
    t = lambda s: parse_reset_time(s, NOW)  # noqa: E731
    buffer = timedelta(seconds=30)
    assert t("Claude AI usage limit reached|1772370000") == datetime.fromtimestamp(1772370000, tz=timezone.utc) + buffer
    assert t("try again in 5 minutes") == NOW + timedelta(minutes=5) + buffer
    assert t("rate limited, retry after 90 seconds") == NOW + timedelta(seconds=90) + buffer
    assert t("limit reached, retry-after: 120") == NOW + timedelta(seconds=120) + buffer
    assert t("resets in 2 hours") == NOW + timedelta(hours=2) + buffer
    assert t("limit until 2026-03-01T15:00:00Z") == datetime(2026, 3, 1, 15, 0, tzinfo=timezone.utc) + buffer
    assert t("5-hour limit reached, resets 3pm") is not None
    local = t("5-hour limit reached ∙ resets 9:40pm").astimezone() - buffer  # a bare clock time is local time, next occurrence
    assert (local.hour, local.minute) == (21, 40) and NOW < local.astimezone(timezone.utc) <= NOW + timedelta(days=1, seconds=1)
    assert t("429 too many requests") is None and t("") is None
    assert t("limit until 2020-01-01T00:00:00Z") is None  # a time in the past tells nothing


# ------------------------------------------------------------------------------- probes and runners


def fake_smi(tmp_path, output: str) -> str:
    if sys.platform == "win32":
        path = tmp_path / "fake-smi.cmd"
        path.write_text(f"@echo {output}\r\n")
    else:
        path = tmp_path / "fake-smi.sh"
        path.write_text(f"#!/bin/sh\necho '{output}'\n")
        path.chmod(path.stat().st_mode | stat.S_IEXEC)
    return str(path)


async def test_the_nvidia_smi_probe_reads_total_and_used_and_reports_when_the_tool_is_missing(tmp_path):
    ok = await NvidiaSmiProbe(fake_smi(tmp_path, "24576, 1024")).read()
    assert ok.available and (ok.total_mb, ok.used_mb) == (24576, 1024)
    gone = await NvidiaSmiProbe("definitely-not-a-real-command-xyz").read()
    assert not gone.available and "nvidia-smi" in gone.message and gone.total_mb is None


def ollama_transport(ps: list[dict], tags: list[dict], posts: list | None = None) -> httpx.MockTransport:
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/api/ps":
            return httpx.Response(200, json={"models": ps})
        if req.url.path == "/api/tags":
            return httpx.Response(200, json={"models": tags})
        if req.url.path == "/api/version":
            return httpx.Response(200, json={"version": "0.0-test"})
        if req.url.path == "/api/generate" and posts is not None:
            posts.append(json.loads(req.content))
            return httpx.Response(200, json={"done": True})
        return httpx.Response(404)

    return httpx.MockTransport(handler)


GIB = 1024**3


async def test_the_ollama_ps_probe_adds_up_the_loaded_models():
    t = ollama_transport([{"name": "qwen3:14b", "size": 11 * GIB, "size_vram": 10 * GIB}, {"name": "tiny", "size": GIB}], [])
    r = await OllamaPsProbe("http://x", t).read()
    assert r.available and r.used_mb == 10 * 1024 + 1024 and [m.name for m in r.models] == ["qwen3:14b", "tiny"]
    down = await OllamaPsProbe("http://x", httpx.MockTransport(lambda req: httpx.Response(500))).read()
    assert not down.available


async def test_ollama_model_size_comes_from_ps_when_loaded_else_from_the_installed_size_and_unload_sets_keep_alive_zero():
    posts: list = []
    t = ollama_transport([{"name": "loaded", "size": 5 * GIB}], [{"name": "loaded", "size": GIB}, {"name": "idle", "size": 4 * GIB}], posts)
    runner = OllamaRunner("http://x", t)
    assert runner.local is True
    assert await runner.model_size_mb("loaded") == 5 * 1024  # what Ollama holds in memory
    assert await runner.model_size_mb("idle") == int(4 * 1024 * 1.1)  # installed size plus overhead
    assert await runner.model_size_mb("unknown") == 0
    await runner.unload("loaded")
    assert posts == [{"model": "loaded", "keep_alive": 0}]


def test_the_resources_endpoint_combines_the_manual_total_with_what_ollama_holds(tmp_path):
    t = ollama_transport([{"name": "qwen3:14b", "size": 9 * GIB, "size_vram": 9 * GIB}], [])
    from agentloom.runtime.resources import ManualProbe  # noqa: PLC0415

    with engine(tmp_path, ollama_url="http://x", ollama_transport=t) as c:
        c.put("/settings", json={"vram_total_mb": 16384, "vram_budget_ratio": 0.5})
        r = c.get("/resources").json()
    assert ManualProbe  # (the default probes include it)
    nvidia = next(p for p in r["probes"] if p["name"] == "nvidia_smi")
    if not nvidia["available"]:  # this PC; with an NVIDIA GPU the total would come from it
        assert r["total_mb"] == 16384 and r["total_source"] == "manual" and r["budget_mb"] == 8192
    assert r["used_mb"] == 9 * 1024 and r["used_source"] == "ollama_ps"
    assert r["loaded"][0]["name"] == "qwen3:14b" and "공유 메모리" in r["note"]
    assert {p["name"] for p in r["probes"]} == {"nvidia_smi", "ollama_ps", "manual"}


def test_an_nvidia_reading_wins_over_the_manual_total_and_used_memory(tmp_path):
    from agentloom.runtime.resources import ManualProbe  # noqa: PLC0415

    class Nvidia(FixedProbe):
        name = "nvidia_smi"

    with engine(tmp_path, probes=[Nvidia(24576, 3000), FixedProbe(16384)]) as c:
        r = c.get("/resources").json()
    assert (r["total_mb"], r["total_source"], r["used_mb"], r["used_source"]) == (24576, "nvidia_smi", 3000, "nvidia_smi")
    assert r["budget_mb"] == int(24576 * 0.9) and ManualProbe


def test_the_resources_endpoint_works_with_no_gpu_tool_and_no_ollama(tmp_path):
    dead = httpx.MockTransport(lambda req: httpx.Response(500))
    with engine(tmp_path, ollama_url="http://x", ollama_transport=dead) as c:
        r = c.get("/resources")
    assert r.status_code == 200 and r.json()["used_mb"] is None and r.json()["total_source"] in ("manual", "nvidia_smi")


# ------------------------------------------------------------------------------- settings


def test_settings_have_defaults_validate_and_survive_an_engine_restart(tmp_path):
    with engine(tmp_path) as c:
        d = c.get("/settings").json()
        assert (d["vram_total_mb"], d["vram_budget_ratio"], d["max_concurrent"], d["quota_retry_minutes"]) == (16384, 0.9, 2, 15)
        assert d["default_models"]["claude_code"] == "sonnet"
        assert c.put("/settings", json={**d, "vram_budget_ratio": 0}).status_code == 422
        assert c.put("/settings", json={**d, "max_concurrent": 0}).status_code == 422
        assert c.put("/settings", json={**d, "quota_retry_minutes": 0}).status_code == 422
        ok = c.put("/settings", json={**d, "max_concurrent": 4, "default_models": {"ollama": "qwen3:14b"}})
        assert ok.status_code == 200
    with engine(tmp_path) as c2:
        again = c2.get("/settings").json()
    assert again["max_concurrent"] == 4 and again["default_models"] == {"ollama": "qwen3:14b"}


def test_a_broken_settings_file_means_the_defaults(tmp_path):
    (tmp_path / "settings.json").write_text("{not json", encoding="utf-8")
    assert SettingsStore(tmp_path).get() == Settings()
    assert os.path.exists(tmp_path / "settings.json")


def test_the_wait_for_a_slot_is_shown_to_the_run_and_is_not_a_timeout(tmp_path):
    started = time.time()
    runner = FakeLocal({"m": 100}, delay=0.1)
    with engine(tmp_path, registry=registry_of(runner), probes=[FixedProbe(10000)]) as c:
        c.put("/settings", json={"max_concurrent": 1})
        g = c.post("/graphs", json=one_node("m")).json()["id"]
        a, b = start_two(c, g)
        assert wait(c, a)["status"] == "completed" and wait(c, b)["status"] == "completed"
        second = [e for e in events_of(c, b) if e["type"] == "node_waiting"] + [e for e in events_of(c, a) if e["type"] == "node_waiting"]
    assert len(second) == 1 and "동시 실행" in second[0]["reason"]
    assert time.time() - started < 10
