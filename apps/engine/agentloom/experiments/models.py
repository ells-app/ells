"""Pydantic models of the experiments API (also the source of the generated web types)."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from ..graph.schema import DatasetConfig


class Arm(BaseModel):
    graph_id: str
    version: int | None = Field(default=None, ge=1)  # None = the newest saved version when the experiment is created


class MetricRef(BaseModel):
    """The number to compare: field `field` of the JSON output of node `node_id` (the last pass of each item)."""

    node_id: str
    field: str = "score"


class RunBudget(BaseModel):
    """Budgets of every single run of the experiment (RESEARCH L13). A run that reaches one stops; the unit counts as it is."""

    max_calls: int | None = Field(default=None, ge=1)
    max_tokens: int | None = Field(default=None, ge=1)
    max_cost_usd: float | None = Field(default=None, gt=0)


class Variant(BaseModel):
    """A graph with one node taken out, or the reason that node was not tested."""

    node_id: str
    label: str = ""
    graph_id: str | None = None
    version: int | None = None
    skipped: str = ""


class ModelChoice(BaseModel):
    """A model the tuner may switch a node to."""

    runner: Literal["claude_code", "codex", "gemini_cli", "ollama", "api", "mock"] = "claude_code"
    model: str = ""
    cost_rank: float | None = None  # how expensive, only for ordering (lower = cheaper); by default guessed from the name


class TuneSpec(BaseModel):
    """What to tune (7c): keep the score at `target_min` or above, and make the nodes `nodes` cheaper by trying `models`."""

    target_min: float  # the lowest score (mean over the exploration items) a cheaper graph may have
    nodes: list[str] = Field(min_length=1)  # session nodes whose model may change, in the order they are tried
    models: list[ModelChoice] = Field(min_length=1)  # candidates, tried cheapest first
    max_runs: int | None = Field(default=None, ge=1)  # most runs (single-item) the whole search may start


class ExperimentCreate(BaseModel):
    # aa: the same graph twice, to measure the noise of repeated runs; ablation: A without each removable node in turn (7b)
    kind: Literal["ab", "aa", "ablation", "tune"] = "ab"
    name: str = ""
    a: Arm
    b: Arm | None = None  # ignored for aa (B = A)
    n: int = Field(default=3, ge=1, le=1000)  # items
    epochs: int = Field(default=1, ge=1, le=20)  # repetitions of every item
    seed: int = 0
    metric: MetricRef | None = None
    dataset_override: DatasetConfig | None = None  # which items to use instead of A's dataset node
    min_effect: float | None = Field(default=None, gt=0)  # smallest difference of the metric that matters
    run: RunBudget = Field(default_factory=RunBudget)
    # ablation: the nodes to take out (default: the ones marked `removable`), and the share of the items held back for the final numbers
    candidates: list[str] | None = None
    holdout_ratio: float = Field(default=0.5, ge=0, le=0.8)
    variants: list["Variant"] = Field(default_factory=list)  # filled in by the server: one graph per node taken out
    tune: TuneSpec | None = None  # kind "tune"
    max_cost_usd: float | None = Field(default=None, gt=0)  # whole experiment: stop (paused_budget) before the next run


class ExperimentResume(BaseModel):
    max_cost_usd: float | None = Field(default=None, gt=0)  # a new whole-experiment cost limit


class UnitOut(BaseModel):
    arm: str
    item_index: int
    epoch: int
    run_id: str
    run_status: str = ""
    position: int = 0


class PairedOut(BaseModel):
    n: int
    mean_a: float | None = None
    mean_b: float | None = None
    mean_diff: float | None = None  # B - A
    ci_low: float | None = None
    ci_high: float | None = None
    cohens_d: float | None = None
    # no_data | insufficient | different | no_difference | equivalent | meaningful
    verdict: str = "no_data"
    sample_level: str = "too_small"  # too_small | weak | fair | good
    sample_note: str = ""
    rel_diff: float | None = None
    ci_level: float = 0.95  # raised when the interval is corrected for several comparisons


class MetricResult(BaseModel):
    key: str  # score | pass_rate | attempts | tokens | cost | time
    label: str
    unit: str = ""
    lower_is_better: bool = False
    stats: PairedOut


class ItemRowOut(BaseModel):
    item_index: int
    label: str = ""
    a: dict[str, float | None] = Field(default_factory=dict)  # metric key -> value (mean over epochs)
    b: dict[str, float | None] = Field(default_factory=dict)


class NoiseOut(BaseModel):
    """The "± x" of an A/A experiment of the same graph, shown beside the A/B difference."""

    experiment_id: str
    half_width: float
    n: int


class AblationRow(BaseModel):
    node_id: str
    label: str = ""
    skipped: str = ""  # why the node was not tested
    explore: PairedOut | None = None  # variant - full graph on the exploration items (what the ranking used)
    confirm: PairedOut | None = None  # the same on the held-out items: the numbers to believe
    cost: PairedOut | None = None
    cost_rel: float | None = None  # change of the cost when the node is taken out (-0.4 = 40 % cheaper)
    candidate: bool = False  # takes nothing from the score (on the exploration items) and saves money: worth taking out


class AblationResult(BaseModel):
    metric_label: str = ""
    rows: list[AblationRow] = Field(default_factory=list)
    split: bool = False  # exploration and confirmation items are different items
    explore_items: list[int] = Field(default_factory=list)
    confirm_items: list[int] = Field(default_factory=list)
    comparisons: int = 0
    ci_level: float = 0.95  # corrected for `comparisons`
    warnings: list[str] = Field(default_factory=list)


class TuneChange(BaseModel):
    node_id: str
    label: str = ""
    runner: str
    model: str


class TuneStep(BaseModel):
    """One node of the search: what was tried and what came of it ("채점: opus → sonnet, 점수 −0.4 ± 1.1, 비용 −52%")."""

    node_id: str
    label: str = ""
    from_model: str = ""
    to_model: str = ""
    runner: str = ""
    model: str = ""
    tried: bool = False  # False: nothing was tried (see reason)
    adopted: bool = False
    reason: str = ""
    explore: PairedOut | None = None  # candidate - graph so far, on the exploration items
    cost_rel: float | None = None
    summary: str = ""


class TuneApplied(BaseModel):
    graph_id: str
    version: int


class TuneResult(BaseModel):
    metric_label: str = ""
    target_min: float = 0.0
    base_score: float | None = None  # the original graph, exploration items
    final_score: float | None = None  # the tuned graph, exploration items
    steps: list[TuneStep] = Field(default_factory=list)
    trials: int = 0
    adopted: int = 0
    ci_level: float = 0.95
    split: bool = False
    explore_items: list[int] = Field(default_factory=list)
    confirm_items: list[int] = Field(default_factory=list)
    confirm: PairedOut | None = None  # tuned - original on the held-out items
    confirm_cost: PairedOut | None = None
    cost_rel: float | None = None
    changes: list[TuneChange] = Field(default_factory=list)  # what "apply" will set
    runs_used: int = 0
    stopped: str = ""
    warnings: list[str] = Field(default_factory=list)
    headline: str = ""
    applied: TuneApplied | None = None  # set once the changes were saved as a new graph version


class ExperimentResult(BaseModel):
    tune: TuneResult | None = None
    ablation: AblationResult | None = None
    metrics: list[MetricResult] = Field(default_factory=list)
    rows: list[ItemRowOut] = Field(default_factory=list)
    items_total: int = 0
    items_paired: int = 0  # items that have a value in both arms (for the main metric)
    headline: str = ""
    noise: NoiseOut | None = None


class ExperimentSummary(BaseModel):
    id: str
    kind: str
    name: str = ""
    status: str
    created_at: datetime
    finished_at: datetime | None = None
    a: Arm
    b: Arm
    a_name: str = ""
    b_name: str = ""
    n: int
    epochs: int = 1
    metric: MetricRef | None = None
    units_total: int = 0
    units_done: int = 0
    cost_usd: float = 0.0
    error: str | None = None
    paused_reason: str | None = None
    archived: bool = False
    resumable: bool = False


class ExperimentDetail(ExperimentSummary):
    config: ExperimentCreate
    units: list[UnitOut] = Field(default_factory=list)
    result: ExperimentResult | None = None
