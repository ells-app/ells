"""Measuring a general team (Phase 20): two versions of a graph on the same things, scored by an AI judge against a
rubric, then checked by the person picking a few themselves without being told which version is which.

State is one JSON file per comparison under data/compare/. The team's work is two ordinary runs; every judge call is a
node record of a run of kind "judge" (RESEARCH L3).
"""

import asyncio
import json
import logging
import random
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from ..graph.schema import Criterion, GraphBody, InputConfig
from ..runners.base import RunnerError, RunnerInput, RunnerRegistry
from ..runtime.models import RunConfig
from ..runtime.service import RunService
from ..storage.graphs import GraphStore
from ..storage.runs import RunStore
from ..graph.validate import validate_graph
from .judge_prompts import judge_prompt, judge_system, rubric_prompt, rubric_system
from .stats import paired_stats

log = logging.getLogger(__name__)

PICKS = 5
TIE = 0.25  # the judge's totals closer than this (of 5) count as "about the same"
FEW = 10  # fewer items than this: the result only shows a direction
TEXT_LIMIT = 20_000


class CompareCreate(BaseModel):
    graph_id: str
    version_a: int = Field(ge=1)
    version_b: int = Field(ge=1)
    inputs: InputConfig
    items: int = Field(default=10, ge=1, le=20)
    rubric: list[Criterion] = Field(min_length=1, max_length=8)
    judge_runner: str
    judge_model: str = ""
    params: dict[str, Any] = Field(default_factory=dict)  # handed to the judge (tests: scripted replies)


class RubricRequest(BaseModel):
    graph_id: str
    version: int | None = None
    runner: str | None = None  # None = the helper AI
    model: str = ""
    params: dict[str, Any] = Field(default_factory=dict)


class Rubric(BaseModel):
    rubric: list[Criterion] = Field(default_factory=list, max_length=8)


class CompareItem(BaseModel):
    index: int
    label: str = ""
    a: float | None = None
    b: float | None = None
    reason_a: str = ""
    reason_b: str = ""


class CriterionScore(BaseModel):
    name: str
    description: str = ""
    a: float
    b: float


class CompareDetail(BaseModel):
    """What the result screen shows. No output text and no presentation order: the person picks without them."""

    id: str
    graph_id: str
    graph_name: str
    version_a: int
    version_b: int
    status: str  # running_a | running_b | judging | done | failed
    error: str | None = None
    run_a: str | None = None
    run_b: str | None = None
    rubric: list[Criterion]
    judge_runner: str
    judge_model: str
    total_items: int = 0
    judged: int = 0
    items: list[CompareItem] = Field(default_factory=list)
    criteria: list[CriterionScore] = Field(default_factory=list)
    total_a: float | None = None
    total_b: float | None = None
    ci_low: float | None = None
    ci_high: float | None = None
    winner: Literal["a", "b", "same"] | None = None
    better: int = 0  # items where the winner scored higher
    few: bool = False
    pick_total: int = 0
    picks: int = 0
    picked_a: int = 0
    picked_b: int = 0
    picked_same: int = 0
    agreed: int = 0


class PickView(BaseModel):
    """One pair to judge by eye. `left` and `right` carry no hint of the version."""

    done: bool
    item_index: int | None = None
    number: int = 0
    total: int = 0
    label: str = ""
    input_text: str = ""
    left: str = ""
    right: str = ""


class PickRequest(BaseModel):
    item_index: int
    choice: Literal["left", "right", "same"]


class PickAnswer(BaseModel):
    left_is: Literal["a", "b"]  # told only now


class CompareRefused(ValueError):
    pass


class CompareNotFound(LookupError):
    pass


class CompareService:
    def __init__(self, graphs: GraphStore, runs: RunStore, run_service: RunService, registry: RunnerRegistry, data_dir: Path):
        self.graphs, self.runs, self.run_service, self.registry = graphs, runs, run_service, registry
        self.dir = data_dir / "compare"
        self._tasks: dict[str, asyncio.Task] = {}

    # ------------------------------------------------------------------ storage

    def _path(self, cid: str) -> Path:
        if not cid.startswith("c_") or not cid[2:].isalnum():
            raise CompareNotFound(cid)
        return self.dir / f"{cid}.json"

    def _load(self, cid: str) -> dict[str, Any]:
        try:
            state = json.loads(self._path(cid).read_text(encoding="utf-8"))
        except OSError:
            raise CompareNotFound(cid) from None
        if state["status"] not in ("done", "failed") and cid not in self._tasks:  # the engine stopped under it
            state.update(status="failed", error="엔진이 다시 켜져서 비교가 멈췄어요. 다시 시작해 주세요.")
        return state

    def _save(self, state: dict[str, Any]) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        self._path(state["id"]).write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")

    # ------------------------------------------------------------------ start

    def _body(self, graph_id: str, version: int | None) -> tuple[GraphBody, int]:
        rec = self.graphs.get(graph_id, version)
        if rec is None:
            raise CompareNotFound(graph_id)
        return rec, rec.version

    def create(self, req: CompareCreate) -> str:
        for version in (req.version_a, req.version_b):
            body, _ = self._body(req.graph_id, version)
            if any(i.level == "error" for i in validate_graph(body)):
                raise CompareRefused("그래프에 오류가 있는 버전은 비교할 수 없어요. 편집기에서 먼저 고쳐 주세요.")
            kinds = [n.type for n in body.nodes]
            if "input" not in kinds or "output" not in kinds:
                raise CompareRefused("비교하려면 두 버전 모두 넣기 칸과 받기 칸이 있어야 해요.")
            if "human" in kinds:
                raise CompareRefused("사람이 확인하는 정거장이 있는 팀은 비교할 수 없어요.")
        cid = f"c_{uuid.uuid4().hex[:12]}"
        state = {
            "id": cid, "graph_id": req.graph_id, "version_a": req.version_a, "version_b": req.version_b,
            "created_at": datetime.now(timezone.utc).isoformat(), "status": "running_a", "error": None,
            "inputs": req.inputs.model_dump(), "limit": req.items, "rubric": [c.model_dump() for c in req.rubric],
            "judge_runner": req.judge_runner, "judge_model": req.judge_model, "params": req.params,
            "run_a": None, "run_b": None, "judge_run": None, "items": [], "picks": {}, "pending": {},
            "seed": random.randrange(1 << 30),
        }
        self._save(state)
        self._spawn(state, run_teams=True)
        return cid

    def rejudge(self, cid: str, rubric: list[Criterion]) -> None:
        """A changed rubric: the same outputs are scored again; earlier picks are dropped with the old scores."""
        state = self._load(cid)
        if not state["items"] or cid in self._tasks:
            raise CompareRefused("다시 채점할 결과가 없어요.")
        state.update(rubric=[c.model_dump() for c in rubric], status="judging", error=None, picks={}, pending={})
        for item in state["items"]:
            item.pop("scores_a", None)
            item.pop("scores_b", None)
        self._save(state)
        self._spawn(state, run_teams=False)

    def _spawn(self, state: dict[str, Any], run_teams: bool) -> None:
        cid = state["id"]
        task = asyncio.create_task(self._work(state, run_teams))
        self._tasks[cid] = task
        task.add_done_callback(lambda _t: self._tasks.pop(cid, None))

    async def wait(self, cid: str) -> None:
        task = self._tasks.get(cid)
        if task:
            await asyncio.wait([task])

    async def shutdown(self) -> None:
        for task in list(self._tasks.values()):
            task.cancel()
        await asyncio.gather(*self._tasks.values(), return_exceptions=True)

    # ------------------------------------------------------------------ work

    async def _work(self, state: dict[str, Any], run_teams: bool) -> None:
        try:
            if run_teams:
                a = await self._team(state, "a")
                b = await self._team(state, "b")
                state["items"] = [
                    {"index": i, "label": a[i][0], "input_text": a[i][1], "a_text": a[i][2], "b_text": b[i][2]}
                    for i in sorted(a) if i in b
                ]
                if not state["items"]:
                    raise CompareRefused("두 버전이 모두 끝낸 항목이 없어요.")
            state["status"] = "judging"
            self._save(state)
            await self._judge(state)
            state["status"] = "done"
        except asyncio.CancelledError:
            state.update(status="failed", error="비교를 멈췄어요.")
            self._save(state)
            raise
        except (CompareRefused, RunnerError) as exc:
            state.update(status="failed", error=str(exc))
        except Exception as exc:  # a bug must still end the comparison visibly
            log.exception("comparison %s crashed", state["id"])
            state.update(status="failed", error=f"내부 오류: {type(exc).__name__}: {exc}")
        self._save(state)

    async def _team(self, state: dict[str, Any], side: str) -> dict[int, tuple[str, str, str]]:
        """One version over every item: {index: (label, what was put in, result document)}."""
        state["status"] = f"running_{side}"
        version = state[f"version_{side}"]
        body, _ = self._body(state["graph_id"], version)
        source = next(n for n in body.nodes if n.type == "input")
        sink = next(n for n in body.nodes if n.type == "output")
        config = RunConfig(inputs={source.id: InputConfig(**state["inputs"])}, item_limit=state["limit"],
                           auto_approve=True, skip_stages=True)
        run_id = self.run_service.start(state["graph_id"], version, config)
        state[f"run_{side}"] = run_id
        self._save(state)
        await self.run_service.wait(run_id)
        summary = self.runs.get_summary(run_id)
        if summary is None or summary.status != "completed":
            raise CompareRefused(f"팀 실행이 끝나지 못했어요. {(summary.error if summary else '') or ''}".strip())
        labels = {i.item_index: i.label for i in self.runs.list_items(run_id)}
        put = {r.item_index: r.output_text or "" for r in self.runs.list_node_runs(run_id, node_id=source.id)}
        return {r.item_index: (labels.get(r.item_index, ""), put.get(r.item_index, ""), r.output_text or "")
                for r in self.runs.list_node_runs(run_id, node_id=sink.id) if r.status == "completed"}

    async def _judge(self, state: dict[str, Any]) -> None:
        rubric = [Criterion(**c) for c in state["rubric"]]
        run_id = self.runs.create_run(state["graph_id"], state["version_b"], RunConfig(), kind="judge")
        state["judge_run"] = run_id
        self.runs.set_status(run_id, "running")
        scores = {"type": "object", "properties": {c.name: {"type": "integer"} for c in rubric}, "required": [c.name for c in rubric]}
        one = {"type": "object", "properties": {"scores": scores, "reason": {"type": "string"}}, "required": ["scores", "reason"]}
        schema = {"type": "object", "properties": {"first": one, "second": one}, "required": ["first", "second"]}
        lines = "\n".join(f"- {c.name}: {c.description}" for c in rubric)
        ok = False
        try:
            for n, item in enumerate(state["items"]):
                flip = random.Random(state["seed"] + item["index"]).random() < 0.5
                first, second = ("b", "a") if flip else ("a", "b")
                prompt = judge_prompt(lines, item["input_text"][:TEXT_LIMIT], item[first + "_text"][:TEXT_LIMIT],
                                      item[second + "_text"][:TEXT_LIMIT])
                reply = await self.call(run_id, "judge", item["index"], n, state["judge_runner"], state["judge_model"],
                                        judge_system(), prompt, schema, state["params"])
                for key, side in (("first", first), ("second", second)):
                    got = reply.get(key) or {}
                    item[f"scores_{side}"] = {c.name: min(5, max(1, _number((got.get("scores") or {}).get(c.name)))) for c in rubric}
                    item[f"reason_{side}"] = str(got.get("reason") or "")
                item["order"] = first + second
                self._save(state)
            ok = True
        finally:
            self.runs.set_status(run_id, "completed" if ok else "failed")

    async def call(self, run_id: str, node_id: str, item_index: int, iteration: int, runner_name: str, model: str,
                   system: str, prompt: str, schema: dict[str, Any], params: dict[str, Any]) -> dict[str, Any]:
        """One recorded model call that answers with JSON."""
        runner = self.registry.get(runner_name)
        nr = self.runs.start_node_run(run_id, item_index, node_id, iteration, runner=runner_name, model=model,
                                      input_text=None, rendered_prompt=prompt, input_hash=None, rendered_system=system)
        try:
            out = await runner.run(RunnerInput(model=model, system=system, prompt=prompt, output_format="json", output_schema=schema,
                                               params=params, workdir=self.runs.run_dir(run_id), timeout_s=300, iteration=iteration))
        except RunnerError as exc:
            self.runs.finish_node_run(nr, "failed", error=str(exc), raw_response=exc.raw)
            raise
        except asyncio.CancelledError:
            self.runs.finish_node_run(nr, "cancelled")
            raise
        self.runs.finish_node_run(
            nr, "completed", output_text=out.text, output_json=out.json_, raw_response=out.raw, attempt=out.attempts,
            retry_reason="; ".join(out.retry_reasons) or None, tokens_in=out.usage.input_tokens,
            tokens_out=out.usage.output_tokens, cost_usd=out.usage.cost_usd, duration_ms=out.duration_ms)
        self.runs.add_usage(run_id, out.attempts, out.usage.input_tokens, out.usage.output_tokens, out.usage.cost_usd or 0.0)
        return out.json_ or {}

    async def suggest_rubric(self, req: RubricRequest, runner_name: str, model: str) -> list[Criterion]:
        body, version = self._body(req.graph_id, req.version)
        roles = "\n".join(f"- {n.label or n.id}: {n.config.role}" for n in body.nodes if n.type == "session")
        item = {"type": "object", "properties": {"name": {"type": "string"}, "description": {"type": "string"}}, "required": ["name", "description"]}
        schema = {"type": "object", "properties": {"criteria": {"type": "array", "items": item}}, "required": ["criteria"]}
        run_id = self.runs.create_run(req.graph_id, version, RunConfig(), kind="judge")
        self.runs.set_status(run_id, "running")
        ok = False
        try:
            reply = await self.call(run_id, "rubric", 0, 0, runner_name, model, rubric_system(), rubric_prompt(body.name, roles), schema, req.params)
            ok = True
        finally:
            self.runs.set_status(run_id, "completed" if ok else "failed")
        found = [Criterion(name=str(c.get("name", "")).strip()[:60], description=str(c.get("description", "")).strip()[:200])
                 for c in reply.get("criteria") or [] if isinstance(c, dict) and str(c.get("name", "")).strip()]
        return list({c.name: c for c in found}.values())[:5]

    # ------------------------------------------------------------------ results and picking

    def detail(self, cid: str) -> CompareDetail:
        state = self._load(cid)
        rec = self.graphs.get(state["graph_id"])
        rubric = [Criterion(**c) for c in state["rubric"]]
        judged = [i for i in state["items"] if "scores_a" in i and "scores_b" in i]
        items = [CompareItem(index=i["index"], label=i["label"], a=_total(i, "a"), b=_total(i, "b"),
                             reason_a=i.get("reason_a", ""), reason_b=i.get("reason_b", "")) for i in judged]
        out = CompareDetail(
            id=cid, graph_id=state["graph_id"], graph_name=rec.name if rec else "", version_a=state["version_a"],
            version_b=state["version_b"], status=state["status"], error=state["error"], run_a=state["run_a"], run_b=state["run_b"],
            rubric=rubric, judge_runner=state["judge_runner"], judge_model=state["judge_model"],
            total_items=len(state["items"]), judged=len(judged), items=items, few=len(judged) < FEW,
            pick_total=min(PICKS, len(judged)),
        )
        if state["status"] != "done" or not judged:
            return out
        n = len(judged)
        out.criteria = [CriterionScore(name=c.name, description=c.description,
                                       a=round(sum(i["scores_a"][c.name] for i in judged) / n, 2),
                                       b=round(sum(i["scores_b"][c.name] for i in judged) / n, 2)) for c in rubric]
        a, b = [x.a for x in items], [x.b for x in items]
        stats = paired_stats(a, b, seed=state["seed"])
        out.total_a, out.total_b = round(sum(a) / n, 2), round(sum(b) / n, 2)
        out.ci_low, out.ci_high = stats.ci_low, stats.ci_high
        out.winner = _side((sum(b) - sum(a)) / n)
        if out.winner != "same":
            out.better = sum(1 for x, y in zip(a, b) if (y > x if out.winner == "b" else x > y))
        picks = {int(k): v for k, v in state["picks"].items()}
        out.picks = len(picks)
        out.picked_a = sum(v == "a" for v in picks.values())
        out.picked_b = sum(v == "b" for v in picks.values())
        out.picked_same = sum(v == "same" for v in picks.values())
        out.agreed = sum(1 for x in items if x.index in picks and _side(x.b - x.a) == picks[x.index])
        return out

    def next_pick(self, cid: str) -> PickView:
        """The unpicked item whose two totals are closest. Which side is which is drawn once and remembered."""
        state = self._load(cid)
        if state["status"] != "done":
            raise CompareRefused("채점이 끝난 뒤에 고를 수 있어요.")
        total = min(PICKS, len(state["items"]))
        number = len(state["picks"])
        left = [i for i in state["items"] if str(i["index"]) not in state["picks"]]
        if number >= total or not left:
            return PickView(done=True, number=number, total=total)
        item = min(left, key=lambda i: (abs(_total(i, "b") - _total(i, "a")), i["index"]))
        key = str(item["index"])
        if key not in state["pending"]:
            state["pending"][key] = random.choice(("a", "b"))  # which version is on the left
            self._save(state)
        first = state["pending"][key]
        second = "b" if first == "a" else "a"
        return PickView(done=False, item_index=item["index"], number=number + 1, total=total, label=item["label"],
                        input_text=item["input_text"][:TEXT_LIMIT], left=item[f"{first}_text"], right=item[f"{second}_text"])

    def pick(self, cid: str, req: PickRequest) -> PickAnswer:
        state = self._load(cid)
        key = str(req.item_index)
        first = state["pending"].get(key)
        if first is None or key in state["picks"]:
            raise CompareRefused("지금 고를 수 있는 항목이 아니에요.")
        second = "b" if first == "a" else "a"
        state["picks"][key] = {"left": first, "right": second, "same": "same"}[req.choice]
        self._save(state)
        return PickAnswer(left_is=first)


def _number(value: Any) -> int:
    try:
        return int(round(float(value)))
    except (TypeError, ValueError, OverflowError):
        return 1


def _total(item: dict[str, Any], side: str) -> float:
    values = item[f"scores_{side}"].values()
    return round(sum(values) / len(values), 2)


def _side(diff: float) -> str:
    return "same" if abs(diff) < TIE else ("b" if diff > 0 else "a")
