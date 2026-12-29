"""SQLite access for experiments: the experiment row and the list of runs that belong to it."""

import json
import secrets
from datetime import datetime, timezone

from sqlalchemy.engine import Engine
from sqlmodel import Session, select

from ..storage.models import ExperimentRow, ExperimentRunRow
from .models import ExperimentCreate


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class ExperimentStore:
    def __init__(self, engine: Engine):
        self.engine = engine

    def create(self, cfg: ExperimentCreate) -> str:
        exp_id = f"x_{secrets.token_hex(6)}"
        with Session(self.engine) as s:
            s.add(ExperimentRow(id=exp_id, kind=cfg.kind, name=cfg.name, status="queued", created_at=_now(),
                                config_json=cfg.model_dump_json()))
            s.commit()
        return exp_id

    def get(self, exp_id: str) -> ExperimentRow | None:
        with Session(self.engine) as s:
            return s.get(ExperimentRow, exp_id)

    def list_all(self, limit: int = 100) -> list[ExperimentRow]:
        with Session(self.engine) as s:
            return list(s.exec(select(ExperimentRow).order_by(ExperimentRow.created_at.desc()).limit(limit)))  # type: ignore[attr-defined]

    def set_status(self, exp_id: str, status: str, *, error: str | None = None, paused_reason: str | None = None) -> None:
        with Session(self.engine) as s:
            row = s.get(ExperimentRow, exp_id)
            if row is None:
                return
            row.status = status
            row.error = error
            row.paused_reason = paused_reason
            row.finished_at = _now() if status in ("completed", "failed", "cancelled") else None
            s.add(row)
            s.commit()

    def update_config(self, exp_id: str, cfg: ExperimentCreate) -> None:
        with Session(self.engine) as s:
            row = s.get(ExperimentRow, exp_id)
            if row is not None:
                row.config_json = cfg.model_dump_json()
                s.add(row)
                s.commit()

    def set_result(self, exp_id: str, result: dict) -> None:
        with Session(self.engine) as s:
            row = s.get(ExperimentRow, exp_id)
            if row is not None:
                row.result_json = json.dumps(result, ensure_ascii=False)
                s.add(row)
                s.commit()

    def interrupt_unfinished(self) -> int:
        """Experiments that were going when the last engine stopped are not going now."""
        with Session(self.engine) as s:
            rows = list(s.exec(select(ExperimentRow).where(ExperimentRow.status.in_(["queued", "running"]))))  # type: ignore[attr-defined]
            for r in rows:
                r.status = "interrupted"
                s.add(r)
            s.commit()
            return len(rows)

    # ---- units

    def put_unit(self, exp_id: str, arm: str, item_index: int, epoch: int, run_id: str, position: int) -> None:
        with Session(self.engine) as s:
            row = s.get(ExperimentRunRow, (exp_id, arm, item_index, epoch))
            if row is None:
                row = ExperimentRunRow(experiment_id=exp_id, arm=arm, item_index=item_index, epoch=epoch, run_id=run_id, position=position)
            else:
                row.run_id, row.position = run_id, position
            s.add(row)
            s.commit()

    def units(self, exp_id: str) -> list[ExperimentRunRow]:
        with Session(self.engine) as s:
            q = select(ExperimentRunRow).where(ExperimentRunRow.experiment_id == exp_id).order_by(ExperimentRunRow.position)  # type: ignore[arg-type]
            return list(s.exec(q))

    def latest_completed_aa(self, graph_id: str, version: int, node_id: str | None, field: str) -> ExperimentRow | None:
        """The newest finished A/A experiment of this graph version and metric (its interval is the noise reference)."""
        with Session(self.engine) as s:
            rows = s.exec(select(ExperimentRow).where(ExperimentRow.kind == "aa").where(ExperimentRow.status == "completed")
                          .order_by(ExperimentRow.created_at.desc()))  # type: ignore[attr-defined]
            for r in rows:
                cfg = ExperimentCreate.model_validate_json(r.config_json)
                same_metric = (cfg.metric.node_id if cfg.metric else None) == node_id and (cfg.metric.field if cfg.metric else "score") == field
                if cfg.a.graph_id == graph_id and cfg.a.version == version and same_metric:
                    return r
        return None
