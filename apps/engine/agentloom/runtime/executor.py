"""Runs one graph once (docs/ARCHITECTURE.md section 3). Sequential: one node at a time.

Readiness: a node can run when every non-loop edge into it has been *resolved* (its source finished or was
skipped). It runs if it has no inputs or at least one of those edges is *active* (source finished and the
edge's condition, if any, is true) and no `required` edge is inactive; otherwise it is skipped. After a node
finishes, its outgoing `loop` edges are evaluated: a true condition with iterations left sends execution back to
the loop's target, re-running the stretch of the graph in between (`scheduler.loop_body`).

A graph with a `dataset` node is run once per item ("Item run"), one item after the other, each with its own
state. A rejected item (a person said no at a `human` node) or a failed item ends that item only.

After every finished node the state is written to `state.json` (`state.py`). A run that stops (pause, budget,
engine restart) continues from there: recorded outputs are loaded, never recomputed (RESEARCH L5/L6).
"""

import asyncio
import hashlib
import json
import logging
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from ..graph.josa import josa
from ..graph.condition import ConditionSyntaxError, evaluate, parse_condition
from ..graph.schema import (
    STAGE_NODE_TYPES,
    DatasetNode,
    Edge,
    EvalNode,
    PromoteNode,
    ScicheckNode,
    ExportConfig,
    ExportNode,
    GraphBody,
    HumanNode,
    Node,
    RegisterNode,
    RouterNode,
    SessionNode,
    TrainNode,
)
from ..graph.validate import validate_graph
from ..runners.base import Runner, RunnerError, RunnerInput, RunnerRegistry
from ..runtime.models import NodeRunOut
from ..settings import Settings
from ..storage.runs import RunStore
from ..training.command import CommandTimeout  # noqa: F401  (re-exported for callers that catch it)
from ..training.rounds import run_scicheck_step
from ..training.stages import StageError, StageOutcome, count_lines, run_eval, run_promote, run_register, run_train
from .clock import Clock, SystemClock
from .events import EventBus, make_event
from .human import HumanGate
from .items import DatasetError, ItemSpec, load_items, plan_input, plan_items, read_item, save_items
from .models import PendingHuman, RunConfig
from .quota import parse_reset_time
from ..graph.names import input_aliases
from .render import edge_value, render_inputs, render_role
from .resources import Lease, ResourceGate
from .scheduler import loop_body, topological_order
from .state import ExecState, write_state

log = logging.getLogger(__name__)
PREVIEW_CHARS = 4000
ENDED_ITEM = ("completed", "failed", "rejected")
STAGE_ITEM = -1  # node runs of the stage nodes (train, register, eval, promote) belong to no item
CARRIED_KEYS = ("data", "adapter", "gguf", "model", "base_model", "round", "best_model", "best_adapter")  # what a stage hands to the next one
MAX_FAILED_IN_A_ROW = 3


class NodeFailure(Exception):
    """A node could not run (bad dataset path, workdir outside the run folder ...). Message is shown to the user."""

    def __init__(self, message: str, kind: str = "other"):
        super().__init__(message)
        self.kind = kind
        self.node_id: str | None = None


class ItemRejected(Exception):
    """A person rejected the item at a `human` node: that item ends, the run goes on with the next one."""

    def __init__(self, node_id: str, note: str):
        super().__init__(note)
        self.node_id = node_id
        self.note = note


class NodeResult:
    def __init__(self, text: str, obj: dict[str, Any] | None = None, node_run_id: int | None = None):
        self.text = text
        self.obj = obj
        self.node_run_id = node_run_id


def input_hash(rendered_prompt: str, system: str, model: str, params: dict[str, Any], runner: str,
               runner_version: str, output_format: str, output_schema: dict[str, Any] | None) -> str:
    """Cache key of a model call (decision log (2), RESEARCH L5): everything that can change the answer."""
    payload = json.dumps(
        {"prompt": rendered_prompt, "system": system, "model": model, "params": params, "runner": runner,
         "runner_version": runner_version, "output_format": output_format, "output_schema": output_schema},
        sort_keys=True, ensure_ascii=False,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _number(value: Any) -> float | None:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


class RunExecutor:
    def __init__(self, run_id: str, graph: GraphBody, graph_version: int, config: RunConfig,
                 runs: RunStore, registry: RunnerRegistry, bus: EventBus, data_dir: Path, *,
                 state: ExecState | None = None, resuming: bool = False, rerun_of: NodeRunOut | None = None,
                 gate: HumanGate | None = None, resources: ResourceGate | None = None, clock: Clock | None = None):
        self.run_id = run_id
        self.graph = graph
        self.graph_version = graph_version
        self.config = config
        self.runs = runs
        self.registry = registry
        self.bus = bus
        self.data_dir = data_dir
        self.gate = gate or HumanGate()
        self.resources = resources  # decides who may call a model now (None: no limits, e.g. unit tests of the executor)
        self.clock: Clock = clock or SystemClock()
        self._given_state = state is not None  # resume / branch: continue from this state instead of starting item 0
        self.state = state or ExecState()
        self.resuming = resuming  # continues a stopped run: nothing is announced or recorded as new
        self.rerun_of = rerun_of  # set: run only this recorded node execution again
        self.item_index = 0
        self.items: list[ItemSpec] = [ItemSpec(0)]
        self.itemized = False  # the graph has a dataset node: one pass over the graph per item
        self._dataset_id: str | None = None
        self._spec = self.items[0]
        self.pause_requested = False
        self.checkpoint_requested = False
        self.stopping = False  # the engine is shutting down: leave the run as it is so it can be resumed after a restart
        self._order: list[str] = []
        self._live: set[int] = set()  # node runs in flight (several at once for parallel siblings)
        self._results: dict[str, NodeResult] = {}

    def emit(self, type_: str, **fields: Any) -> None:
        self.bus.publish(make_event(self.run_id, type_, self.item_index, **fields))

    def request_pause(self) -> None:
        """Takes effect when the node that is running now has finished."""
        self.pause_requested = True

    def request_checkpoint(self) -> None:
        self.checkpoint_requested = True

    # ------------------------------------------------------------------ entry point

    async def run(self) -> str:
        """Returns the final status. Never raises except CancelledError (after recording the cancellation)."""
        self.runs.set_status(self.run_id, "running")
        try:
            planning_error: NodeFailure | None = None
            if not self.rerun_of:
                try:
                    self._plan_items()
                except NodeFailure as exc:
                    planning_error = exc
            if not self.resuming:
                self.emit("run_started", graph_version=self.graph_version, config=self.config.model_dump(),
                          node_count=1 if self.rerun_of else len(self.graph.nodes), kind="node_rerun" if self.rerun_of else None,
                          item_count=len(self.items) if self.itemized else 0)
                await self._record_repro()
            if planning_error is not None:
                return self._fail(str(planning_error), self._dataset_id, planning_error.kind)
            return await (self._execute_rerun() if self.rerun_of else self._execute())
        except asyncio.CancelledError:
            if self.stopping:
                raise
            for live in list(self._live):
                self.runs.finish_node_run(live, "cancelled", error="취소되었습니다.")
            self.runs.set_status(self.run_id, "cancelled")
            self.emit("run_cancelled")
            raise
        except Exception as exc:  # a bug must still end the run visibly
            log.exception("run %s crashed", self.run_id)
            return self._fail(f"내부 오류: {type(exc).__name__}: {exc}")

    def _fail(self, message: str, node_id: str | None = None, kind: str = "other") -> str:
        self.runs.set_status(self.run_id, "failed", error=message)
        self.emit("run_failed", error=message, node_id=node_id, kind=kind)
        return "failed"

    def _plan_items(self) -> None:
        """Decides which items the run goes through. A started run keeps the list it wrote (items.json)."""
        ds = next((n for n in self.graph.nodes if isinstance(n, DatasetNode)), None)
        source = next((n for n in self.graph.nodes if n.type == "input"), None)
        if ds is None and source is None:
            return
        ds = ds or source
        self._dataset_id = ds.id
        self.itemized = True
        run_dir = self.runs.run_dir(self.run_id)
        saved = load_items(run_dir)
        if saved is None:
            try:
                if ds.type == "input":  # what was put in for this run (a tool, a comparison) wins over the node's own
                    given = (self.config.inputs or {}).get(ds.id, ds.config)
                    saved = plan_input(given, self.data_dir, self.config.item_limit)
                else:
                    saved = plan_items(ds.config, self.data_dir, self.config.item_limit, self.config.seed)
            except DatasetError as exc:
                raise NodeFailure(str(exc)) from exc
            save_items(run_dir, saved)
        self.items = saved
        self.runs.init_items(self.run_id, {s.index: s.label for s in saved})

    async def _record_repro(self) -> None:
        """Versions of every runner the graph uses and the digest of every Ollama model, as they are right now."""
        runners: dict[str, Any] = {}
        for node in self.graph.nodes:
            if not isinstance(node, SessionNode):
                continue
            try:
                fp = await self.registry.get(node.config.runner).fingerprint(node.config.model)
            except RunnerError:
                continue
            entry = runners.setdefault(node.config.runner, {"version": fp.get("version"), "models": {}})
            if node.config.model:
                entry["models"][node.config.model] = {k: v for k, v in fp.items() if k not in ("version", "model")}
        self.runs.set_repro(self.run_id, {
            "graph_version": self.graph_version, "seed": self.config.seed, "runners": runners,
            "recorded_at": datetime.now(timezone.utc).isoformat(),
        })

    # ------------------------------------------------------------------ state.json / checkpoints

    def _pending(self) -> list[str]:
        st = self.state
        return [n for n in self._order if n not in st.done and n not in st.skipped]

    def _payload(self, reason: str, node_id: str | None) -> dict[str, Any]:
        return self.state.to_dict(run_id=self.run_id, graph_version=self.graph_version,
                                  pending=self._pending(), reason=reason, node_id=node_id)

    def _autosave(self, node_id: str | None) -> None:
        write_state(self.runs.state_path(self.run_id), self._payload("autosave", node_id))

    def _checkpoint(self, reason: str, node_id: str | None) -> None:
        """A named copy of the state in the checkpoints table (state.json itself is only the latest autosave)."""
        payload = self._payload(reason, node_id)
        write_state(self.runs.state_path(self.run_id), payload)
        n = len(self.runs.list_checkpoints(self.run_id)) + 1
        rel = Path("runs") / self.run_id / "checkpoints" / f"cp{n:03d}_{reason}.json"
        write_state(self.data_dir / rel, payload)
        cp_id = self.runs.add_checkpoint(self.run_id, rel.as_posix(), reason, node_id)
        self.emit("checkpoint_saved", checkpoint_id=cp_id, reason=reason, node_id=node_id, path=rel.as_posix())

    def _maybe_stop(self, node_id: str | None, remaining: bool) -> str | None:
        """Budget reached or a pause asked for: save and stop (only when something is left to do)."""
        if not remaining:
            return None
        budget = self._budget_reached()
        if budget:
            self._checkpoint("budget", node_id)
            self.runs.set_status(self.run_id, "paused_budget", paused_reason=budget)
            self.emit("run_paused", reason="budget", detail=budget)
            return "paused_budget"
        if self.pause_requested:
            self._checkpoint("pause", node_id)
            self.runs.set_status(self.run_id, "paused", paused_reason="사용자가 일시정지했습니다.")
            self.emit("run_paused", reason="user", detail="사용자가 일시정지했습니다.")
            return "paused"
        return None

    # ------------------------------------------------------------------ main loop

    async def _execute(self) -> str:
        graph = self.graph
        errors = [i for i in validate_graph(graph) if i.level == "error"]
        if errors:
            return self._fail("그래프 검증 오류: " + "; ".join(i.message for i in errors[:3]))
        # Stage nodes (train / register / eval) are not part of the per-item pass: they run once, after the last item.
        self._stage_ids = {n.id for n in graph.nodes if n.type in STAGE_NODE_TYPES}

        self._nodes: dict[str, Node] = {n.id: n for n in graph.nodes if n.id not in self._stage_ids}
        self._order = [i for i in topological_order(graph) if i not in self._stage_ids]
        self._fwd_in: dict[str, list[Edge]] = {i: [] for i in self._nodes}
        self._fwd_out: dict[str, list[Edge]] = {i: [] for i in self._nodes}
        self._loop_in: dict[str, list[Edge]] = {i: [] for i in self._nodes}
        self._loop_out: dict[str, list[Edge]] = {i: [] for i in self._nodes}
        for e in graph.edges:
            if e.source in self._stage_ids or e.target in self._stage_ids:
                continue
            if e.type == "loop":
                self._loop_in[e.target].append(e)
                self._loop_out[e.source].append(e)
            else:
                self._fwd_in[e.target].append(e)
                self._fwd_out[e.source].append(e)
        # Where a path of the graph ends. An item "passed" when one of these ran (and, for an export, wrote a line).
        self._sinks = [i for i in self._order if not self._fwd_out[i] and self._nodes[i].type not in ("dataset", "input")]

        items = self.items
        pos = 0
        carried: dict[int, str] = {}
        first_state: ExecState | None = None
        if self._given_state:  # resume / branch: the state belongs to one item, earlier items are over
            first_state = self.state
            pos = next((p for p, it in enumerate(items) if it.index == first_state.item_index), 0)
            carried = dict(first_state.items)
            if first_state.items.get(items[pos].index) in ENDED_ITEM:
                first_state, pos = None, pos + 1
        failed_in_a_row = 0
        while pos < len(items):
            spec = items[pos]
            st = first_state or ExecState(items=dict(carried))
            first_state = None
            st.item_index = spec.index
            self.state, self.item_index, self._spec = st, spec.index, spec
            if self.itemized:
                self.runs.set_item(self.run_id, spec.index, "running")
                self.emit("item_started", label=spec.label, position=pos + 1, item_count=len(items))
            more = pos < len(items) - 1
            status: str
            error: str | None = None
            try:
                stopped = await self._run_item(more)
                if stopped is not None:
                    return stopped
                status = "completed"
                failed_in_a_row = 0
            except ItemRejected as exc:
                status, error = "rejected", f"사람이 반려했습니다.{f' 메모: {exc.note}' if exc.note else ''}"
                failed_in_a_row = 0
            except NodeFailure as exc:
                if not self.itemized:
                    return self._fail(str(exc), exc.node_id, exc.kind)
                status, error = "failed", str(exc)
                failed_in_a_row += 1
            if not self.itemized:
                if status == "rejected":
                    return self._fail(error or "사람이 반려했습니다.", None, "rejected")
                break
            passed = status == "completed" and self._item_passed()
            st.items[spec.index] = status
            self.runs.set_item(self.run_id, spec.index, status, error=error)
            self.runs.set_item_passed(self.run_id, spec.index, passed)
            self._autosave(None)
            item = next(i for i in self.runs.list_items(self.run_id) if i.item_index == spec.index)
            self.emit("item_finished", status=status, passed=passed, score=item.score, attempts=item.attempts,
                      error=error, label=spec.label, position=pos + 1, item_count=len(items))
            if failed_in_a_row >= MAX_FAILED_IN_A_ROW:
                return self._fail(f"연속 {MAX_FAILED_IN_A_ROW}개 항목이 실패해 실행을 멈춥니다. 마지막 오류: {error}")
            carried = st.items
            pos += 1
            stopped = self._maybe_stop(None, more)
            if stopped is not None:
                return stopped

        if self.itemized and self.state.items and all(v == "failed" for v in self.state.items.values()):
            return self._fail("모든 항목이 실패했습니다. 항목별 오류는 실행 요약에서 볼 수 있습니다.")
        if self._stage_ids and not self.config.skip_stages:
            try:
                stopped = await self._run_stages()
            except NodeFailure as exc:
                return self._fail(str(exc), exc.node_id, exc.kind)
            if stopped is not None:
                return stopped
        self.runs.set_status(self.run_id, "completed")
        summary = self.runs.get_summary(self.run_id)
        extra: dict[str, Any] = {}
        if self.itemized:
            done = self.runs.list_items(self.run_id)
            extra = {"items_total": len(done), "items_passed": sum(1 for i in done if i.passed)}
        self.emit(
            "run_finished", status="completed",
            calls=summary.calls if summary else 0, tokens_in=summary.tokens_in if summary else 0,
            tokens_out=summary.tokens_out if summary else 0, cost_usd=summary.cost_usd if summary else 0.0, **extra,
        )
        return "completed"

    async def _run_item(self, more: bool) -> str | None:
        """Runs the graph once for the current item. Returns a run status when the run stopped inside it
        (paused / budget), None when the item came to its end."""
        graph, nodes, order = self.graph, self._nodes, self._order
        fwd_in, fwd_out, loop_in, loop_out = self._fwd_in, self._fwd_out, self._loop_in, self._loop_out
        st = self.state
        done, skipped, executions = st.done, st.skipped, st.executions
        edge_active, loop_counts = st.edge_active, st.loop_counts
        results: dict[str, NodeResult] = {}
        self._results = results
        for nid, nr_id in list(st.results.items()):
            rec = self.runs.get_node_run(nr_id)
            if rec is None or nid not in nodes:  # the record is gone: that node simply runs again
                st.results.pop(nid)
                done.discard(nid)
                continue
            results[nid] = NodeResult(rec.output_text or "", rec.output_json, nr_id)
        if self.resuming:
            self._live.clear()

        def next_ready() -> str | None:
            for nid in order:
                if nid in done or nid in skipped:
                    continue
                if all(e.source in done or e.source in skipped for e in fwd_in[nid]):
                    return nid
            return None

        def parallel_sources(nid: str) -> set[str]:
            return {e.source for e in fwd_in[nid] if e.type == "parallel"}

        def next_batch() -> list[str]:
            """The next ready node, plus the ready nodes that share a `parallel` source with it (they run together)."""
            first = next_ready()
            if first is None:
                return []
            batch, shared = [first], parallel_sources(first)
            if shared:
                for nid in order:
                    if nid == first or nid in done or nid in skipped or not (parallel_sources(nid) & shared):
                        continue
                    if all(e.source in done or e.source in skipped for e in fwd_in[nid]):
                        batch.append(nid)
            return batch

        while batch := next_batch():
            to_run: list[tuple[str, int, dict[str, str]]] = []
            for nid in batch:
                iteration = executions.get(nid, 0)
                ins = fwd_in[nid]
                inactive_required = any(e.config.required and not (e.source in done and edge_active.get(e.id)) for e in ins)
                if ins and (inactive_required or not any(e.source in done and edge_active.get(e.id) for e in ins)):
                    skipped.add(nid)
                    self.runs.add_skipped(self.run_id, self.item_index, nid, iteration, "들어오는 조건이 맞지 않아 건너뜀")
                    self.emit("node_skipped", node_id=nid, iteration=iteration)
                    continue
                to_run.append((nid, iteration, self._collect_inputs(fwd_in[nid] + loop_in[nid], done, results, edge_active)))
            if not to_run:
                continue

            if len(to_run) == 1:
                nid, iteration, inputs = to_run[0]
                try:
                    outcomes: list[NodeResult | BaseException] = [await self._run_node(nodes[nid], iteration, inputs)]
                except NodeFailure as exc:
                    exc.node_id = nid
                    raise
            else:
                # Siblings of a parallel edge run at the same time; what finished is recorded even if a sibling failed.
                outcomes = await asyncio.gather(*(self._run_node(nodes[n], it, ins) for n, it, ins in to_run), return_exceptions=True)
            failure: BaseException | None = None
            for (nid, iteration, _), outcome in zip(to_run, outcomes):
                if isinstance(outcome, BaseException):
                    if isinstance(outcome, NodeFailure):
                        outcome.node_id = nid
                    if failure is None or (isinstance(failure, NodeFailure) and not isinstance(outcome, NodeFailure)):
                        failure = outcome
                    continue
                results[nid] = outcome
                assert outcome.node_run_id is not None
                st.results[nid] = outcome.node_run_id
                done.add(nid)
                executions[nid] = iteration + 1
                node = nodes[nid]
                for e in fwd_out[nid]:
                    edge_active[e.id] = self._route_holds(e, node, outcome)
            if failure is not None:
                raise failure

            for nid, _, _ in to_run:
                result = results[nid]
                fired = False
                for e in loop_out[nid]:
                    if not self._condition_holds(e, result):
                        continue
                    used = loop_counts.get(e.id, 0)
                    limit = e.config.max_iterations or 0
                    if used >= limit:
                        self.emit("loop_limit", edge_id=e.id, max_iterations=limit, source=e.source, target=e.target)
                        continue
                    loop_counts[e.id] = used + 1
                    self.emit("loop_iteration", edge_id=e.id, iteration=used + 1, max_iterations=limit, source=e.source, target=e.target)
                    body = loop_body(graph, e)
                    done -= body
                    skipped -= body
                    fired = True
                    break  # one loop at a time
                if fired:
                    break

            # The state now says exactly what is left to do. Save it before anything can stop the run.
            last = to_run[-1][0]
            self._autosave(last)
            for nid, _, _ in to_run:
                if nodes[nid].type == "checkpoint":
                    self._checkpoint("checkpoint_node", nid)
            if self.checkpoint_requested:
                self.checkpoint_requested = False
                self._checkpoint("manual", last)

            if not any(n not in done and n not in skipped for n in nodes):
                break  # the item is over; stopping (pause, budget) is decided by the caller, after it is recorded
            stopped = self._maybe_stop(last, True)
            if stopped is not None:
                return stopped
        return None

    def _route_holds(self, edge: Edge, node: Node, result: NodeResult) -> bool:
        """Whether `edge` (leaving `node`) carries its value on: a router fires exactly the edge it chose."""
        if isinstance(node, RouterNode):
            return bool(result.obj) and result.obj.get("edge") == edge.id
        return self._condition_holds(edge, result)

    def _item_passed(self) -> bool:
        """The item reached the end of a path: a final node ran, and an export node actually wrote its line."""
        for sid in self._sinks:
            if sid not in self.state.done:
                continue
            node, res = self._nodes[sid], self._results.get(sid)
            if isinstance(node, ExportNode):
                if res is not None and res.obj and res.obj.get("exported"):
                    return True
            else:
                return True
        return False

    async def _execute_rerun(self) -> str:
        """One recorded node execution again, on exactly the input it had (`rendered_prompt`), nothing else."""
        src = self.rerun_of
        assert src is not None
        node = next((n for n in self.graph.nodes if n.id == src.node_id), None)
        if not isinstance(node, SessionNode):
            return self._fail("모델을 부르는 정거장이 아니라 다시 실행할 수 없습니다.")
        self.item_index = src.item_index
        try:
            await self._run_session(node, src.iteration, {}, override=(src.input_text or "", src.rendered_prompt or "", src.rendered_system))
        except NodeFailure as exc:
            return self._fail(str(exc), node.id, exc.kind)
        self.runs.set_status(self.run_id, "completed")
        summary = self.runs.get_summary(self.run_id)
        self.emit("run_finished", status="completed", calls=summary.calls if summary else 0,
                  tokens_in=summary.tokens_in if summary else 0, tokens_out=summary.tokens_out if summary else 0,
                  cost_usd=summary.cost_usd if summary else 0.0)
        return "completed"

    # ------------------------------------------------------------------ helpers

    def _collect_inputs(self, edges: list[Edge], done: set[str], results: dict[str, NodeResult],
                        edge_active: dict[str, bool]) -> dict[str, str]:
        """name (`as`, default: source id) -> text. Loop edges deliver only once their source has an output."""
        inputs: dict[str, str] = {}
        for e in edges:
            res = results.get(e.source)
            if res is None:
                continue
            if e.type != "loop" and not (e.source in done and edge_active.get(e.id)):
                continue
            inputs[e.config.as_ or e.source] = edge_value(e.config.mode, e.config.field, res.text, res.obj)
        return inputs

    @staticmethod
    def _condition_holds(edge: Edge, result: NodeResult) -> bool:
        cond = (edge.config.condition or "").strip()
        if not cond:
            return True
        if result.obj is None:
            return False
        try:
            return evaluate(parse_condition(cond), result.obj)
        except ConditionSyntaxError:
            return False  # validated before the run; unreachable unless the graph was edited meanwhile

    def _budget_reached(self) -> str | None:
        """Describes the first budget that is used up, or None (RESEARCH L13). `>=`: stop before overspending."""
        s = self.runs.get_summary(self.run_id)
        c = self.config
        if s is None:
            return None
        if c.max_calls is not None and s.calls >= c.max_calls:
            return f"호출 수 {s.calls}/{c.max_calls} 에 도달했습니다."
        if c.max_tokens is not None and s.tokens_in + s.tokens_out >= c.max_tokens:
            return f"토큰 {s.tokens_in + s.tokens_out}/{c.max_tokens} 에 도달했습니다."
        if c.max_cost_usd is not None and s.cost_usd >= c.max_cost_usd:
            return f"비용 ${s.cost_usd:.4f}/${c.max_cost_usd} 에 도달했습니다."
        return None

    def _workdir(self, raw: str) -> Path:
        base = self.runs.run_dir(self.run_id).resolve()
        target = (base / ("shared" if raw.strip() in ("", "shared") else raw.strip())).resolve()
        if target != base and base not in target.parents:
            raise NodeFailure(f"작업 폴더 {josa(raw, '이/가')} 이 실행의 폴더 밖을 가리킵니다. 실행 폴더 안의 상대 경로만 쓸 수 있습니다.")
        target.mkdir(parents=True, exist_ok=True)
        return target

    # ------------------------------------------------------------------ one node

    async def _run_node(self, node: Node, iteration: int, inputs: dict[str, str]) -> NodeResult:
        if isinstance(node, SessionNode):
            return await self._run_session(node, iteration, inputs)
        if isinstance(node, HumanNode):
            return await self._run_human(node, iteration, inputs)
        if isinstance(node, ExportNode):
            return self._run_export(node, iteration, inputs)
        if isinstance(node, RouterNode):
            return self._run_router(node, iteration, inputs)
        started = time.perf_counter()
        input_text = render_inputs("", inputs)
        nr = self.runs.start_node_run(self.run_id, self.item_index, node.id, iteration, runner=None, model=None,
                                      input_text=input_text, rendered_prompt=None, input_hash=None)
        self._live.add(nr)
        self.emit("node_started", node_id=node.id, iteration=iteration, node_run_id=nr, label=node.label, kind=node.type)
        obj: dict[str, Any] | None = None
        try:
            if node.type in ("dataset", "input"):
                text, obj = read_item(self._spec)  # this item (the list was fixed when the run started)
            else:
                # checkpoint: passes its input on (the state is saved right after this node); output: what it receives
                # is the result document
                text = next(iter(inputs.values())) if len(inputs) == 1 else input_text
        except DatasetError as exc:
            self.runs.finish_node_run(nr, "failed", error=str(exc), duration_ms=int((time.perf_counter() - started) * 1000))
            self._live.discard(nr)
            self.emit("node_failed", node_id=node.id, iteration=iteration, error=str(exc), kind="other")
            raise NodeFailure(str(exc)) from exc
        duration = int((time.perf_counter() - started) * 1000)
        self.runs.finish_node_run(nr, "completed", output_text=text, output_json=obj, duration_ms=duration)
        self._live.discard(nr)
        self._emit_finished(node.id, iteration, nr, text, obj, duration, 0, 0, 0.0)
        return NodeResult(text, obj, nr)

    # ---- stages (Phase 8): train / register / eval, once, after every item

    async def _run_stages(self) -> str | None:
        """Runs the stage nodes in graph order. A stage that already completed in this run is not run again
        (RESEARCH L5/L6). Returns a run status when the run stopped inside a stage (a pause), else None."""
        graph = self.graph
        nodes = {n.id: n for n in graph.nodes}
        order = [i for i in topological_order(graph) if i in self._stage_ids]
        results: dict[str, NodeResult] = {}
        carried: dict[str, dict[str, Any]] = {}  # what each stage hands on: its own answers plus what it was given
        self.item_index = STAGE_ITEM
        for nid in order:
            node = nodes[nid]
            prior = [r for r in self.runs.list_node_runs(self.run_id, STAGE_ITEM, nid) if r.status == "completed"]
            ins = [e for e in graph.edges if e.type != "loop" and e.target == nid]
            active = [e for e in ins if self._stage_edge_active(e, nodes, results)]
            if ins and not active:  # every way in is closed (an earlier stage was skipped, or its result failed the condition)
                self.runs.add_skipped(self.run_id, STAGE_ITEM, nid, 0, "들어오는 조건이 맞지 않아 건너뜀")
                self.emit("node_skipped", node_id=nid, iteration=0)
                continue
            up: dict[str, Any] = {}
            for e in active:
                src = nodes[e.source]
                if isinstance(src, ExportNode):
                    up.setdefault("data", str(self.runs.export_dir(self.run_id) / f"{src.config.name}.jsonl"))
                else:
                    up.update(carried.get(e.source, {}))
                    if isinstance(src, EvalNode) and e.source in results and results[e.source].obj:
                        up["eval"] = results[e.source].obj  # what the promotion rule judges
                    if isinstance(src, PromoteNode) and e.source in results and results[e.source].obj:
                        up["promotion"] = results[e.source].obj
            if prior:  # done before a pause or a restart: not run again, but it hands on what it was given, as it did then
                results[nid] = NodeResult(prior[-1].output_text or "", prior[-1].output_json, prior[-1].id)
                carried[nid] = {**up, **{k: v for k, v in (prior[-1].output_json or {}).items() if k in CARRIED_KEYS}}
                continue
            outcome, nr = await self._run_stage(node, up)
            if outcome.status == "paused":
                self._checkpoint("pause", nid)
                self.runs.set_status(self.run_id, "paused", paused_reason=outcome.text)
                self.emit("run_paused", reason="user", detail=outcome.text)
                return "paused"
            results[nid] = NodeResult(outcome.text, outcome.obj, nr)
            carried[nid] = {**up, **{k: v for k, v in outcome.obj.items() if k in CARRIED_KEYS}}
        return None

    def _stage_edge_active(self, e: Edge, nodes: dict[str, Node], results: dict[str, NodeResult]) -> bool:
        """A way into a stage node is open when its source ran (an export always did) and the edge condition, if any, holds
        for the source's result (the same condition language as everywhere: `promote == true`, `delta.f1_strict >= 0.01`)."""
        if isinstance(nodes[e.source], ExportNode):
            return True
        if e.source not in results:  # the source was skipped
            return False
        cond = (e.config.condition or "").strip()
        if not cond:
            return True
        try:
            return evaluate(parse_condition(cond), results[e.source].obj or {})
        except ConditionSyntaxError:
            return False

    async def _run_stage(self, node: Node, up: dict[str, Any]) -> tuple[StageOutcome, int]:
        def progress(line: str) -> None:
            if line:
                self.emit("stage_progress", node_id=node.id, line=line)

        while True:
            started = time.perf_counter()
            nr = self.runs.start_node_run(self.run_id, STAGE_ITEM, node.id, 0, runner="external" if node.type in ("train", "scicheck") else None,
                                          model=None, input_text=json.dumps(up, ensure_ascii=False), rendered_prompt=None, input_hash=None)
            self._live.add(nr)
            self.emit("node_started", node_id=node.id, iteration=0, node_run_id=nr, label=node.label, kind=node.type)
            try:
                outcome = await self._stage_call(node, up, progress)
                break
            except StageError as exc:
                msg = f"'{node.label or node.id}': {exc}"
                spent = self._stage_usage(exc.totals)
                self.runs.finish_node_run(nr, "failed", error=msg, duration_ms=int((time.perf_counter() - started) * 1000),
                                          tokens_in=spent[0], tokens_out=spent[1], cost_usd=spent[2] or None,
                                          retry_reason=exc.kind if exc.kind == "rate_limited" else None)
                self._live.discard(nr)
                self.emit("node_failed", node_id=node.id, iteration=0, error=msg, kind=exc.kind)
                if exc.kind != "rate_limited":
                    failure = NodeFailure(msg, exc.kind)
                    failure.node_id = node.id
                    raise failure from exc
                # Phase 6: wait for the limit to lift, then the same stage again (it skips what it already did)
                await self._wait_for_quota(self.registry.get("claude_code"), node, 0,
                                           RunnerError("rate_limited", str(exc), raw=exc.detail))
        duration = int((time.perf_counter() - started) * 1000)
        used = self._stage_usage(outcome.obj)
        status = "interrupted" if outcome.status == "paused" else "completed"
        self.runs.finish_node_run(nr, status, output_text=outcome.text, output_json=outcome.obj, duration_ms=duration,
                                  tokens_in=used[0], tokens_out=used[1], cost_usd=used[2] or None)
        self._live.discard(nr)
        if status == "completed":
            self._emit_finished(node.id, 0, nr, outcome.text, outcome.obj, duration, *used)
        return outcome, nr

    def _stage_usage(self, obj: dict[str, Any]) -> tuple[int, int, float]:
        """Tokens and cost a stage reports, added to the run's totals (model calls a stage made itself: scicheck steps)."""
        used = (int(obj.get("tokens_in") or 0), int(obj.get("tokens_out") or 0), float(obj.get("cost_usd") or 0.0))
        if obj.get("calls"):
            self.runs.add_usage(self.run_id, int(obj["calls"]), *used)
        return used

    async def _stage_call(self, node: Node, up: dict[str, Any], progress: Any) -> StageOutcome:
        run_dir = self.runs.run_dir(self.run_id)

        def fill(value: str) -> str:
            """`{round}` / `{best_model}` / `{best_adapter}`: what a scicheck prepare step said (stages hand it on)."""
            for key in ("round", "best_model", "best_adapter"):
                if "{" + key + "}" in value:
                    if not up.get(key):
                        raise StageError(f"'{{{key}}}' 를 채울 값이 없습니다. scicheck prepare 단계 뒤에 연결하세요.", "other")
                    value = value.replace("{" + key + "}", str(up[key]))
            return value

        if isinstance(node, ScicheckNode):
            return await run_scicheck_step(node.config, work=run_dir / "scicheck", promotion=up.get("promotion"),
                                           should_pause=lambda: self.pause_requested, progress=progress)
        if isinstance(node, TrainNode):
            raw = node.config.data.strip() or str(up.get("data") or "")
            data = self._data_path(raw)
            return await run_train(
                node.config.model_copy(update={"init_adapter": fill(node.config.init_adapter)}), data=data,
                out_dir=run_dir / "train" / node.id / "out", control_dir=run_dir / "train" / node.id / "control",
                ollama_url=None, should_pause=lambda: self.pause_requested, progress=progress)
        if isinstance(node, RegisterNode):
            raw = node.config.adapter.strip() or str(up.get("gguf") or "")
            return await run_register(node.config.model_copy(update={"model_name": fill(node.config.model_name)}),
                                      adapter=self._data_path(raw) if raw else None,
                                      work_dir=run_dir / "register" / node.id, ollama_url=None, progress=progress)
        if isinstance(node, PromoteNode):
            return run_promote(node.config, up.get("eval"))
        assert isinstance(node, EvalNode)
        cfg = node.config
        warnings: list[str] = []
        raw = cfg.path.strip() or str(up.get("data") or "")
        if cfg.preset == "scicheck-dev":
            raw = ""  # the frozen dev split of scicheck-distill, read where it lives
        elif not cfg.path.strip():
            warnings.append("평가 세트를 따로 지정하지 않아 학습에 쓴 데이터로 평가했습니다. 새 모델에 유리하게 나옵니다.")
        return await run_eval(cfg, registry=self.registry, data=self._data_path(raw), baseline=fill(cfg.baseline_model),
                              model=fill(cfg.model.strip()) or str(up.get("model") or ""), out_file=run_dir / "eval" / f"{node.id}.jsonl",
                              work_dir=run_dir / "eval" / node.id, progress=progress, warnings=warnings)

    def _data_path(self, raw: str) -> Path:
        """A path of a stage node: absolute as it is, relative to the data folder otherwise."""
        p = Path(raw) if raw else Path()
        return p if p.is_absolute() or not raw else self.data_dir / p

    # ---- human

    async def _run_human(self, node: HumanNode, iteration: int, inputs: dict[str, str]) -> NodeResult:
        """Asks a person (approve / reject). A recorded decision is reused instead of asking again (RESEARCH L6):
        the same item and pass (resume, branch), or — with `once_per_run` — any earlier approval in this run."""
        cfg = node.config
        started = time.perf_counter()
        input_text = render_inputs("", inputs)
        passthrough = next(iter(inputs.values())) if len(inputs) == 1 else input_text
        nr = self.runs.start_node_run(self.run_id, self.item_index, node.id, iteration, runner=None, model=None,
                                      input_text=input_text, rendered_prompt=None, input_hash=None)
        self._live.add(nr)
        self.emit("node_started", node_id=node.id, iteration=iteration, node_run_id=nr, label=node.label, kind="human")

        prior = self.runs.find_decision(self.run_id, node.id, self.item_index, iteration=iteration)
        source = "reused"
        if prior is None and self.config.auto_approve:
            self.runs.add_decision(self.run_id, node.id, self.item_index, "approve", "", "auto", iteration)
            prior = self.runs.find_decision(self.run_id, node.id, self.item_index, iteration=iteration)
            source = "auto"
        if prior is None and cfg.once_per_run:
            prior = self.runs.find_decision(self.run_id, node.id, decision="approve")
            if prior is not None:
                source = "auto"
                self.runs.add_decision(self.run_id, node.id, self.item_index, "approve", "", "auto", iteration)
        if prior is not None:
            decision, note = prior.decision, prior.note
        else:
            source = "user"
            pending = PendingHuman(node_id=node.id, item_index=self.item_index, iteration=iteration, label=node.label or node.id,
                                   message=cfg.message, input_text=input_text, node_run_id=nr)
            self.runs.set_node_status(nr, "waiting_human")
            self.runs.set_status(self.run_id, "waiting_human")
            self.emit("waiting_human", node_id=node.id, iteration=iteration, node_run_id=nr, label=pending.label,
                      message=cfg.message, input=input_text[:PREVIEW_CHARS], input_truncated=len(input_text) > PREVIEW_CHARS)
            decision, note = await self.gate.wait(self.run_id, pending)  # the API has recorded the decision by now
            self.runs.set_status(self.run_id, "running")
            self.runs.set_node_status(nr, "running")
        duration = int((time.perf_counter() - started) * 1000)
        info = {"decision": decision, "source": source, "note": note}
        self.emit("human_decided", node_id=node.id, iteration=iteration, node_run_id=nr, decision=decision, source=source, note=note)
        if decision == "reject":
            message = f"사람이 반려했습니다.{f' 메모: {note}' if note else ''}"
            self.runs.finish_node_run(nr, "rejected", output_json=info, error=message, duration_ms=duration)
            self._live.discard(nr)
            self.emit("node_rejected", node_id=node.id, iteration=iteration, node_run_id=nr, note=note, error=message)
            raise ItemRejected(node.id, note)
        self.runs.finish_node_run(nr, "completed", output_text=passthrough, output_json=info, duration_ms=duration)
        self._live.discard(nr)
        self._emit_finished(node.id, iteration, nr, passthrough, info, duration, 0, 0, 0.0)
        return NodeResult(passthrough, info, nr)

    # ---- router

    def _run_router(self, node: RouterNode, iteration: int, inputs: dict[str, str]) -> NodeResult:
        """Picks the outgoing edge of the first rule whose condition holds for the JSON output that feeds the router
        (else `default_edge`, else none: the targets are skipped). The input text goes on unchanged."""
        cfg = node.config
        started = time.perf_counter()
        input_text = render_inputs("", inputs)
        passthrough = next(iter(inputs.values())) if len(inputs) == 1 else input_text
        nr = self.runs.start_node_run(self.run_id, self.item_index, node.id, iteration, runner=None, model=None,
                                      input_text=input_text, rendered_prompt=None, input_hash=None)
        self._live.add(nr)
        self.emit("node_started", node_id=node.id, iteration=iteration, node_run_id=nr, label=node.label, kind="router")
        data: dict[str, Any] | None = None
        for e in self._fwd_in[node.id]:  # the first input that arrived with a JSON object
            res = self._results.get(e.source)
            if res is not None and res.obj is not None and e.source in self.state.done and self.state.edge_active.get(e.id):
                data = res.obj
                break
        out_ids = {e.id for e in self._fwd_out[node.id]}
        chosen: str | None = None
        rule_no: int | None = None
        why = "맞는 규칙이 없고 기본 연결도 없어 어느 쪽으로도 보내지 않았습니다."
        if data is not None:
            for i, rule in enumerate(cfg.rules):
                if rule.edge not in out_ids:
                    continue
                try:
                    ok = evaluate(parse_condition(rule.condition), data)
                except ConditionSyntaxError:
                    ok = False
                if ok:
                    chosen, rule_no, why = rule.edge, i, f"규칙 {i + 1} ({rule.condition.strip()})이 맞아 그 선으로 보냅니다."
                    break
        if chosen is None and cfg.default_edge in out_ids:
            chosen = cfg.default_edge
            why = ("입력에 JSON 객체가 없어" if data is None else "맞는 규칙이 없어") + f" 기본 연결 {chosen} 로 보냅니다."
        target = next((e.target for e in self._fwd_out[node.id] if e.id == chosen), None)
        obj = {"edge": chosen, "rule": rule_no, "target": target, "reason": why}
        duration = int((time.perf_counter() - started) * 1000)
        self.runs.finish_node_run(nr, "completed", output_text=passthrough, output_json=obj, duration_ms=duration)
        self._live.discard(nr)
        self._emit_finished(node.id, iteration, nr, passthrough, obj, duration, 0, 0, 0.0)
        return NodeResult(passthrough, obj, nr)

    # ---- export

    def _run_export(self, node: ExportNode, iteration: int, inputs: dict[str, str]) -> NodeResult:
        cfg = node.config
        started = time.perf_counter()
        input_text = render_inputs("", inputs)
        nr = self.runs.start_node_run(self.run_id, self.item_index, node.id, iteration, runner=None, model=None,
                                      input_text=input_text, rendered_prompt=None, input_hash=None)
        self._live.add(nr)
        self.emit("node_started", node_id=node.id, iteration=iteration, node_run_id=nr, label=node.label, kind="export")
        try:
            example, reason = self._export_example(cfg)
            written, line_no, path = False, None, None
            if example is not None:
                written, line_no, path, reason = self._append_export(cfg, example)
        except OSError as exc:
            self.runs.finish_node_run(nr, "failed", error=f"내보내기 파일을 쓸 수 없습니다: {exc}")
            self._live.discard(nr)
            self.emit("node_failed", node_id=node.id, iteration=iteration, error=str(exc), kind="other")
            raise NodeFailure(f"'{node.label or node.id}': 내보내기 파일을 쓸 수 없습니다: {exc}") from exc
        exported = example is not None
        text = json.dumps(example, ensure_ascii=False) if exported else reason
        obj = {"exported": exported, "reason": reason, "line": line_no, "file": path, "name": cfg.name}
        duration = int((time.perf_counter() - started) * 1000)
        self.runs.finish_node_run(nr, "completed", output_text=text, output_json=obj, duration_ms=duration)
        self._live.discard(nr)
        self._emit_finished(node.id, iteration, nr, text, obj, duration, 0, 0, 0.0)
        return NodeResult(text, obj, nr)

    def _export_example(self, cfg: ExportConfig) -> tuple[dict[str, Any] | None, str]:
        """The training example of the current item, or (None, why not)."""
        usable = ("completed", "reused")
        src_rows = [r for r in self.runs.list_node_runs(self.run_id, self.item_index, cfg.source_node) if r.status in usable]
        if not src_rows:
            return None, "내보낼 정거장이 이 항목에서 실행되지 않아 내보내지 않았습니다."
        judge: dict[str, Any] | None = None
        if cfg.score_node.strip():
            rows = [r for r in self.runs.list_node_runs(self.run_id, self.item_index, cfg.score_node) if r.status in usable]
            judge = rows[-1].output_json if rows else None
        if cfg.condition.strip():
            if judge is None:
                return None, "조건을 판정할 점수 정거장의 출력이 없어 내보내지 않았습니다."
            try:
                ok = evaluate(parse_condition(cfg.condition), judge)
            except ConditionSyntaxError:
                ok = False
            if not ok:
                return None, f"조건 '{cfg.condition.strip()}'에 맞지 않아 내보내지 않았습니다."
        first, last = src_rows[0], src_rows[-1]
        asked = first if cfg.input_of == "first" else last
        prompt = asked.rendered_prompt or ""
        answer = last.output_text or ""
        if cfg.format == "pair":
            return {"input": prompt, "output": answer, "score": _number((judge or {}).get("score"))}, ""
        node = self._nodes.get(cfg.source_node)
        system = node.config.role if isinstance(node, SessionNode) else ""
        system = system if asked.rendered_system is None else asked.rendered_system
        messages: list[dict[str, str]] = [{"role": "system", "content": system}] if system.strip() else []
        messages += [{"role": "user", "content": prompt}, {"role": "assistant", "content": answer}]
        return {"messages": messages}, ""

    def _append_export(self, cfg: ExportConfig, example: dict[str, Any]) -> tuple[bool, int | None, str, str]:
        """Appends one line to the export file. An item is written once per file: after a crash the node runs
        again, and the manifest tells that this item is already in. Returns (written, line number, path, reason)."""
        d = self.runs.export_dir(self.run_id)
        d.mkdir(parents=True, exist_ok=True)
        target, manifest = d / f"{cfg.name}.jsonl", d / f"{cfg.name}.manifest.json"
        rel = target.relative_to(self.data_dir).as_posix()
        try:
            seen: list[int] = json.loads(manifest.read_text(encoding="utf-8")).get("items", [])
        except (OSError, ValueError):
            seen = []
        if self.item_index in seen:
            return False, None, rel, "이 항목은 이미 내보냈습니다."
        with target.open("a", encoding="utf-8", newline="\n") as fh:
            fh.write(json.dumps(example, ensure_ascii=False) + "\n")
        manifest.write_text(json.dumps({"items": [*seen, self.item_index]}), encoding="utf-8")
        lines = sum(1 for ln in target.read_text(encoding="utf-8").splitlines() if ln.strip())
        return True, lines, rel, ""

    # ---- session

    async def _run_session(self, node: SessionNode, iteration: int, inputs: dict[str, str], *,
                           override: tuple[str, str, str | None] | None = None) -> NodeResult:
        """`override` = (input_text, rendered_prompt, rendered_system) of a recorded run: used as is instead of
        rendering `inputs`."""
        cfg = node.config
        if override is not None:
            input_text, rendered, recorded_system = override
            system = cfg.role if recorded_system is None else recorded_system
        else:
            labels = {n.id: n.label or n.id for n in self.graph.nodes}
            aliases, _ = input_aliases([(e.config.as_ or e.source, labels[e.source]) for e in self.graph.edges if e.target == node.id])
            rendered = render_inputs(cfg.input_template, inputs, aliases)
            input_text = render_inputs("", inputs)
            system = render_role(cfg.role, inputs, aliases)
        sent_system = system if system != cfg.role else None  # recorded only when values were put into the role
        params = dict(cfg.params)
        if cfg.runner == "ollama" and self.config.seed is not None:
            params.setdefault("seed", self.config.seed)  # the run's seed, unless the node fixed its own
        try:
            runner = self.registry.get(cfg.runner)
            workdir = self._workdir(cfg.workdir)
            version = await runner.version()
        except (RunnerError, NodeFailure) as exc:
            kind = exc.kind
            nr = self.runs.start_node_run(self.run_id, self.item_index, node.id, iteration, runner=cfg.runner,
                                          model=cfg.model, input_text=input_text, rendered_prompt=rendered, input_hash=None,
                                          rendered_system=sent_system)
            self.runs.finish_node_run(nr, "failed", error=str(exc))
            self.emit("node_failed", node_id=node.id, iteration=iteration, error=str(exc), kind=kind)
            raise NodeFailure(f"'{node.label or node.id}': {exc}", kind) from exc

        ihash = input_hash(rendered, system, cfg.model, params, cfg.runner, version, cfg.output_format, cfg.output_schema)
        replayable = runner.deterministic(params)
        timeout = params.get("timeout_s")
        call = RunnerInput(
            model=cfg.model, system=system, prompt=rendered, output_format=cfg.output_format,
            output_schema=cfg.output_schema, params=params, workdir=workdir,
            allowed_tools=cfg.allowed_tools, iteration=iteration,
            **({"timeout_s": int(timeout)} if isinstance(timeout, (int, float)) and timeout > 0 else {}),
        )
        while True:
            lease = await self._admit(runner, cfg.model, node, iteration)
            try:
                nr = self.runs.start_node_run(self.run_id, self.item_index, node.id, iteration, runner=cfg.runner, model=cfg.model,
                                              input_text=input_text, rendered_prompt=rendered, input_hash=ihash, replayable=replayable,
                                              rendered_system=sent_system)
                self._live.add(nr)
                self.emit("node_started", node_id=node.id, iteration=iteration, node_run_id=nr, label=node.label,
                          kind="session", runner=cfg.runner, model=cfg.model, replayable=replayable,
                          local=bool(lease and lease.local), size_mb=lease.size_mb if lease and lease.local else None)
                started = time.perf_counter()
                try:
                    out = await runner.run(call)
                    failure: RunnerError | None = None
                except RunnerError as exc:
                    out, failure = None, exc
            finally:
                if lease is not None and self.resources is not None:
                    await self.resources.release(lease)
            if failure is None:
                break
            duration = int((time.perf_counter() - started) * 1000)
            self.runs.finish_node_run(nr, "failed", raw_response=failure.raw, error=str(failure), duration_ms=duration, retry_reason=failure.kind)
            self.runs.add_usage(self.run_id, 1, 0, 0, 0.0)  # the call was made even though it failed
            self._live.discard(nr)
            self.emit("node_failed", node_id=node.id, iteration=iteration, error=str(failure), kind=failure.kind)
            if failure.kind != "rate_limited":
                raise NodeFailure(f"'{node.label or node.id}': {failure}", failure.kind) from failure
            await self._wait_for_quota(runner, node, iteration, failure)  # then the same call again, as a new node run

        assert out is not None
        u = out.usage
        self.runs.finish_node_run(
            nr, "completed", output_text=out.text, output_json=out.json_, raw_response=out.raw,
            retry_reason="; ".join(out.retry_reasons) or None, attempt=out.attempts,
            tokens_in=u.input_tokens, tokens_out=u.output_tokens, cost_usd=u.cost_usd, duration_ms=out.duration_ms,
        )
        self.runs.add_usage(self.run_id, out.attempts, u.input_tokens, u.output_tokens, u.cost_usd or 0.0)
        self._live.discard(nr)
        self._emit_finished(node.id, iteration, nr, out.text, out.json_, out.duration_ms,
                            u.input_tokens, u.output_tokens, u.cost_usd, attempts=out.attempts)
        return NodeResult(out.text, out.json_, nr)

    # ---- resources and usage limits (Phase 6)

    async def _admit(self, runner: Runner, model: str, node: SessionNode, iteration: int) -> Lease | None:
        """Waits until the scheduler lets this call start (concurrency, local model memory). No scheduler: starts at once."""
        if self.resources is None:
            return None

        def waiting(reason: str) -> None:
            self.emit("node_waiting", node_id=node.id, iteration=iteration, label=node.label, reason=reason)

        return await self.resources.acquire(runner, model, run_id=self.run_id, node_id=node.id, on_wait=waiting)

    async def _wait_for_quota(self, runner: Runner, node: SessionNode, iteration: int, exc: RunnerError) -> None:
        """A usage limit was hit: save the state, wait (until the time the message names, else check the runner every
        `quota_retry_minutes`), then return so the call is made again. Cancelling the run ends the wait."""
        interval = self.settings().quota_retry_minutes * 60
        raw = exc.raw if isinstance(exc.raw, str) else json.dumps(exc.raw, ensure_ascii=False, default=str) if exc.raw is not None else ""
        resume_at = parse_reset_time(f"{exc.message}\n{raw[:2000]}", self.clock.now())
        explicit = resume_at is not None
        if resume_at is None:
            resume_at = self.clock.now() + timedelta(seconds=interval)
        if self.rerun_of is None:
            self._checkpoint("quota", node.id)
        reason = f"사용량 한도에 걸려 기다립니다: {exc.message[:200]}"
        self.runs.set_status(self.run_id, "waiting_quota", paused_reason=reason, resume_at=resume_at)
        self.emit("waiting_quota", node_id=node.id, iteration=iteration, resume_at=resume_at.isoformat(), explicit=explicit, reason=reason)
        while True:
            remaining = (resume_at - self.clock.now()).total_seconds()
            if remaining > 0:
                await self.clock.sleep(remaining)
            if explicit:
                break
            health = await runner.health()
            if health.available:
                break
            resume_at = self.clock.now() + timedelta(seconds=interval)  # still not usable: look again later
            self.runs.set_status(self.run_id, "waiting_quota", paused_reason=reason, resume_at=resume_at)
            self.emit("waiting_quota", node_id=node.id, iteration=iteration, resume_at=resume_at.isoformat(), explicit=False,
                      reason=health.message or reason)
        self.runs.set_status(self.run_id, "running")
        self.emit("quota_resumed", node_id=node.id, iteration=iteration)

    def settings(self) -> Settings:
        return self.resources.settings.get() if self.resources is not None else Settings()
    def _emit_finished(self, node_id: str, iteration: int, nr: int, text: str, obj: dict[str, Any] | None,
                       duration_ms: int, tokens_in: int, tokens_out: int, cost: float | None, attempts: int = 1) -> None:
        self.emit(
            "node_finished", node_id=node_id, iteration=iteration, node_run_id=nr,
            output=text[:PREVIEW_CHARS], output_truncated=len(text) > PREVIEW_CHARS, output_json=obj,
            usage={"input_tokens": tokens_in, "output_tokens": tokens_out, "cost_usd": cost},
            duration_ms=duration_ms, attempts=attempts,
        )
