"""Memory the local models need and who may call a model right now (Phase 6).

`ResourceProbe`s only *look* (NVIDIA `nvidia-smi`, Ollama `/api/ps`, the number the user typed in the settings).
`ResourceGate` decides: at most `max_concurrent` calls at once, and local models together within the memory budget.
This PC's Intel Arc shares system RAM and has no `nvidia-smi` (RESEARCH L12): on it the total is the manual setting
and the used memory comes from Ollama.
"""

import asyncio
import itertools
import logging
import shutil
import subprocess
from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol

import httpx
from pydantic import BaseModel, Field

from ..runners.base import Runner
from ..runners.ollama_models import DEFAULT_OLLAMA_URL
from ..settings import SettingsStore

log = logging.getLogger(__name__)

MIB = 1024 * 1024
SHARED_MEMORY_NOTE = (
    "이 PC 의 그래픽은 시스템 RAM 을 나눠 쓰는 공유 메모리입니다. 로컬 모델이 차지한 만큼 브라우저·다른 프로그램이 쓸 "
    "메모리가 줄어드니, 예산 비율을 너무 높이지 마세요."
)


class LoadedModel(BaseModel):
    name: str
    size_mb: int
    in_use: bool = False  # a node is running on it right now


class ProbeReading(BaseModel):
    name: str  # nvidia_smi | ollama_ps | manual
    available: bool
    message: str = ""
    total_mb: int | None = None
    used_mb: int | None = None
    models: list[LoadedModel] = Field(default_factory=list)


class ResourceProbe(Protocol):
    name: str

    async def read(self) -> ProbeReading: ...


class NvidiaSmiProbe:
    """Total and used memory of the first NVIDIA GPU, when `nvidia-smi` exists (it does not on this PC)."""

    name = "nvidia_smi"

    def __init__(self, command: str = "nvidia-smi"):
        self.command = command

    async def read(self) -> ProbeReading:
        exe = shutil.which(self.command)
        if exe is None:
            return ProbeReading(name=self.name, available=False, message="nvidia-smi 가 없습니다 (NVIDIA GPU 가 아님).")
        try:
            done = await asyncio.to_thread(
                subprocess.run, [exe, "--query-gpu=memory.total,memory.used", "--format=csv,noheader,nounits"],
                capture_output=True, text=True, timeout=5,
            )
            first = done.stdout.strip().splitlines()[0]
            total, used = (int(float(x)) for x in first.split(","))
        except (OSError, subprocess.SubprocessError, ValueError, IndexError) as exc:
            return ProbeReading(name=self.name, available=False, message=f"nvidia-smi 를 읽지 못했습니다 ({type(exc).__name__}).")
        return ProbeReading(name=self.name, available=True, message="nvidia-smi", total_mb=total, used_mb=used)


class OllamaPsProbe:
    """What Ollama has loaded right now (`GET /api/ps`): the sizes add up to the used memory."""

    name = "ollama_ps"

    def __init__(self, base_url: str | None = None, transport: httpx.AsyncBaseTransport | None = None):
        self.base_url = base_url or DEFAULT_OLLAMA_URL
        self.transport = transport

    async def read(self) -> ProbeReading:
        try:
            async with httpx.AsyncClient(base_url=self.base_url, transport=self.transport, timeout=3.0) as client:
                res = await client.get("/api/ps")
                res.raise_for_status()
                rows = res.json().get("models", [])
        except (httpx.HTTPError, ValueError) as exc:
            return ProbeReading(name=self.name, available=False, message=f"Ollama 에 연결할 수 없습니다 ({type(exc).__name__}).")
        models = [LoadedModel(name=str(m.get("name") or m.get("model")), size_mb=int((m.get("size_vram") or m.get("size") or 0) / MIB))
                  for m in rows]
        return ProbeReading(name=self.name, available=True, message=f"로드된 모델 {len(models)}개",
                            used_mb=sum(m.size_mb for m in models), models=models)


class ManualProbe:
    """The total the user typed in the settings (the only source on a GPU without `nvidia-smi`)."""

    name = "manual"

    def __init__(self, settings: SettingsStore):
        self.settings = settings

    async def read(self) -> ProbeReading:
        total = self.settings.get().vram_total_mb
        return ProbeReading(name=self.name, available=total > 0, message=f"설정값 {total} MB", total_mb=total or None)


class LeaseOut(BaseModel):
    run_id: str
    node_id: str
    runner: str
    model: str
    size_mb: int
    local: bool


class ResourcesOut(BaseModel):
    """What the canvas gauge shows."""

    total_mb: int | None = None
    total_source: str = ""  # nvidia_smi | manual
    budget_ratio: float = 0.9
    budget_mb: int | None = None
    used_mb: int | None = None  # memory in use by models now
    used_source: str = ""  # nvidia_smi | ollama_ps | scheduler
    scheduled_mb: int = 0  # what the models of the calls running now need (what the scheduler counts against the budget)
    loaded: list[LoadedModel] = Field(default_factory=list)
    active: list[LeaseOut] = Field(default_factory=list)
    waiting: int = 0
    max_concurrent: int = 2
    probes: list[ProbeReading] = Field(default_factory=list)
    note: str = SHARED_MEMORY_NOTE


@dataclass(eq=False)
class Lease:
    id: int
    run_id: str
    node_id: str
    runner: Runner
    runner_name: str
    model: str
    size_mb: int
    local: bool

    def out(self) -> LeaseOut:
        return LeaseOut(run_id=self.run_id, node_id=self.node_id, runner=self.runner_name, model=self.model,
                        size_mb=self.size_mb, local=self.local)


class ResourceGate:
    """Admission control for model calls, shared by every run.

    A call may start when fewer than `max_concurrent` calls are going and — for a local model — the local models of the
    calls going plus this one fit the budget (a model that two calls share counts once). A model that is too big for the
    budget on its own still runs, but alone among the local ones. When a call needs a different local model than the
    ones loaded, the loaded ones nobody uses are unloaded first (`keep_alive: 0`).
    """

    def __init__(self, settings: SettingsStore, probes: list[ResourceProbe] | None = None):
        self.settings = settings
        self.probes: list[ResourceProbe] = probes if probes is not None else [NvidiaSmiProbe(), ManualProbe(settings)]
        self._cond = asyncio.Condition()
        self._active: dict[int, Lease] = {}
        self._ids = itertools.count(1)
        self._waiting = 0
        self._loaded: dict[str, tuple[Runner, int]] = {}  # local models this process has put in memory (model -> runner, size)
        self.unload_log: list[str] = []  # for tests and the gauge: the models taken out of memory, in order

    # ---- numbers

    async def total_mb(self) -> tuple[int | None, str]:
        """The memory total and where it comes from: a real reading first, else the setting."""
        for probe in self.probes:
            r = await probe.read()
            if r.available and r.total_mb:
                return r.total_mb, probe.name
        return None, ""

    async def budget_mb(self) -> int | None:
        total, _ = await self.total_mb()
        return None if total is None else int(total * self.settings.get().vram_budget_ratio)

    def _fits(self, lease: Lease, max_concurrent: int, budget: int | None) -> bool:
        if len(self._active) >= max_concurrent:
            return False
        if not lease.local or budget is None:
            return True
        others = {a.model: a.size_mb for a in self._active.values() if a.local}
        if not others:
            return True  # alone: runs even when it does not fit (nothing better to do), the gauge shows it
        need = sum(others.values()) + (0 if lease.model in others else lease.size_mb)
        return need <= budget

    # ---- admission

    async def acquire(self, runner: Runner, model: str, *, run_id: str, node_id: str,
                      on_wait: Callable[[str], None] | None = None) -> Lease:
        local = bool(getattr(runner, "local", False))
        size = 0
        if local:
            sizer = getattr(runner, "model_size_mb", None)
            try:
                size = int(await sizer(model)) if sizer else 0
            except Exception:  # an unknown size must not stop the run
                log.warning("could not read the size of model %s", model, exc_info=True)
        lease = Lease(next(self._ids), run_id, node_id, runner, runner.name, model, size, local)
        async with self._cond:
            waited = False
            while True:
                budget = await self.budget_mb() if local else None
                if self._fits(lease, self.settings.get().max_concurrent, budget):
                    break
                if not waited:
                    waited = True
                    if on_wait:
                        on_wait(self._why_waiting(lease, budget))
                self._waiting += 1
                try:
                    await self._cond.wait()
                finally:
                    self._waiting -= 1
            if local:
                await self._make_room(lease)
            self._active[lease.id] = lease
        return lease

    def _why_waiting(self, lease: Lease, budget: int | None) -> str:
        if len(self._active) >= self.settings.get().max_concurrent:
            return f"동시 실행 {self.settings.get().max_concurrent}개가 모두 쓰는 중이라 기다립니다."
        return f"로컬 모델 메모리 예산({budget} MB)을 넘어서 다른 로컬 모델이 끝나길 기다립니다 (이 모델 약 {lease.size_mb} MB)."

    async def _make_room(self, lease: Lease) -> None:
        """Takes the unused loaded models out of memory when this call needs another one, then records this one."""
        in_use = {a.model for a in self._active.values() if a.local}
        for name, (r, _size) in list(self._loaded.items()):
            if name == lease.model or name in in_use:
                continue
            unload = getattr(r, "unload", None)
            if unload is None:
                continue
            try:
                await unload(name)
            except Exception:
                log.warning("could not unload model %s", name, exc_info=True)
            self.unload_log.append(name)
            self._loaded.pop(name, None)
        self._loaded[lease.model] = (lease.runner, lease.size_mb)

    async def wake(self) -> None:
        async with self._cond:
            self._cond.notify_all()

    async def release(self, lease: Lease) -> None:
        async with self._cond:
            self._active.pop(lease.id, None)
            self._cond.notify_all()

    # ---- what the gauge shows

    async def snapshot(self) -> ResourcesOut:
        settings = self.settings.get()
        readings: list[ProbeReading] = [await p.read() for p in self.probes]
        total, total_source = None, ""
        for r in readings:
            if r.available and r.total_mb:
                total, total_source = r.total_mb, r.name
                break
        used, used_source = None, ""
        for r in readings:  # a real reading of used memory (NVIDIA), else what Ollama says it holds
            if r.available and r.used_mb is not None:
                used, used_source = r.used_mb, r.name
                break
        models: list[LoadedModel] = [m for r in readings for m in r.models]
        in_use = {a.model for a in self._active.values() if a.local}
        for m in models:
            m.in_use = m.name in in_use
        scheduled = sum({a.model: a.size_mb for a in self._active.values() if a.local}.values())
        return ResourcesOut(
            total_mb=total, total_source=total_source, budget_ratio=settings.vram_budget_ratio,
            budget_mb=None if total is None else int(total * settings.vram_budget_ratio),
            used_mb=used, used_source=used_source, scheduled_mb=scheduled, loaded=models,
            active=[a.out() for a in self._active.values()], waiting=self._waiting,
            max_concurrent=settings.max_concurrent, probes=readings,
        )

    @property
    def active_count(self) -> int:
        return len(self._active)

