"""Starts runs as background tasks and keeps track of them. Used by the HTTP API and by the CLI alike."""

import asyncio
import logging
import shutil
from pathlib import Path

from ..graph.schema import GraphBody, Issue, SessionNode
from ..graph.validate import validate_graph
from ..runners.base import RunnerRegistry
from ..storage.graphs import GraphStore
from ..storage.runs import RunStore
from .clock import Clock, SystemClock
from .events import EventBus, make_event
from .executor import RunExecutor
from .human import HumanGate
from .items import ItemSpec, load_items, save_items
from .resources import ResourceGate
from .models import BranchRequest, HumanDecisionRequest, PendingHuman, RerunRequest, ResumeRequest, RunConfig
from .replay import build_branch_state
from .state import ExecState, read_state

log = logging.getLogger(__name__)

FORCE_HINT = "모델을 다시 호출하는 작업이라 force=true 를 명시해야 합니다 (기록된 결과만 보려면 실행 기록 화면을 쓰세요)."


class RunNotFound(LookupError):
    pass


class GraphNotFound(LookupError):
    pass


class RunConflict(Exception):
    """The run is in a state where this does not apply (HTTP 409)."""


class RunRefused(ValueError):
    """The request itself cannot be done (HTTP 422)."""


class GraphInvalid(ValueError):
    def __init__(self, issues: list[Issue]):
        super().__init__("그래프에 오류가 있어 실행할 수 없습니다.")
        self.issues = issues


class RunService:
    def __init__(self, graphs: GraphStore, runs: RunStore, registry: RunnerRegistry, bus: EventBus, data_dir: Path,
                 resources: ResourceGate | None = None, clock: Clock | None = None):
        self.graphs = graphs
        self.resources = resources  # concurrency and local model memory (Phase 6); None = no limits
        self.clock: Clock = clock or SystemClock()
        self.runs = runs
        self.registry = registry
        self.bus = bus
        self.data_dir = data_dir
        self._tasks: dict[str, asyncio.Task[str]] = {}
        self._executors: dict[str, RunExecutor] = {}
        self._closing = False
        self.gate = HumanGate()
        # Runs that were going when the last engine stopped are not going now: they can be resumed.
        self.runs.interrupt_unfinished_runs()

    # ------------------------------------------------------------------ launching

    def _body(self, graph_id: str, version: int) -> GraphBody:
        rec = self.graphs.get(graph_id, version)
        if rec is None:
            raise GraphNotFound(graph_id)
        return GraphBody(name=rec.name, nodes=rec.nodes, edges=rec.edges)

    def _launch(self, executor: RunExecutor) -> None:
        run_id = executor.run_id
        task = asyncio.create_task(executor.run(), name=f"run-{run_id}")
        self._tasks[run_id] = task
        self._executors[run_id] = executor
        task.add_done_callback(lambda t, rid=run_id: self._finished(rid, t))

    def start(self, graph_id: str, version: int | None, config: RunConfig, items: list[ItemSpec] | None = None) -> str:
        """Creates the run and starts it in the background. Needs a running event loop.
        `items` fixes the items of a dataset graph (experiments pass one item per run); default: the dataset node decides."""
        rec = self.graphs.get(graph_id, version)
        if rec is None:
            raise GraphNotFound(graph_id)
        body = GraphBody(name=rec.name, nodes=rec.nodes, edges=rec.edges)
        errors = [i for i in validate_graph(body) if i.level == "error"]
        if errors:
            raise GraphInvalid(errors)
        run_id = self.runs.create_run(graph_id, rec.version, config)
        (self.runs.run_dir(run_id) / "shared").mkdir(parents=True, exist_ok=True)
        if items is not None:
            save_items(self.runs.run_dir(run_id), items)
        self._launch(RunExecutor(run_id, body, rec.version, config, self.runs, self.registry, self.bus, self.data_dir,
                                 gate=self.gate, resources=self.resources, clock=self.clock))
        return run_id

    def _finished(self, run_id: str, task: "asyncio.Task[str]") -> None:
        self._tasks.pop(run_id, None)
        self._executors.pop(run_id, None)
        if self._closing:
            return  # engine shutdown: runs stay `running` on disk and become `interrupted` at the next start
        if task.cancelled():
            # Cancelled before the executor even started: it could not record that itself.
            summary = self.runs.get_summary(run_id)
            if summary and summary.status in ("queued", "running"):
                self.runs.set_status(run_id, "cancelled")
                self.bus.publish(make_event(run_id, "run_cancelled"))
        elif task.exception() is not None:
            log.error("run %s ended with an exception: %r", run_id, task.exception())

    # ------------------------------------------------------------------ pause / resume / checkpoint

    def pause(self, run_id: str) -> bool:
        """Stops after the node that is running now. False when the run is not going."""
        ex = self._executors.get(run_id)
        if ex is None:
            return False
        ex.request_pause()
        return True

    def resume(self, run_id: str, overrides: ResumeRequest | None = None) -> None:
        """Continues a paused/interrupted run from its saved state: recorded outputs are loaded, not recomputed."""
        summary = self.runs.get_summary(run_id)
        if summary is None:
            raise RunNotFound(run_id)
        if run_id in self._tasks:
            raise RunConflict("이미 실행 중입니다.")
        if not summary.resumable:
            raise RunConflict(f"상태가 '{summary.status}' 인 실행은 이어할 수 없습니다 (일시정지·중단된 실행만 가능).")
        body = self._body(summary.graph_id, summary.graph_version)
        config = summary.config
        if overrides is not None:
            config = config.model_copy(update=overrides.model_dump(exclude_none=True))
            self.runs.update_config(run_id, config)
        state = read_state(self.runs.state_path(run_id)) or ExecState()  # no file: nothing had finished yet
        self.runs.set_status(run_id, "running")
        self.bus.reopen(run_id)
        self.bus.publish(make_event(run_id, "run_resumed", node_count=len(body.nodes), from_status=summary.status,
                                    done=sorted(state.done), config=config.model_dump()))
        self._launch(RunExecutor(run_id, body, summary.graph_version, config, self.runs, self.registry, self.bus,
                                 self.data_dir, state=state, resuming=True, gate=self.gate, resources=self.resources, clock=self.clock))

    def checkpoint(self, run_id: str) -> str:
        """"scheduled": saved right after the node that is running now. "saved": a stopped run, saved from its state."""
        summary = self.runs.get_summary(run_id)
        if summary is None:
            raise RunNotFound(run_id)
        ex = self._executors.get(run_id)
        if ex is not None:
            ex.request_checkpoint()
            return "scheduled"
        src = self.runs.state_path(run_id)
        if not summary.resumable or not src.exists():
            raise RunConflict("저장할 실행 상태가 없습니다 (실행 중이거나 일시정지·중단된 실행에서만 저장할 수 있습니다).")
        n = len(self.runs.list_checkpoints(run_id)) + 1
        rel = Path("runs") / run_id / "checkpoints" / f"cp{n:03d}_manual.json"
        (self.data_dir / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, self.data_dir / rel)
        self.runs.add_checkpoint(run_id, rel.as_posix(), "manual", None)
        return "saved"

    # ------------------------------------------------------------------ replay (rerun a node / branch)

    def rerun(self, run_id: str, req: RerunRequest) -> str:
        """One recorded node execution again, on exactly its recorded input, as a new `node_rerun` run."""
        parent = self.runs.get_summary(run_id)
        if parent is None:
            raise RunNotFound(run_id)
        if not req.force:
            raise RunRefused(FORCE_HINT)
        src = self.runs.get_node_run(req.node_run_id)
        if src is None or src.run_id != run_id:
            raise RunRefused("이 실행에 없는 노드 실행 기록입니다.")
        if src.rendered_prompt is None:
            raise RunRefused("모델을 부르지 않은 노드(데이터셋·사람·체크포인트)는 다시 실행할 수 없습니다.")
        body = self._body(parent.graph_id, parent.graph_version)
        node = next((n for n in body.nodes if n.id == src.node_id), None)
        if not isinstance(node, SessionNode):
            raise RunRefused("그 정거장이 그래프에 없거나 모델을 부르는 정거장이 아닙니다.")
        config = RunConfig(seed=parent.config.seed)
        run_id_new = self.runs.create_run(parent.graph_id, parent.graph_version, config, kind="node_rerun",
                                          parent_run_id=run_id, parent_node_id=src.node_id, parent_node_run_id=src.id)
        self._launch(RunExecutor(run_id_new, body, parent.graph_version, config, self.runs, self.registry, self.bus,
                                 self.data_dir, rerun_of=src, gate=self.gate, resources=self.resources, clock=self.clock))
        return run_id_new

    def branch(self, run_id: str, req: BranchRequest) -> str:
        """Everything from `node_id` on, again, as a new `branch` run. Earlier nodes keep their recorded outputs."""
        parent = self.runs.get_summary(run_id)
        if parent is None:
            raise RunNotFound(run_id)
        if not req.force:
            raise RunRefused(FORCE_HINT)
        if run_id in self._tasks:
            raise RunConflict("실행 중인 run 에서는 갈래를 만들 수 없습니다. 끝나거나 일시정지한 뒤에 시도하세요.")
        body = self._body(parent.graph_id, parent.graph_version)
        if req.node_id not in {n.id for n in body.nodes}:
            raise RunRefused("그 정거장이 그래프에 없습니다.")
        parent_items = load_items(self.runs.run_dir(run_id))
        spec: ItemSpec | None = None
        if parent_items is not None:  # a dataset run: the branch holds the one item that was chosen
            spec = next((s for s in parent_items if s.index == req.item_index), None)
            if spec is None:
                raise RunRefused(f"이 실행에 {req.item_index}번 항목이 없습니다.")
        elif req.item_index != 0:
            raise RunRefused("데이터셋이 없는 실행에는 0번 항목만 있습니다.")
        new_id = self.runs.create_run(parent.graph_id, parent.graph_version, parent.config, kind="branch",
                                      parent_run_id=run_id, parent_node_id=req.node_id)
        (self.runs.run_dir(new_id) / "shared").mkdir(parents=True, exist_ok=True)
        if spec is not None:
            save_items(self.runs.run_dir(new_id), [spec])
        for d in self.runs.list_decisions(run_id):  # people are not asked again for what they already decided (L6)
            self.runs.add_decision(new_id, d.node_id, d.item_index, d.decision, d.note, "reused", d.iteration)
        state = build_branch_state(body, self.runs, run_id, req.node_id, new_id, req.item_index)
        self._launch(RunExecutor(new_id, body, parent.graph_version, parent.config, self.runs, self.registry, self.bus,
                                 self.data_dir, state=state, gate=self.gate, resources=self.resources, clock=self.clock))
        return new_id

    # ------------------------------------------------------------------ human approval

    def pending_human(self, run_id: str) -> PendingHuman | None:
        return self.gate.pending(run_id)

    def decide(self, run_id: str, node_id: str, req: HumanDecisionRequest) -> None:
        """Answers the question a `human` node is waiting on. The decision is stored first, then the run goes on."""
        if self.runs.get_summary(run_id) is None:
            raise RunNotFound(run_id)
        pending = self.gate.pending(run_id)
        if pending is None or pending.node_id != node_id:
            raise RunConflict("이 노드는 지금 사람의 승인을 기다리고 있지 않습니다.")
        self.runs.add_decision(run_id, node_id, pending.item_index, req.decision, req.note.strip(), "user", pending.iteration)
        self.gate.answer(run_id, node_id, req.decision, req.note.strip())

    # ------------------------------------------------------------------ misc

    def is_active(self, run_id: str) -> bool:
        return run_id in self._tasks

    def cancel(self, run_id: str) -> bool:
        task = self._tasks.get(run_id)
        if task is None:
            return False
        task.cancel()
        return True

    async def wait(self, run_id: str) -> None:
        task = self._tasks.get(run_id)
        if task is not None:
            await asyncio.gather(task, return_exceptions=True)

    async def shutdown(self) -> None:
        self._closing = True
        for ex in self._executors.values():
            ex.stopping = True
        for task in list(self._tasks.values()):
            task.cancel()
        await asyncio.gather(*self._tasks.values(), return_exceptions=True)
