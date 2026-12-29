"""Phase 27b: a database made by an older version is opened by this one without losing anything
(the rule for changing tables: docs/ARCHITECTURE.md, section 5)."""

from sqlalchemy import inspect, text
from sqlmodel import SQLModel

from agentloom.storage.db import make_engine


def test_columns_an_older_version_lacks_are_added_and_rows_stay(tmp_path):
    engine = make_engine(tmp_path)
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO graphs (id, name, created_at, updated_at) VALUES ('g1', 'kept', '2026-01-01', '2026-01-01')"))
        # what an older table looks like: without a column that came later
        newer = next(c.name for c in SQLModel.metadata.tables["graphs"].columns
                     if c.name not in ("id", "name", "created_at", "updated_at") and not c.index and (c.nullable or c.server_default is not None))
        conn.execute(text(f'ALTER TABLE graphs DROP COLUMN "{newer}"'))
    engine.dispose()

    again = make_engine(tmp_path)
    assert newer in {c["name"] for c in inspect(again).get_columns("graphs")}
    with again.connect() as conn:
        assert conn.execute(text("SELECT name FROM graphs WHERE id = 'g1'")).scalar() == "kept"
    again.dispose()
