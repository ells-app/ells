from pydantic import NaiveDatetime
from sqlalchemy import Column, String, Text
from sqlmodel import Field, SQLModel

# SQLite stores no timezone, so rows hold naive datetimes that are always UTC.
# The store converts to timezone-aware UTC at the API boundary.


class GraphRow(SQLModel, table=True):
    __tablename__ = "graphs"

    id: str = Field(primary_key=True)
    name: str
    created_at: NaiveDatetime
    updated_at: NaiveDatetime
    hidden: bool | None = None  # graphs an experiment made for its variants: real graphs (runs link to them), but not listed
    archived: bool | None = None  # put away by the person: listed only in the archive


class GraphVersionRow(SQLModel, table=True):
    """Immutable snapshot: a new row per save, never updated."""

    __tablename__ = "graph_versions"

    graph_id: str = Field(primary_key=True, foreign_key="graphs.id")
    version: int = Field(primary_key=True)
    # Column is named "json" in the DB; the attribute avoids shadowing SQLModel.json().
    json_text: str = Field(sa_column=Column("json", Text, nullable=False))
    created_at: NaiveDatetime


class RunRow(SQLModel, table=True):
    """One execution of one graph version (docs/ARCHITECTURE.md section 5)."""

    __tablename__ = "runs"

    id: str = Field(primary_key=True)
    graph_id: str = Field(foreign_key="graphs.id", index=True)
    graph_version: int
    # queued | running | waiting_human | waiting_quota | paused | paused_budget | interrupted | completed | failed | cancelled
    status: str = Field(index=True)
    started_at: NaiveDatetime
    finished_at: NaiveDatetime | None = None
    seed: int | None = None
    notes: str = ""
    # what the person calls this run; empty = the graph's name is shown
    name: str = Field(default="", sa_column=Column("name", String, nullable=False, server_default=""))
    archived: bool | None = None  # put away by the person: listed only in the archive, still counted on the home screen
    error: str | None = Field(default=None, sa_column=Column("error", Text, nullable=True))
    # budgets + item limit as JSON (RunConfig); NULL fields = no limit (RESEARCH L13)
    config_json: str = Field(default="{}", sa_column=Column("config_json", Text, nullable=False, server_default="{}"))
    # running totals, also what the budget check reads
    calls: int = 0
    tokens_in: int = 0
    tokens_out: int = 0
    cost_usd: float = 0.0
    paused_reason: str | None = None
    # when a run waiting for a usage limit (`waiting_quota`) expects to go on (UTC, naive like the other times)
    resume_at: NaiveDatetime | None = None
    # run = started from the graph, node_rerun = one node again on a recorded input, branch = continued from a node
    kind: str = Field(default="run", sa_column=Column("kind", String, nullable=False, server_default="run"))
    parent_run_id: str | None = Field(default=None, index=True)
    parent_node_id: str | None = None
    parent_node_run_id: int | None = None
    # what is needed to reproduce the run: runner versions, Ollama model digests, seed (docs/ARCHITECTURE.md decision log)
    repro_json: str = Field(default="{}", sa_column=Column("repro_json", Text, nullable=False, server_default="{}"))


def _text() -> Column:
    return Column(Text, nullable=True)


class NodeRunRow(SQLModel, table=True):
    """One execution of one node. Everything that went to / came from the model is kept (RESEARCH L3).

    A text over 10 KB is written to data/runs/<run_id>/ and the DB keeps only the path in `<field>_path`.
    """

    __tablename__ = "node_runs"

    id: int | None = Field(default=None, primary_key=True)
    run_id: str = Field(foreign_key="runs.id", index=True)
    item_index: int = 0
    node_id: str
    iteration: int = 0  # 0 = first execution; +1 per loop-back
    attempt: int = 1  # model calls this execution needed (a JSON re-ask makes 2)
    status: str  # running | completed | failed | cancelled | skipped
    runner: str | None = None
    model: str | None = None

    input_text: str | None = Field(default=None, sa_column=_text())
    input_text_path: str | None = None
    rendered_prompt: str | None = Field(default=None, sa_column=_text())
    rendered_prompt_path: str | None = None
    # the role text as sent, when values were put into it (None: exactly the node's role)
    rendered_system: str | None = Field(default=None, sa_column=_text())
    rendered_system_path: str | None = None
    output_text: str | None = Field(default=None, sa_column=_text())
    output_text_path: str | None = None
    output_json: str | None = Field(default=None, sa_column=_text())
    raw_response: str | None = Field(default=None, sa_column=_text())
    raw_response_path: str | None = None
    retry_reason: str | None = Field(default=None, sa_column=_text())
    # sha256 over the rendered prompt, system, model, params and runner version (decision log (2), RESEARCH L5)
    input_hash: str | None = None
    # same input is expected to give the same answer again (temperature 0 or fixed seed); None = not a model call
    replayable: bool | None = None

    tokens_in: int = 0
    tokens_out: int = 0
    cost_usd: float | None = None
    duration_ms: int = 0
    error: str | None = Field(default=None, sa_column=_text())
    started_at: NaiveDatetime
    finished_at: NaiveDatetime | None = None

class CheckpointRow(SQLModel, table=True):
    """A saved copy of a run's state (`state.json` at that moment). state.json itself is the latest autosave."""

    __tablename__ = "checkpoints"

    id: int | None = Field(default=None, primary_key=True)
    run_id: str = Field(foreign_key="runs.id", index=True)
    created_at: NaiveDatetime
    path: str  # relative to the data dir
    reason: str  # checkpoint_node | manual | pause | budget | final
    node_id: str | None = None  # the node that had just finished

class RunItemRow(SQLModel, table=True):
    """One item of a dataset run (an "Item run"): what it was, how it ended, and the numbers the summary shows."""

    __tablename__ = "run_items"

    run_id: str = Field(primary_key=True, foreign_key="runs.id")
    item_index: int = Field(primary_key=True)
    label: str = ""  # file name, or "줄 N" for JSONL
    # pending | running | completed | failed | rejected
    status: str = "pending"
    passed: bool = False  # reached a final node (and, for export, wrote a line)
    score: float | None = None  # `score` of the last JSON output that had one
    attempts: int = 0  # most passes any node needed (the student's tries in a distillation loop)
    error: str | None = Field(default=None, sa_column=_text())
    calls: int = 0
    tokens_in: int = 0
    tokens_out: int = 0
    cost_usd: float = 0.0
    finished_at: NaiveDatetime | None = None


class HumanDecisionRow(SQLModel, table=True):
    """A person's answer at a `human` node. Replays (resume, branch) reuse it instead of asking again (RESEARCH L6)."""

    __tablename__ = "human_decisions"

    id: int | None = Field(default=None, primary_key=True)
    run_id: str = Field(foreign_key="runs.id", index=True)
    node_id: str
    item_index: int = 0
    iteration: int = 0  # which pass of the node (a human node inside a loop is asked again each time)
    decision: str  # approve | reject
    note: str = ""
    decided_at: NaiveDatetime
    source: str = "user"  # user | auto (once_per_run) | reused (copied into a branch)


class ExperimentRow(SQLModel, table=True):
    """A graph experiment (Phase 5): A/B or A/A over the same items. The config is the resolved request; the result is
    written when the experiment ends (a running one is analysed on demand from its unit runs)."""

    __tablename__ = "experiments"

    id: str = Field(primary_key=True)
    kind: str  # ab | aa
    name: str = ""
    archived: bool | None = None  # put away together with all its runs
    # queued | running | completed | failed | cancelled | paused_budget | interrupted
    status: str = Field(index=True)
    created_at: NaiveDatetime
    finished_at: NaiveDatetime | None = None
    config_json: str = Field(default="{}", sa_column=Column("config_json", Text, nullable=False, server_default="{}"))
    result_json: str | None = Field(default=None, sa_column=_text())
    error: str | None = Field(default=None, sa_column=_text())
    paused_reason: str | None = None


class ExperimentRunRow(SQLModel, table=True):
    """Links one run to the experiment: which arm, which item, which repetition (epoch)."""

    __tablename__ = "experiment_runs"

    experiment_id: str = Field(primary_key=True, foreign_key="experiments.id")
    arm: str = Field(primary_key=True)  # a | b
    item_index: int = Field(primary_key=True)
    epoch: int = Field(primary_key=True)
    run_id: str = Field(foreign_key="runs.id", index=True)
    position: int = 0  # order the units were started in (A1, B1, A2, B2 ...)
