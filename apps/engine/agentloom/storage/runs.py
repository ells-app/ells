"""Persistence of runs and node_runs. Texts over 10 KB go to files under data/runs/<run_id>/."""

import json
import shutil
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import delete
from sqlalchemy.engine import Engine
from sqlmodel import Session, select

from ..runtime.models import CheckpointOut, ExportOut, ItemOut, NodeRunOut, RunConfig, RunDetail, RunSummary
from .models import CheckpointRow, ExperimentRunRow, GraphRow, HumanDecisionRow, NodeRunRow, RunItemRow, RunRow

SPILL_BYTES = 10 * 1024
RESUMABLE = ("paused", "paused_budget", "interrupted")
# a run in one of these is not being worked on (the others are queued/running)
STOPPED = ("completed", "failed", "cancelled", "paused", "paused_budget", "interrupted")


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _utc(naive: datetime | None) -> datetime | None:
    return naive.replace(tzinfo=timezone.utc) if naive else None


def covered(spans: list[tuple[float, float]]) -> float:
    """Total length of the union of (from, to) spans: nodes that ran at the same time count once."""
    total, end = 0.0, float("-inf")
    for begin, stop in sorted(spans):
        if stop > end:
            total += stop - max(begin, end)
            end = stop
    return total


class RunStore:
    def __init__(self, engine: Engine, data_dir: Path):
        self.engine = engine
        self.data_dir = data_dir

    # ---------------------------------------------------------------- files

    def run_dir(self, run_id: str) -> Path:
        return self.data_dir / "runs" / run_id

    def state_path(self, run_id: str) -> Path:
        return self.run_dir(run_id) / "state.json"

    def _assign(self, row: NodeRunRow, field: str, text: str | None) -> None:
        """Puts `text` inline, or into a file when it is large (the DB then keeps the path only)."""
        if text is not None and len(text.encode("utf-8")) > SPILL_BYTES:
            rel = Path("runs") / row.run_id / "node_runs" / f"nr{row.id}_{field}.txt"
            target = self.data_dir / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text, encoding="utf-8")
            setattr(row, field, None)
            setattr(row, f"{field}_path", rel.as_posix())
        else:
            setattr(row, field, text)
            setattr(row, f"{field}_path", None)

    def _read(self, row: NodeRunRow, field: str) -> str | None:
        path = getattr(row, f"{field}_path")
        if path:
            try:
                return (self.data_dir / path).read_text(encoding="utf-8")
            except OSError:
                return f"(파일을 읽을 수 없습니다: {path})"
        return getattr(row, field)

    # ---------------------------------------------------------------- runs

    def create_run(
        self, graph_id: str, version: int, config: RunConfig, *, kind: str = "run",
        parent_run_id: str | None = None, parent_node_id: str | None = None, parent_node_run_id: int | None = None,
    ) -> str:
        run_id = f"r_{uuid.uuid4().hex[:12]}"
        with Session(self.engine) as s:
            s.add(
                RunRow(
                    id=run_id, graph_id=graph_id, graph_version=version, status="queued",
                    started_at=_now(), config_json=config.model_dump_json(), seed=config.seed, kind=kind,
                    parent_run_id=parent_run_id, parent_node_id=parent_node_id, parent_node_run_id=parent_node_run_id,
                )
            )
            s.commit()
        return run_id

    def set_status(
        self, run_id: str, status: str, *, error: str | None = None, paused_reason: str | None = None,
        resume_at: datetime | None = None,
    ) -> None:
        with Session(self.engine) as s:
            row = s.get(RunRow, run_id)
            if row is None:
                return
            row.status = status
            if error is not None:
                row.error = error
            if paused_reason is not None:
                row.paused_reason = paused_reason
            if resume_at is not None:
                row.resume_at = resume_at.astimezone(timezone.utc).replace(tzinfo=None) if resume_at.tzinfo else resume_at
            if status in STOPPED:
                row.finished_at = _now()
            elif status == "running":  # resumed: no longer stopped, and the old reason no longer applies
                row.finished_at, row.paused_reason, row.error, row.resume_at = None, None, None, None
            s.add(row)
            s.commit()

    def update_config(self, run_id: str, config: RunConfig) -> None:
        with Session(self.engine) as s:
            row = s.get(RunRow, run_id)
            if row is not None:
                row.config_json = config.model_dump_json()
                s.add(row)
                s.commit()

    def set_repro(self, run_id: str, repro: dict[str, Any]) -> None:
        with Session(self.engine) as s:
            row = s.get(RunRow, run_id)
            if row is not None:
                row.repro_json = json.dumps(repro, ensure_ascii=False, sort_keys=True)
                s.add(row)
                s.commit()

    def add_usage(self, run_id: str, calls: int, tokens_in: int, tokens_out: int, cost: float) -> RunSummary:
        with Session(self.engine) as s:
            row = s.get(RunRow, run_id)
            assert row is not None
            row.calls += calls
            row.tokens_in += tokens_in
            row.tokens_out += tokens_out
            row.cost_usd += cost
            s.add(row)
            s.commit()
            s.refresh(row)
            return self._summary(s, row)

    def rename(self, run_id: str, name: str) -> RunSummary | None:
        with Session(self.engine) as s:
            row = s.get(RunRow, run_id)
            if row is None:
                return None
            row.name = name
            s.add(row)
            s.commit()
            s.refresh(row)
            return self._summary(s, row)

    def get_summary(self, run_id: str) -> RunSummary | None:
        with Session(self.engine) as s:
            row = s.get(RunRow, run_id)
            return self._summary(s, row) if row else None

    def list_runs(self, graph_id: str | None = None, limit: int = 50, archived: bool | None = None) -> list[RunSummary]:
        """Newest first. `archived`: only the put-away runs, only the others, or (None) both."""
        with Session(self.engine) as s:
            q = select(RunRow).order_by(RunRow.started_at.desc(), RunRow.id.desc()).limit(limit)  # type: ignore[attr-defined]
            if graph_id:
                q = q.where(RunRow.graph_id == graph_id)
            if archived is not None:
                q = q.where(RunRow.archived.is_(True) if archived else RunRow.archived.is_not(True))  # type: ignore[union-attr]
            return [self._summary(s, r) for r in s.exec(q)]

    def digests(self, run_ids: list[str], waiting: dict[str, set[str]] | None = None) -> dict[str, dict[str, Any]]:
        """For the run list: how far each node got, the last promotion decision, the experiment it belongs to, and how long
        something was really working (`waiting` = per run, the nodes that only wait for a person)."""
        out: dict[str, dict[str, Any]] = {i: {"nodes": {}, "promote": None, "experiment_id": None, "active_ms": 0} for i in run_ids}
        spans: dict[str, list[tuple[float, float]]] = {i: [] for i in run_ids}
        with Session(self.engine) as s:
            q = select(NodeRunRow.run_id, NodeRunRow.node_id, NodeRunRow.status, NodeRunRow.output_json,
                       NodeRunRow.started_at, NodeRunRow.duration_ms).where(
                NodeRunRow.run_id.in_(run_ids)).order_by(NodeRunRow.id)  # type: ignore[attr-defined, arg-type]
            for run_id, node_id, status, output, started, duration in s.exec(q):
                out[run_id]["nodes"][node_id] = status
                if status != "reused" and duration and node_id not in (waiting or {}).get(run_id, ()):
                    begin = started.timestamp() * 1000
                    spans[run_id].append((begin, begin + duration))
                if output and '"promote"' in output:
                    try:
                        value = json.loads(output).get("promote")
                    except (ValueError, AttributeError):
                        value = None
                    if isinstance(value, bool):
                        out[run_id]["promote"] = value
            units = select(ExperimentRunRow).where(ExperimentRunRow.run_id.in_(run_ids))  # type: ignore[attr-defined]
            for unit in s.exec(units):
                out[unit.run_id]["experiment_id"] = unit.experiment_id
        for run_id, mine in spans.items():
            out[run_id]["active_ms"] = round(covered(mine))
        return out

    def stage_outputs(self, run_ids: list[str]) -> dict[str, dict[str, dict]]:
        """Per run, what its evaluation and its promotion rule put out ("eval", "promote"), for the runs that have them."""
        out: dict[str, dict[str, dict]] = {}
        with Session(self.engine) as s:
            q = select(NodeRunRow.run_id, NodeRunRow.output_json).where(
                NodeRunRow.run_id.in_(run_ids), NodeRunRow.status == "completed").order_by(NodeRunRow.id)  # type: ignore[attr-defined, arg-type]
            for run_id, output in s.exec(q):
                if not output:
                    continue
                try:
                    value = json.loads(output)
                except ValueError:
                    continue
                if isinstance(value, dict) and "promote" in value and "model" in value:
                    out.setdefault(run_id, {})["promote"] = value
                elif isinstance(value, dict) and "metrics" in value:
                    out.setdefault(run_id, {})["eval"] = value
        return out

    def get_detail(self, run_id: str) -> RunDetail | None:
        with Session(self.engine) as s:
            row = s.get(RunRow, run_id)
            if row is None:
                return None
            nodes = s.exec(select(NodeRunRow).where(NodeRunRow.run_id == run_id).order_by(NodeRunRow.id)).all()  # type: ignore[arg-type]
            cps = s.exec(select(CheckpointRow).where(CheckpointRow.run_id == run_id).order_by(CheckpointRow.id)).all()  # type: ignore[arg-type]
            items = s.exec(select(RunItemRow).where(RunItemRow.run_id == run_id).order_by(RunItemRow.item_index)).all()  # type: ignore[arg-type]
            return RunDetail(
                **self._summary(s, row).model_dump(),
                node_runs=[self._node_out(n) for n in nodes],
                checkpoints=[self._cp_out(c) for c in cps],
                items=[self._item_out(i) for i in items],
                exports=self.list_exports(run_id),
            )

    def interrupt_unfinished_runs(self) -> int:
        """After an engine restart no run is really running. A run that was `queued`/`running`/`waiting_human` was cut
        off: mark it `interrupted` (resumable from its last saved state) and its in-flight node runs likewise."""
        with Session(self.engine) as s:
            rows = s.exec(select(RunRow).where(RunRow.status.in_(["queued", "running", "waiting_human", "waiting_quota"]))).all()  # type: ignore[attr-defined]
            for r in rows:
                r.status, r.finished_at, r.resume_at = "interrupted", _now(), None
                r.paused_reason = "엔진이 다시 시작되어 실행이 중단되었습니다. 이어하기로 계속할 수 있습니다."
                s.add(r)
            ids = [r.id for r in rows]
            if ids:
                for n in s.exec(select(NodeRunRow).where(NodeRunRow.status.in_(["running", "waiting_human", "waiting_quota"])).where(NodeRunRow.run_id.in_(ids))).all():  # type: ignore[attr-defined]
                    n.status, n.finished_at = "interrupted", _now()
                    n.error = "엔진이 다시 시작되어 이 노드의 실행이 중단되었습니다."
                    s.add(n)
            s.commit()
            return len(rows)

    # ---------------------------------------------------------------- checkpoints

    def add_checkpoint(self, run_id: str, path: str, reason: str, node_id: str | None) -> int:
        with Session(self.engine) as s:
            row = CheckpointRow(run_id=run_id, created_at=_now(), path=path, reason=reason, node_id=node_id)
            s.add(row)
            s.commit()
            assert row.id is not None
            return row.id

    def list_checkpoints(self, run_id: str) -> list[CheckpointOut]:
        with Session(self.engine) as s:
            rows = s.exec(select(CheckpointRow).where(CheckpointRow.run_id == run_id).order_by(CheckpointRow.id)).all()  # type: ignore[arg-type]
            return [self._cp_out(c) for c in rows]

    # ---------------------------------------------------------------- node runs

    def start_node_run(
        self, run_id: str, item_index: int, node_id: str, iteration: int, *,
        runner: str | None, model: str | None, input_text: str | None,
        rendered_prompt: str | None, input_hash: str | None, replayable: bool | None = None,
        rendered_system: str | None = None,
    ) -> int:
        with Session(self.engine) as s:
            row = NodeRunRow(
                run_id=run_id, item_index=item_index, node_id=node_id, iteration=iteration,
                status="running", runner=runner, model=model, input_hash=input_hash, replayable=replayable,
                started_at=_now(),
            )
            s.add(row)
            s.flush()  # row.id is needed for spill file names
            self._assign(row, "input_text", input_text)
            self._assign(row, "rendered_prompt", rendered_prompt)
            self._assign(row, "rendered_system", rendered_system)
            s.add(row)
            s.commit()
            assert row.id is not None
            return row.id

    def finish_node_run(
        self, node_run_id: int, status: str, *, output_text: str | None = None,
        output_json: dict[str, Any] | None = None, raw_response: Any = None,
        retry_reason: str | None = None, attempt: int = 1, tokens_in: int = 0, tokens_out: int = 0,
        cost_usd: float | None = None, duration_ms: int = 0, error: str | None = None,
    ) -> None:
        with Session(self.engine) as s:
            row = s.get(NodeRunRow, node_run_id)
            assert row is not None
            row.status = status
            self._assign(row, "output_text", output_text)
            row.output_json = json.dumps(output_json, ensure_ascii=False) if output_json is not None else None
            raw = raw_response if isinstance(raw_response, str) or raw_response is None else json.dumps(raw_response, ensure_ascii=False, default=str)
            self._assign(row, "raw_response", raw)
            row.retry_reason, row.attempt, row.error = retry_reason, attempt, error
            row.tokens_in, row.tokens_out, row.cost_usd, row.duration_ms = tokens_in, tokens_out, cost_usd, duration_ms
            row.finished_at = _now()
            s.add(row)
            s.commit()

    def add_skipped(self, run_id: str, item_index: int, node_id: str, iteration: int, reason: str) -> None:
        with Session(self.engine) as s:
            now = _now()
            s.add(
                NodeRunRow(
                    run_id=run_id, item_index=item_index, node_id=node_id, iteration=iteration,
                    status="skipped", error=reason, started_at=now, finished_at=now,
                )
            )
            s.commit()

    def get_node_run(self, node_run_id: int) -> NodeRunOut | None:
        with Session(self.engine) as s:
            row = s.get(NodeRunRow, node_run_id)
            return self._node_out(row) if row else None

    def list_node_runs(self, run_id: str, item_index: int | None = None, node_id: str | None = None) -> list[NodeRunOut]:
        with Session(self.engine) as s:
            q = select(NodeRunRow).where(NodeRunRow.run_id == run_id).order_by(NodeRunRow.id)  # type: ignore[arg-type]
            if item_index is not None:
                q = q.where(NodeRunRow.item_index == item_index)
            if node_id is not None:
                q = q.where(NodeRunRow.node_id == node_id)
            return [self._node_out(n) for n in s.exec(q).all()]

    def set_node_status(self, node_run_id: int, status: str) -> None:
        with Session(self.engine) as s:
            row = s.get(NodeRunRow, node_run_id)
            if row is not None:
                row.status = status
                s.add(row)
                s.commit()

    def clone_node_run(self, src: NodeRunOut, run_id: str, note: str) -> int:
        """Copies a recorded node run into another run as `reused`: same input and output, no tokens or cost
        (nothing was called). The new run then holds everything it shows, and survives pruning of the parent."""
        with Session(self.engine) as s:
            now = _now()
            row = NodeRunRow(
                run_id=run_id, item_index=src.item_index, node_id=src.node_id, iteration=src.iteration,
                attempt=0, status="reused", runner=src.runner, model=src.model, input_hash=src.input_hash,
                replayable=src.replayable, output_json=json.dumps(src.output_json, ensure_ascii=False) if src.output_json is not None else None,
                duration_ms=0, error=note, started_at=now, finished_at=now,
            )
            s.add(row)
            s.flush()
            self._assign(row, "input_text", src.input_text)
            self._assign(row, "rendered_prompt", src.rendered_prompt)
            self._assign(row, "rendered_system", src.rendered_system)
            self._assign(row, "output_text", src.output_text)
            self._assign(row, "raw_response", src.raw_response)
            s.add(row)
            s.commit()
            assert row.id is not None
            return row.id

    # ---------------------------------------------------------------- items (dataset runs)

    def init_items(self, run_id: str, labels: dict[int, str]) -> None:
        """Rows for the items a run will go through (`pending`). Existing rows are kept (a resumed run)."""
        with Session(self.engine) as s:
            have = {i.item_index for i in s.exec(select(RunItemRow).where(RunItemRow.run_id == run_id)).all()}
            for idx, label in labels.items():
                if idx not in have:
                    s.add(RunItemRow(run_id=run_id, item_index=idx, label=label))
            s.commit()

    def set_item(self, run_id: str, item_index: int, status: str, *, error: str | None = None) -> None:
        """Marks an item running / ended and, when it has ended, stores the numbers the summary shows."""
        with Session(self.engine) as s:
            row = s.get(RunItemRow, (run_id, item_index))
            if row is None:
                return
            row.status = status
            if status == "running":
                row.error, row.finished_at = None, None
            if error is not None:
                row.error = error
            if status in ("completed", "failed", "rejected"):
                nodes = s.exec(select(NodeRunRow).where(NodeRunRow.run_id == run_id).where(NodeRunRow.item_index == item_index).order_by(NodeRunRow.id)).all()  # type: ignore[arg-type]
                row.calls = sum(n.attempt for n in nodes if n.status in ("completed", "failed"))
                row.tokens_in = sum(n.tokens_in for n in nodes)
                row.tokens_out = sum(n.tokens_out for n in nodes)
                row.cost_usd = sum(n.cost_usd or 0.0 for n in nodes)
                passes: dict[str, int] = {}
                for n in nodes:
                    if n.status != "completed":
                        continue
                    passes[n.node_id] = passes.get(n.node_id, 0) + 1
                    if n.output_json:
                        try:
                            obj = json.loads(n.output_json)
                        except ValueError:
                            obj = None
                        sc = obj.get("score") if isinstance(obj, dict) else None
                        if isinstance(sc, (int, float)) and not isinstance(sc, bool):
                            row.score = float(sc)
                row.attempts = max(passes.values(), default=0)
                row.finished_at = _now()
            s.add(row)
            s.commit()

    def set_item_passed(self, run_id: str, item_index: int, passed: bool) -> None:
        with Session(self.engine) as s:
            row = s.get(RunItemRow, (run_id, item_index))
            if row is not None:
                row.passed = passed
                s.add(row)
                s.commit()

    def list_items(self, run_id: str) -> list[ItemOut]:
        with Session(self.engine) as s:
            rows = s.exec(select(RunItemRow).where(RunItemRow.run_id == run_id).order_by(RunItemRow.item_index)).all()  # type: ignore[arg-type]
            return [self._item_out(r) for r in rows]

    @staticmethod
    def _item_out(r: RunItemRow) -> ItemOut:
        return ItemOut(item_index=r.item_index, label=r.label, status=r.status, passed=r.passed, score=r.score,
                       attempts=r.attempts, error=r.error, calls=r.calls, tokens_in=r.tokens_in,
                       tokens_out=r.tokens_out, cost_usd=r.cost_usd)

    def export_dir(self, run_id: str) -> Path:
        return self.run_dir(run_id) / "export"

    def list_exports(self, run_id: str) -> list[ExportOut]:
        out: list[ExportOut] = []
        d = self.export_dir(run_id)
        if d.is_dir():
            for f in sorted(d.glob("*.jsonl")):
                lines = sum(1 for ln in f.read_text(encoding="utf-8").splitlines() if ln.strip())
                out.append(ExportOut(name=f.stem, path=f.relative_to(self.data_dir).as_posix(), lines=lines))
        return out

    # ---------------------------------------------------------------- human decisions

    def add_decision(self, run_id: str, node_id: str, item_index: int, decision: str, note: str = "",
                     source: str = "user", iteration: int = 0) -> None:
        with Session(self.engine) as s:
            s.add(HumanDecisionRow(run_id=run_id, node_id=node_id, item_index=item_index, iteration=iteration,
                                   decision=decision, note=note, decided_at=_now(), source=source))
            s.commit()

    def find_decision(self, run_id: str, node_id: str, item_index: int | None = None,
                      decision: str | None = None, iteration: int | None = None) -> HumanDecisionRow | None:
        """The latest decision at a node; narrowed to one item / pass / kind when those are given."""
        with Session(self.engine) as s:
            q = select(HumanDecisionRow).where(HumanDecisionRow.run_id == run_id).where(HumanDecisionRow.node_id == node_id)
            if item_index is not None:
                q = q.where(HumanDecisionRow.item_index == item_index)
            if iteration is not None:
                q = q.where(HumanDecisionRow.iteration == iteration)
            if decision is not None:
                q = q.where(HumanDecisionRow.decision == decision)
            return s.exec(q.order_by(HumanDecisionRow.id.desc())).first()  # type: ignore[attr-defined]

    def list_decisions(self, run_id: str) -> list[HumanDecisionRow]:
        with Session(self.engine) as s:
            return list(s.exec(select(HumanDecisionRow).where(HumanDecisionRow.run_id == run_id).order_by(HumanDecisionRow.id)).all())  # type: ignore[arg-type]

    # ---------------------------------------------------------------- pruning

    def runs_started_before(self, cutoff: datetime) -> list[RunSummary]:
        """Finished or stopped runs that started before `cutoff` (naive UTC). Active runs are never listed."""
        with Session(self.engine) as s:
            q = select(RunRow).where(RunRow.started_at < cutoff).where(RunRow.status.in_(STOPPED)).order_by(RunRow.started_at)  # type: ignore[attr-defined]
            return [self._summary(s, r) for r in s.exec(q)]

    def delete_run(self, run_id: str, *, files: bool = True) -> None:
        with Session(self.engine) as s:
            s.exec(delete(NodeRunRow).where(NodeRunRow.run_id == run_id))  # type: ignore[arg-type]
            s.exec(delete(CheckpointRow).where(CheckpointRow.run_id == run_id))  # type: ignore[arg-type]
            s.exec(delete(RunItemRow).where(RunItemRow.run_id == run_id))  # type: ignore[arg-type]
            s.exec(delete(HumanDecisionRow).where(HumanDecisionRow.run_id == run_id))  # type: ignore[arg-type]
            row = s.get(RunRow, run_id)
            if row is not None:
                s.delete(row)
            s.commit()
        if files:
            shutil.rmtree(self.run_dir(run_id), ignore_errors=True)

    # ---------------------------------------------------------------- views

    @staticmethod
    def _summary(s: Session, row: RunRow) -> RunSummary:
        graph = s.get(GraphRow, row.graph_id)
        items = s.exec(select(RunItemRow).where(RunItemRow.run_id == row.id)).all()
        return RunSummary(
            id=row.id, graph_id=row.graph_id, graph_version=row.graph_version, status=row.status,
            started_at=_utc(row.started_at), finished_at=_utc(row.finished_at), error=row.error,  # type: ignore[arg-type]
            paused_reason=row.paused_reason, resume_at=_utc(row.resume_at), calls=row.calls, tokens_in=row.tokens_in,
            tokens_out=row.tokens_out, cost_usd=row.cost_usd, config=RunConfig.model_validate_json(row.config_json),
            graph_name=graph.name if graph else "", name=row.name, kind=row.kind, parent_run_id=row.parent_run_id,
            parent_node_id=row.parent_node_id, parent_node_run_id=row.parent_node_run_id,
            resumable=row.status in RESUMABLE, archived=bool(row.archived), repro=json.loads(row.repro_json or "{}"),
            item_count=len(items), items_done=sum(1 for i in items if i.status in ("completed", "failed", "rejected")),
        )

    def _cp_out(self, c: CheckpointRow) -> CheckpointOut:
        assert c.id is not None
        return CheckpointOut(id=c.id, run_id=c.run_id, created_at=_utc(c.created_at), path=c.path,  # type: ignore[arg-type]
                             reason=c.reason, node_id=c.node_id)

    def _node_out(self, n: NodeRunRow) -> NodeRunOut:
        assert n.id is not None
        return NodeRunOut(
            id=n.id, run_id=n.run_id, item_index=n.item_index, node_id=n.node_id, iteration=n.iteration,
            attempt=n.attempt, status=n.status, runner=n.runner, model=n.model,
            input_text=self._read(n, "input_text"), rendered_prompt=self._read(n, "rendered_prompt"),
            rendered_system=self._read(n, "rendered_system"),
            output_text=self._read(n, "output_text"),
            output_json=json.loads(n.output_json) if n.output_json else None, replayable=n.replayable,
            raw_response=self._read(n, "raw_response"), retry_reason=n.retry_reason, input_hash=n.input_hash,
            tokens_in=n.tokens_in, tokens_out=n.tokens_out, cost_usd=n.cost_usd, duration_ms=n.duration_ms,
            error=n.error, started_at=_utc(n.started_at), finished_at=_utc(n.finished_at),  # type: ignore[arg-type]
        )
