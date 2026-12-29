"""Pydantic models of the run API (also the source of the generated web types)."""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from ..graph.schema import InputConfig


class RunConfig(BaseModel):
    """Budgets (RESEARCH L13): a run that reaches one stops as `paused_budget` after the current node."""

    item_limit: int | None = Field(default=None, ge=1)
    max_calls: int | None = Field(default=None, ge=1)
    max_tokens: int | None = Field(default=None, ge=1)
    max_cost_usd: float | None = Field(default=None, gt=0)
    # Fixed for every Ollama call that does not set its own `seed`, so the run can be replayed (decision log, Phase 3)
    seed: int | None = None
    # Experiments (Phase 5) cannot wait for a person: every `human` node answers "approve" by itself (recorded as `auto`).
    auto_approve: bool = False
    # Experiments run a graph many times (one item at a time): the stage nodes (train / register / eval) would run
    # every time, so they stay out of those runs (Phase 8).
    skip_stages: bool = False
    # What was put in for this run, per input node id (Phase 20: tools and comparisons). Others use the node's own.
    inputs: dict[str, InputConfig] | None = None


class ResumeRequest(BaseModel):
    """Optional new budgets for a resume; a run paused by a budget would stop again after one node otherwise."""

    max_calls: int | None = Field(default=None, ge=1)
    max_tokens: int | None = Field(default=None, ge=1)
    max_cost_usd: float | None = Field(default=None, gt=0)


class RerunRequest(BaseModel):
    """Run one recorded node execution again on exactly its recorded input. Calls the model: needs `force`."""

    node_run_id: int
    force: bool = False


class BranchRequest(BaseModel):
    """Run the graph again from `node_id` on; everything before it is reused from the recorded run. Needs `force`."""

    node_id: str
    force: bool = False
    item_index: int = Field(default=0, ge=0)  # which item of a dataset run to branch (the branch run holds that one item)


class HumanDecisionRequest(BaseModel):
    decision: Literal["approve", "reject"]
    note: str = ""


class RunCreate(RunConfig):
    graph_id: str
    version: int | None = Field(default=None, ge=1)


class NodeRunOut(BaseModel):
    id: int
    run_id: str
    item_index: int
    node_id: str
    iteration: int
    attempt: int
    status: str
    runner: str | None = None
    model: str | None = None
    input_text: str | None = None
    rendered_prompt: str | None = None
    rendered_system: str | None = None  # only when values were put into the role
    output_text: str | None = None
    output_json: dict[str, Any] | None = None
    replayable: bool | None = None
    nondeterministic: str | None = None  # why running this node again may give another result (None: it should not)
    raw_response: str | None = None
    retry_reason: str | None = None
    input_hash: str | None = None
    tokens_in: int = 0
    tokens_out: int = 0
    cost_usd: float | None = None
    duration_ms: int = 0
    error: str | None = None
    started_at: datetime
    finished_at: datetime | None = None


class CheckpointOut(BaseModel):
    id: int
    run_id: str
    created_at: datetime
    path: str
    reason: str
    node_id: str | None = None


class RunSummary(BaseModel):
    id: str
    graph_id: str
    graph_version: int
    # queued | running | waiting_human | waiting_quota | paused | paused_budget | interrupted | completed | failed | cancelled
    status: str
    started_at: datetime
    finished_at: datetime | None = None
    error: str | None = None
    paused_reason: str | None = None
    resume_at: datetime | None = None  # waiting_quota: when the run expects to go on (UTC)
    calls: int = 0
    tokens_in: int = 0
    tokens_out: int = 0
    cost_usd: float = 0.0
    config: RunConfig = Field(default_factory=RunConfig)
    graph_name: str = ""
    archived: bool = False
    name: str = ""  # display name given by the person; "" = show the graph's name
    kind: str = "run"  # run | node_rerun | branch
    parent_run_id: str | None = None
    parent_node_id: str | None = None
    parent_node_run_id: int | None = None
    resumable: bool = False
    repro: dict[str, Any] = Field(default_factory=dict)
    item_count: int = 0  # 0 = the graph has no dataset (one plain run)
    items_done: int = 0  # items that have ended (completed, failed or rejected)


class ItemOut(BaseModel):
    item_index: int
    label: str = ""
    status: str = "pending"  # pending | running | completed | failed | rejected
    passed: bool = False
    score: float | None = None
    attempts: int = 0
    error: str | None = None
    calls: int = 0
    tokens_in: int = 0
    tokens_out: int = 0
    cost_usd: float = 0.0


class ExportOut(BaseModel):
    name: str
    path: str  # relative to the data folder
    lines: int


class PendingHuman(BaseModel):
    """A `human` node waiting for an answer."""

    node_id: str
    item_index: int
    iteration: int = 0
    label: str = ""
    message: str = ""
    input_text: str = ""  # what the node received (the thing to approve)
    node_run_id: int | None = None


class RunDetail(RunSummary):
    node_runs: list[NodeRunOut] = Field(default_factory=list)
    checkpoints: list[CheckpointOut] = Field(default_factory=list)
    items: list[ItemOut] = Field(default_factory=list)
    exports: list[ExportOut] = Field(default_factory=list)
    pending_human: PendingHuman | None = None


class RunnerStatus(BaseModel):
    name: str
    available: bool
    message: str = ""
    version: str | None = None
    models: list[str] | None = None  # ollama only
    providers: dict[str, bool] | None = None  # api only: provider -> has a key
