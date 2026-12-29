"""Graph persistence. Every save appends an immutable version."""

import json
import uuid
from datetime import datetime, timezone

from sqlalchemy.engine import Engine
from sqlmodel import Session, func, select

from ..graph.schema import Criterion, GraphBody, GraphRecord, GraphSummary
from .models import GraphRow, GraphVersionRow


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _utc(naive: datetime) -> datetime:
    return naive.replace(tzinfo=timezone.utc)


def canonical_json(body: GraphBody) -> str:
    """Stable text form (sorted keys, no nulls) so stored versions diff cleanly (RESEARCH L2).

    `by_alias` keeps the JSON key "as" for edge configs.
    """
    data = body.model_dump(mode="json", by_alias=True, exclude_none=True)
    return json.dumps(data, sort_keys=True, ensure_ascii=False, indent=2)


class GraphStore:
    def __init__(self, engine: Engine):
        self.engine = engine

    def create(self, body: GraphBody, *, hidden: bool = False) -> GraphRecord:
        now = _now()
        graph_id = f"g_{uuid.uuid4().hex[:12]}"
        with Session(self.engine) as s:
            s.add(GraphRow(id=graph_id, name=body.name, created_at=now, updated_at=now, hidden=True if hidden else None))
            s.add(GraphVersionRow(graph_id=graph_id, version=1, json_text=canonical_json(body), created_at=now))
            s.commit()
        return self._record(graph_id, 1, body, now)

    def update(self, graph_id: str, body: GraphBody) -> GraphRecord | None:
        now = _now()
        with Session(self.engine) as s:
            row = s.get(GraphRow, graph_id)
            if row is None:
                return None
            latest = s.exec(
                select(func.max(GraphVersionRow.version)).where(GraphVersionRow.graph_id == graph_id)
            ).one()
            version = (latest or 0) + 1
            if body.rubric is None and latest:  # a save from a screen that does not show the rubric keeps it
                before = s.exec(select(GraphVersionRow).where(
                    GraphVersionRow.graph_id == graph_id, GraphVersionRow.version == latest)).one()
                body = body.model_copy(update={"rubric": GraphBody.model_validate_json(before.json_text).rubric})
            row.name = body.name
            row.updated_at = now
            s.add(row)
            s.add(
                GraphVersionRow(graph_id=graph_id, version=version, json_text=canonical_json(body), created_at=now)
            )
            s.commit()
        return self._record(graph_id, version, body, now)

    def set_rubric(self, graph_id: str, rubric: list[Criterion]) -> GraphRecord | None:
        """The rubric is kept with the latest version, in place: it changes nothing a run does, and a new version here
        would leave the two newest versions (the pair offered for comparison) identical."""
        with Session(self.engine) as s:
            row = s.exec(select(GraphVersionRow).where(GraphVersionRow.graph_id == graph_id)
                         .order_by(GraphVersionRow.version.desc())).first()  # type: ignore[attr-defined]
            if row is None:
                return None
            body = GraphBody.model_validate_json(row.json_text).model_copy(update={"rubric": rubric})
            row.json_text = canonical_json(body)
            s.add(row)
            s.commit()
        return self.get(graph_id)

    def get(self, graph_id: str, version: int | None = None) -> GraphRecord | None:
        with Session(self.engine) as s:
            if s.get(GraphRow, graph_id) is None:
                return None
            q = select(GraphVersionRow).where(GraphVersionRow.graph_id == graph_id)
            q = q.where(GraphVersionRow.version == version) if version is not None else q.order_by(
                GraphVersionRow.version.desc()  # type: ignore[attr-defined]
            )
            ver = s.exec(q).first()
            if ver is None:
                return None
            body = GraphBody.model_validate_json(ver.json_text)
            return self._record(graph_id, ver.version, body, ver.created_at)

    def hide(self, graph_id: str) -> bool:
        """"Delete" for the person: out of the list. The rows stay, because runs point at them."""
        with Session(self.engine) as s:
            row = s.get(GraphRow, graph_id)
            if row is None:
                return False
            row.hidden = True
            s.add(row)
            s.commit()
        return True

    def archive(self, graph_id: str, archived: bool) -> bool:
        with Session(self.engine) as s:
            row = s.get(GraphRow, graph_id)
            if row is None:
                return False
            row.archived = archived
            s.add(row)
            s.commit()
        return True

    def list(self) -> list[GraphSummary]:
        with Session(self.engine) as s:
            out: list[GraphSummary] = []
            for row in s.exec(select(GraphRow).order_by(GraphRow.updated_at.desc())):  # type: ignore[attr-defined]
                if row.hidden:
                    continue
                latest = s.exec(
                    select(func.max(GraphVersionRow.version)).where(GraphVersionRow.graph_id == row.id)
                ).one()
                out.append(GraphSummary(id=row.id, name=row.name, version=latest or 0, updated_at=_utc(row.updated_at), archived=bool(row.archived)))
            return out

    @staticmethod
    def _record(graph_id: str, version: int, body: GraphBody, created_at: datetime) -> GraphRecord:
        # Pass the already-validated model objects through: dumping to dicts would lose the "as" alias.
        return GraphRecord(
            id=graph_id,
            version=version,
            created_at=_utc(created_at),
            name=body.name,
            nodes=body.nodes,
            edges=body.edges,
            rubric=body.rubric,
        )
