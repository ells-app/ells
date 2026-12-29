"""Runs experiments: A and B (or A and A) go through the same items, one single-item run at a time, alternating
A1, B1, A2, B2 ... so that drift over time (rate limits, a warm model, a busy machine) hits both arms alike.

Every unit is an ordinary run (kind `run`) with one item, so the run history shows it like any other; the table
`experiment_runs` links it to the experiment. Human nodes answer "approve" by themselves (`RunConfig.auto_approve`).
"""

import asyncio
import logging
from pathlib import Path

from ..graph.schema import DatasetConfig, DatasetNode, GraphBody, SessionNode
from ..graph.validate import validate_graph
from ..runtime.items import DatasetError, ItemSpec, load_items, plan_items, save_items
from ..runtime.models import RunConfig
from ..runtime.service import GraphInvalid, GraphNotFound, RunService
from ..storage.graphs import GraphStore
from ..storage.models import ExperimentRow
from ..storage.runs import RunStore, _utc
from .ablation import ablate, build_ablation_result
from .analysis import METRICS, apply_sample_floor, build_result, unit_values
from .models import (
    Arm,
    ExperimentCreate,
    ExperimentDetail,
    ExperimentResult,
    ExperimentSummary,
    NoiseOut,
    TuneApplied,
    UnitOut,
    Variant,
)
from .stats import split_items
from .store import ExperimentStore
from .tuner import GreedyTuner, TuneContext, TuneOutcome, Tuner, Vals, build_tune_result, with_model

log = logging.getLogger(__name__)

FINISHED_RUN = ("completed", "failed", "paused_budget")  # a unit whose run ended like this is not run again
SEED_OFFSET_AA = 10_000  # A/A: the two arms must not share a seed, or a seeded model would repeat itself exactly
RESUMABLE = ("paused_budget", "interrupted")


class ExperimentNotFound(LookupError):
    pass


class ExperimentRefused(ValueError):
    """The request cannot be done (HTTP 422)."""


class ExperimentConflict(Exception):
    """Not possible in the experiment's current state (HTTP 409)."""


class ConflictMissing(ExperimentConflict):
    def __init__(self, node_id: str):
        super().__init__(f"그래프가 그 사이 바뀌어 노드 '{node_id}' 를 찾을 수 없습니다. 적용하지 않았습니다.")


class _PauseBudget(Exception):
    """The whole-experiment cost limit was reached: the experiment pauses (resumable), it does not fail."""


class _TuneCtx:
    """What a `Tuner` sees of the experiment: measure a graph on some items, and how much run budget is left."""

    def __init__(self, svc: "ExperimentService", exp_id: str, cfg: ExperimentCreate, base: GraphBody, base_name: str,
                 items: list[ItemSpec], explore: list[int], confirm: list[int], split: bool, label: str):
        assert cfg.tune is not None
        self.svc, self.exp_id, self.cfg, self.base, self.base_name = svc, exp_id, cfg, base, base_name
        self.spec = cfg.tune
        self.explore, self.confirm, self.split, self.label = explore, confirm, split, label
        self.metric_key = "score"
        self._items = {s.index: s for s in items}
        self._done = {(u.arm, u.item_index, u.epoch): u for u in svc.store.units(exp_id)}
        self._arms: dict[str, Arm] = {"base": cfg.a}
        self._position = len(self._done)
        self.runs_used = 0  # what the search has used so far, counting reused runs too (so a resumed search decides the same way)

    def can_afford(self, runs: int) -> bool:
        return self.spec.max_runs is None or self.runs_used + runs <= self.spec.max_runs

    async def measure(self, arm: str, body: GraphBody, indexes: list[int]) -> Vals:
        svc, cfg = self.svc, self.cfg
        out: Vals = {}
        for idx in indexes:
            self.runs_used += 1
            prior = self._done.get((arm, idx, 0))
            summary = svc.runs.get_summary(prior.run_id) if prior is not None else None
            if prior is not None and summary is not None and summary.status in FINISHED_RUN:
                run_id = prior.run_id
            else:
                if cfg.max_cost_usd is not None and svc._cost(self.exp_id) >= cfg.max_cost_usd:
                    raise _PauseBudget(f"실험 비용 상한 ${cfg.max_cost_usd:g}에 도달했습니다. 상한을 올려 이어할 수 있습니다.")
                if arm not in self._arms:
                    rec = svc.graphs.create(body.model_copy(update={"name": f"{self.base_name} (튜닝 {len(self._arms)})"}), hidden=True)
                    self._arms[arm] = Arm(graph_id=rec.id, version=rec.version)
                target = self._arms[arm]
                run_cfg = RunConfig(seed=cfg.seed, auto_approve=True, skip_stages=True, **cfg.run.model_dump())
                run_id = svc.run_service.start(target.graph_id, target.version, run_cfg, items=[self._items[idx]])
                svc.store.put_unit(self.exp_id, arm, idx, 0, run_id, self._position)
                self._position += 1
                await svc.run_service.wait(run_id)
            out[idx] = unit_values(svc.runs, run_id, idx, cfg.metric.node_id if cfg.metric else None, cfg.metric.field if cfg.metric else "score")
        return out

    async def report(self, outcome: TuneOutcome) -> None:
        self.svc._store_tune(self.exp_id, self, outcome, None, None)


class ExperimentService:
    tuner: Tuner = GreedyTuner()  # the search strategy; swap it to try another explorer

    def __init__(self, store: ExperimentStore, graphs: GraphStore, runs: RunStore, run_service: RunService, data_dir: Path):
        self.store = store
        self.graphs = graphs
        self.runs = runs
        self.run_service = run_service
        self.data_dir = data_dir
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._closing = False
        self.store.interrupt_unfinished()

    # ------------------------------------------------------------------ create

    def _body(self, arm: Arm) -> tuple[GraphBody, str, int]:
        rec = self.graphs.get(arm.graph_id, arm.version)
        if rec is None:
            raise GraphNotFound(arm.graph_id)
        return GraphBody(name=rec.name, nodes=rec.nodes, edges=rec.edges), rec.name, rec.version

    def create(self, req: ExperimentCreate) -> str:
        """Checks the request, fixes the items and starts the experiment in the background (needs a running event loop)."""
        a_body, a_name, a_ver = self._body(req.a)
        if req.kind in ("ablation", "tune"):
            b_arm = Arm(graph_id=req.a.graph_id, version=a_ver)
            b_body, b_ver = a_body, a_ver
        else:
            b_arm = req.a if req.kind == "aa" or req.b is None else req.b
            b_body, _b_name, b_ver = self._body(b_arm)
        a_arm = Arm(graph_id=req.a.graph_id, version=a_ver)
        b_arm = Arm(graph_id=b_arm.graph_id, version=a_ver if req.kind in ("aa", "ablation", "tune") else b_ver)
        for label, body in (("A", a_body), ("B", b_body)):
            errors = [i for i in validate_graph(body) if i.level == "error"]
            if errors:
                raise ExperimentRefused(f"{label} 그래프에 오류가 있어 실험할 수 없습니다: {errors[0].message}")
            if not any(isinstance(n, DatasetNode) for n in body.nodes):
                raise ExperimentRefused(f"{label} 그래프에 데이터셋 노드가 없습니다. 실험은 항목 목록이 있는 그래프에서만 할 수 있습니다.")
            if req.metric and not any(n.id == req.metric.node_id for n in body.nodes):
                raise ExperimentRefused(f"{label} 그래프에 지표 노드 '{req.metric.node_id}' 가 없습니다.")
        ds_cfg: DatasetConfig = req.dataset_override or next(n.config for n in a_body.nodes if isinstance(n, DatasetNode))
        try:
            items = plan_items(ds_cfg, self.data_dir, req.n, req.seed)
        except DatasetError as exc:
            raise ExperimentRefused(str(exc)) from exc
        resolved = req.model_copy(update={"a": a_arm, "b": b_arm})
        if req.kind == "tune":
            self._check_tune(req, a_body, items)
        if req.kind == "ablation":
            resolved = resolved.model_copy(update={"variants": self._variants(req, a_body, a_name)})
        exp_id = self.store.create(resolved)
        save_items(self._dir(exp_id), items)
        self._start(exp_id)
        return exp_id

    @staticmethod
    def _check_tune(req: ExperimentCreate, base: GraphBody, items: list[ItemSpec]) -> None:
        if req.tune is None:
            raise ExperimentRefused("튜닝에는 tune 설정(목표 점수·튜닝할 노드·후보 모델)이 필요합니다.")
        if req.metric is None:
            raise ExperimentRefused("튜닝에는 점수를 읽을 지표(metric)가 필요합니다.")
        sessions = {n.id for n in base.nodes if isinstance(n, SessionNode)}
        bad = [n for n in req.tune.nodes if n not in sessions]
        if bad:
            raise ExperimentRefused(f"튜닝할 수 없는 노드입니다(세션 노드만 가능): {', '.join(bad)}")
        explore, _confirm, _split = split_items(sorted(s.index for s in items), req.holdout_ratio, req.seed)
        if req.tune.max_runs is not None and req.tune.max_runs < len(explore):
            raise ExperimentRefused(f"실행 횟수 예산({req.tune.max_runs})이 기준 그래프를 탐색 항목({len(explore)}개)에 한 번 돌리기에도 모자랍니다.")

    def _variants(self, req: ExperimentCreate, base: GraphBody, base_name: str) -> list[Variant]:
        """One graph per node to take out (stored hidden, so every run of it is a normal run), or why that node is skipped."""
        wanted = req.candidates if req.candidates is not None else [n.id for n in base.nodes if n.removable]
        if not wanted:
            raise ExperimentRefused("절제할 노드가 없습니다. 제거해도 되는 노드를 \"제거 가능\" 으로 표시하거나 candidates 를 지정하세요.")
        labels = {n.id: n.label.strip() or n.id for n in base.nodes}
        protect = {req.metric.node_id} if req.metric else set()
        out: list[Variant] = []
        for node_id in dict.fromkeys(wanted):
            body, why = ablate(base, node_id, protect=protect)
            if body is None:
                out.append(Variant(node_id=node_id, label=labels.get(node_id, node_id), skipped=why))
                continue
            rec = self.graphs.create(body.model_copy(update={"name": f"{base_name} − {labels[node_id]} (절제)"}), hidden=True)
            out.append(Variant(node_id=node_id, label=labels[node_id], graph_id=rec.id, version=rec.version))
        if not any(v.graph_id for v in out):
            raise ExperimentRefused("절제할 수 있는 노드가 없습니다: " + " / ".join(v.skipped for v in out))
        return out

    @staticmethod
    def _arms(cfg: ExperimentCreate) -> list[tuple[str, Arm]]:
        """(arm key, graph) in the order they run for each item. A/B: a, b. Ablation: the full graph, then one per node taken out."""
        if cfg.kind == "ablation":
            return [("a", cfg.a)] + [(f"x:{v.node_id}", Arm(graph_id=v.graph_id, version=v.version)) for v in cfg.variants if v.graph_id]
        return [("a", cfg.a), ("b", cfg.b or cfg.a)]

    def _dir(self, exp_id: str) -> Path:
        return self.data_dir / "experiments" / exp_id

    def _start(self, exp_id: str) -> None:
        task = asyncio.create_task(self._loop(exp_id), name=f"experiment-{exp_id}")
        self._tasks[exp_id] = task
        task.add_done_callback(lambda _t, i=exp_id: self._tasks.pop(i, None))

    # ------------------------------------------------------------------ the loop

    @staticmethod
    def _order(items: list[ItemSpec], epochs: int, arms: list[str]) -> list[tuple[int, ItemSpec, str]]:
        return [(e, spec, arm) for e in range(epochs) for spec in items for arm in arms]

    def _cost(self, exp_id: str) -> float:
        total = 0.0
        for u in self.store.units(exp_id):
            s = self.runs.get_summary(u.run_id)
            total += s.cost_usd if s else 0.0
        return total

    async def _loop(self, exp_id: str) -> None:
        row = self.store.get(exp_id)
        assert row is not None
        cfg = ExperimentCreate.model_validate_json(row.config_json)
        items = load_items(self._dir(exp_id)) or []
        done = {(u.arm, u.item_index, u.epoch): u for u in self.store.units(exp_id)}
        self.store.set_status(exp_id, "running")
        try:
            if cfg.kind == "tune":
                await self._tune(exp_id, cfg, items)
                return
            targets = dict(self._arms(cfg))
            for pos, (epoch, spec, arm) in enumerate(self._order(items, cfg.epochs, list(targets))):
                prior = done.get((arm, spec.index, epoch))
                if prior is not None:
                    s = self.runs.get_summary(prior.run_id)
                    if s is not None and s.status in FINISHED_RUN:
                        continue
                if cfg.max_cost_usd is not None and self._cost(exp_id) >= cfg.max_cost_usd:
                    self.store.set_status(exp_id, "paused_budget", paused_reason=f"실험 비용 상한 ${cfg.max_cost_usd:g}에 도달했습니다. 상한을 올려 이어할 수 있습니다.")
                    return
                target = targets[arm]
                seed = cfg.seed + epoch + (SEED_OFFSET_AA if cfg.kind == "aa" and arm == "b" else 0)
                run_cfg = RunConfig(seed=seed, auto_approve=True, skip_stages=True, **cfg.run.model_dump())
                run_id = self.run_service.start(target.graph_id, target.version, run_cfg, items=[spec])
                self.store.put_unit(exp_id, arm, spec.index, epoch, run_id, pos)
                await self.run_service.wait(run_id)
            self._finish(exp_id, cfg, items)
        except asyncio.CancelledError:
            if not self._closing:
                self.store.set_status(exp_id, "cancelled")
            raise
        except _PauseBudget as exc:
            self.store.set_status(exp_id, "paused_budget", paused_reason=str(exc))
        except GraphInvalid as exc:
            self.store.set_status(exp_id, "failed", error=str(exc))
        except Exception as exc:  # a bug must still end the experiment visibly
            log.exception("experiment %s crashed", exp_id)
            self.store.set_status(exp_id, "failed", error=f"내부 오류: {type(exc).__name__}: {exc}")

    async def _tune(self, exp_id: str, cfg: ExperimentCreate, items: list[ItemSpec]) -> None:
        assert cfg.tune is not None
        base, base_name, _ver = self._body(cfg.a)
        explore, confirm, split = split_items(sorted(s.index for s in items), cfg.holdout_ratio, cfg.seed)
        label = next(m[1] for m in METRICS if m[0] == "score")
        ctx = _TuneCtx(self, exp_id, cfg, base, base_name, items, explore, confirm, split, label)
        outcome = await self.tuner.tune(ctx)
        confirm_base = confirm_final = None
        if split and any(t.adopted for t in outcome.trials) and ctx.can_afford(2 * len(confirm)):
            confirm_base = await ctx.measure("base", base, confirm)
            confirm_final = await ctx.measure("final", outcome.final, confirm)
        self._store_tune(exp_id, ctx, outcome, confirm_base, confirm_final)
        self.store.set_status(exp_id, "completed")

    def _store_tune(self, exp_id: str, ctx: "_TuneCtx", outcome: TuneOutcome, confirm_base: Vals | None, confirm_final: Vals | None) -> None:
        assert ctx.cfg.tune is not None
        tune = build_tune_result(ctx.cfg.tune, outcome, seed=ctx.cfg.seed, explore=ctx.explore, confirm=ctx.confirm, split=ctx.split,
                                 confirm_base=confirm_base, confirm_final=confirm_final, metric_label=ctx.label, runs_used=ctx.runs_used)
        result = ExperimentResult(items_total=len(ctx.explore) + len(ctx.confirm), items_paired=len(ctx.explore), headline=tune.headline)
        result.tune = tune
        self.store.set_result(exp_id, result.model_dump(mode="json"))

    def _finish(self, exp_id: str, cfg: ExperimentCreate, items: list[ItemSpec]) -> None:
        result = self._result(exp_id, cfg, items)
        self.store.set_result(exp_id, result.model_dump(mode="json"))
        self.store.set_status(exp_id, "completed")

    # ------------------------------------------------------------------ results

    def _names(self, cfg: ExperimentCreate) -> tuple[str, str]:
        def one(arm: Arm) -> str:
            rec = self.graphs.get(arm.graph_id, arm.version)
            return f"{rec.name} v{rec.version}" if rec else arm.graph_id

        return one(cfg.a), one(cfg.b or cfg.a)

    def _noise(self, cfg: ExperimentCreate) -> NoiseOut | None:
        """The noise of the newest finished A/A of A's graph version, if any (looked up each time: an A/A may finish later)."""
        noise = None
        if cfg.kind == "ab":
            aa = self.store.latest_completed_aa(cfg.a.graph_id, cfg.a.version or 0,
                                                cfg.metric.node_id if cfg.metric else None, cfg.metric.field if cfg.metric else "score")
            stored = ExperimentResult.model_validate_json(aa.result_json) if aa is not None and aa.result_json else None
            main = next((m for m in stored.metrics if m.key == ("score" if cfg.metric else "pass_rate")), None) if stored else None
            if main is not None and main.stats.ci_low is not None and main.stats.ci_high is not None and aa is not None:
                noise = NoiseOut(experiment_id=aa.id, half_width=(main.stats.ci_high - main.stats.ci_low) / 2.0, n=main.stats.n)
        return noise

    def _result(self, exp_id: str, cfg: ExperimentCreate, items: list[ItemSpec]) -> ExperimentResult:
        units = [(u.arm, u.item_index, u.epoch, u.run_id) for u in self.store.units(exp_id)]
        if cfg.kind == "tune":  # the search writes its own progress as it goes
            row = self.store.get(exp_id)
            return ExperimentResult.model_validate_json(row.result_json) if row is not None and row.result_json else ExperimentResult()
        if cfg.kind == "ablation":
            return build_ablation_result(self.runs, cfg, items, units)
        noise = self._noise(cfg)
        return build_result(self.runs, cfg, items, units, b_name=self._names(cfg)[1], noise=noise)

    # ------------------------------------------------------------------ reading

    def _summary(self, row: ExperimentRow, cfg: ExperimentCreate, n_items: int) -> ExperimentSummary:
        units = self.store.units(row.id)
        finished = 0
        cost = 0.0
        for u in units:
            s = self.runs.get_summary(u.run_id)
            if s is not None:
                cost += s.cost_usd
                finished += 1 if s.status in FINISHED_RUN else 0
        a_name, b_name = self._names(cfg)
        return ExperimentSummary(
            id=row.id, kind=row.kind, name=row.name, status=row.status, created_at=_utc(row.created_at), finished_at=_utc(row.finished_at),
            a=cfg.a, b=cfg.b or cfg.a, a_name=a_name, b_name=b_name, n=n_items, epochs=cfg.epochs, metric=cfg.metric,
            units_total=self._units_total(cfg, n_items), units_done=finished, cost_usd=cost, error=row.error,
            paused_reason=row.paused_reason, archived=bool(row.archived), resumable=row.status in RESUMABLE and row.id not in self._tasks,
        )

    @staticmethod
    def _units_total(cfg: ExperimentCreate, n_items: int) -> int:
        if cfg.kind == "tune" and cfg.tune is not None:  # an upper bound: the search stops at the first good model of each node
            explore, confirm, split = split_items(list(range(n_items)), cfg.holdout_ratio, cfg.seed)
            most = len(explore) * (1 + len(cfg.tune.nodes) * len(cfg.tune.models)) + (2 * len(confirm) if split else 0)
            return min(most, cfg.tune.max_runs) if cfg.tune.max_runs else most
        return n_items * cfg.epochs * len(ExperimentService._arms(cfg))

    def _parse(self, row: ExperimentRow) -> tuple[ExperimentCreate, list[ItemSpec]]:
        return ExperimentCreate.model_validate_json(row.config_json), load_items(self._dir(row.id)) or []

    def list_all(self, limit: int = 100) -> list[ExperimentSummary]:
        out = []
        for row in self.store.list_all(limit):
            cfg, items = self._parse(row)
            out.append(self._summary(row, cfg, len(items)))
        return out

    def detail(self, exp_id: str) -> ExperimentDetail:
        row = self.store.get(exp_id)
        if row is None:
            raise ExperimentNotFound(exp_id)
        cfg, items = self._parse(row)
        if row.status == "completed" and row.result_json:
            result: ExperimentResult | None = ExperimentResult.model_validate_json(row.result_json)
            result.noise = self._noise(cfg)  # the stored result predates any later A/A
            apply_sample_floor(cfg.kind, result, self._names(cfg)[1])
        else:
            result = self._result(exp_id, cfg, items) if self.store.units(exp_id) else None
        units = []
        for u in self.store.units(exp_id):
            s = self.runs.get_summary(u.run_id)
            units.append(UnitOut(arm=u.arm, item_index=u.item_index, epoch=u.epoch, run_id=u.run_id,
                                 run_status=s.status if s else "", position=u.position))
        return ExperimentDetail(**self._summary(row, cfg, len(items)).model_dump(), config=cfg, units=units, result=result)

    # ------------------------------------------------------------------ control

    def apply(self, exp_id: str) -> None:
        """Saves the adopted models as a new version of the graph that was tuned (a change made to the newest version, not a copy of the old one)."""
        row = self.store.get(exp_id)
        if row is None:
            raise ExperimentNotFound(exp_id)
        cfg = ExperimentCreate.model_validate_json(row.config_json)
        if cfg.kind != "tune" or row.status != "completed" or not row.result_json:
            raise ExperimentConflict("끝난 튜닝 실험만 적용할 수 있습니다.")
        result = ExperimentResult.model_validate_json(row.result_json)
        tune = result.tune
        if tune is None or not tune.changes:
            raise ExperimentConflict("적용할 변경이 없습니다 (채택된 모델이 없습니다).")
        if tune.applied is not None:
            raise ExperimentConflict(f"이미 적용했습니다 (v{tune.applied.version}).")
        latest = self.graphs.get(cfg.a.graph_id)
        if latest is None:
            raise GraphNotFound(cfg.a.graph_id)
        body = GraphBody(name=latest.name, nodes=latest.nodes, edges=latest.edges)
        sessions = {n.id for n in body.nodes if isinstance(n, SessionNode)}
        for ch in tune.changes:
            if ch.node_id not in sessions:
                raise ConflictMissing(ch.node_id)
            body = with_model(body, ch.node_id, ch.runner, ch.model)
        rec = self.graphs.update(cfg.a.graph_id, body)
        if rec is None:
            raise GraphNotFound(cfg.a.graph_id)
        tune.applied = TuneApplied(graph_id=rec.id, version=rec.version)
        self.store.set_result(exp_id, result.model_dump(mode="json"))

    def cancel(self, exp_id: str) -> None:
        task = self._tasks.get(exp_id)
        if self.store.get(exp_id) is None:
            raise ExperimentNotFound(exp_id)
        if task is None:
            raise ExperimentConflict("실행 중인 실험이 아닙니다.")
        task.cancel()  # also cancels the run it is waiting for

    def resume(self, exp_id: str, max_cost_usd: float | None = None) -> None:
        row = self.store.get(exp_id)
        if row is None:
            raise ExperimentNotFound(exp_id)
        if exp_id in self._tasks:
            raise ExperimentConflict("이미 실행 중입니다.")
        if row.status not in RESUMABLE:
            raise ExperimentConflict(f"상태가 '{row.status}' 인 실험은 이어할 수 없습니다 (비용 상한으로 멈췄거나 중단된 실험만 가능).")
        if max_cost_usd is not None:
            cfg = ExperimentCreate.model_validate_json(row.config_json).model_copy(update={"max_cost_usd": max_cost_usd})
            self.store.update_config(exp_id, cfg)
        self._start(exp_id)

    async def shutdown(self) -> None:
        self._closing = True
        for t in list(self._tasks.values()):
            t.cancel()
        await asyncio.gather(*self._tasks.values(), return_exceptions=True)
