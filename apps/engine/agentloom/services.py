"""Wiring shared by the HTTP app and the CLI: one place that builds store, runners, event bus and run service."""

from dataclasses import dataclass
from pathlib import Path

import httpx
from sqlalchemy.engine import Engine

from .editing.service import EditService
from .experiments.compare import CompareService
from .experiments.service import ExperimentService
from .experiments.store import ExperimentStore
from .runners.base import RunnerRegistry, default_registry
from .runtime.clock import Clock
from .runtime.events import EventBus
from .runtime.resources import ManualProbe, NvidiaSmiProbe, OllamaPsProbe, ResourceGate, ResourceProbe
from .runtime.service import RunService
from .settings import SettingsStore
from .storage.db import make_engine
from .storage.graphs import GraphStore
from .storage.runs import RunStore


@dataclass
class Services:
    data_dir: Path
    engine: Engine
    graphs: GraphStore
    runs: RunStore
    registry: RunnerRegistry
    bus: EventBus
    run_service: RunService
    experiments: ExperimentService
    settings: SettingsStore
    resources: ResourceGate
    editor: EditService
    compare: CompareService


def build_services(data_dir: Path, registry: RunnerRegistry | None = None, *, clock: Clock | None = None,
                   probes: list[ResourceProbe] | None = None, ollama_url: str | None = None,
                   ollama_transport: httpx.AsyncBaseTransport | None = None) -> Services:
    engine = make_engine(data_dir)
    graphs = GraphStore(engine)
    runs = RunStore(engine, data_dir)
    registry = registry or default_registry()
    bus = EventBus()
    settings = SettingsStore(data_dir)
    # Total memory: nvidia-smi when there is one, else the setting. Used memory: nvidia-smi, else what Ollama holds.
    resources = ResourceGate(settings, probes if probes is not None
                             else [NvidiaSmiProbe(), OllamaPsProbe(ollama_url, ollama_transport), ManualProbe(settings)])
    run_service = RunService(graphs, runs, registry, bus, data_dir, resources=resources, clock=clock)
    experiments = ExperimentService(ExperimentStore(engine), graphs, runs, run_service, data_dir)
    return Services(data_dir, engine, graphs, runs, registry, bus, run_service, experiments, settings, resources, EditService(registry, data_dir),
                    CompareService(graphs, runs, run_service, registry, data_dir))
