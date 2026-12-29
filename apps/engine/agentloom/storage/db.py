from pathlib import Path

from sqlalchemy import event, inspect, text
from sqlalchemy.engine import Engine
from sqlmodel import SQLModel, create_engine

from . import models  # noqa: F401  (registers tables on SQLModel.metadata)


def add_missing_columns(engine: Engine) -> list[str]:
    """`create_all` never alters an existing table, so a database made by an older version lacks newer columns.

    Adds every column the models have and the table lacks (all of them are nullable or have a server default).
    Returns what it added, as "table.column".
    """
    added: list[str] = []
    insp = inspect(engine)
    with engine.begin() as conn:
        for table in SQLModel.metadata.sorted_tables:
            if not insp.has_table(table.name):
                continue
            have = {c["name"] for c in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name in have:
                    continue
                ddl = f'ALTER TABLE "{table.name}" ADD COLUMN "{col.name}" {col.type.compile(engine.dialect)}'
                if col.server_default is not None:
                    arg = col.server_default.arg
                    literal = str(getattr(arg, "text", arg)).replace("'", "''")
                    ddl += f" DEFAULT '{literal}'"
                elif not col.nullable:
                    raise RuntimeError(f"cannot add NOT NULL column {table.name}.{col.name} without a default")
                conn.execute(text(ddl))
                added.append(f"{table.name}.{col.name}")
    return added


def make_engine(data_dir: Path) -> Engine:
    """Create the SQLite engine at <data_dir>/agentloom.db and make sure tables and columns exist."""
    data_dir.mkdir(parents=True, exist_ok=True)
    engine = create_engine(
        f"sqlite:///{(data_dir / 'agentloom.db').as_posix()}",
        connect_args={"check_same_thread": False},
    )

    @event.listens_for(engine, "connect")
    def _pragmas(dbapi_conn, _record):  # pragma: no cover - trivial
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA journal_mode=WAL")
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    SQLModel.metadata.create_all(engine)
    add_missing_columns(engine)
    return engine