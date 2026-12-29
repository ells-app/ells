"""Graph schema: the single source of truth (web types are generated from it).

See docs/ARCHITECTURE.md section 2. Nodes and edges are discriminated unions on
`type`; every node type has its own config model. Semantic checks (cycles, condition
syntax, missing max_iterations ...) live in `validate.py`, not here, so that an
incomplete graph can still be saved and then explained to the user in Korean.
"""

from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class Position(BaseModel):
    x: float = 0.0
    y: float = 0.0


# --------------------------------------------------------------------------- node configs


class _Config(BaseModel):
    # Unknown keys are rejected so typos never get silently dropped on save.
    model_config = ConfigDict(extra="forbid")


class SessionConfig(_Config):
    runner: Literal["claude_code", "codex", "gemini_cli", "ollama", "api", "mock"] = "claude_code"  # api: Anthropic / OpenAI / Gemini through LiteLLM (Phase 7a)
    model: str = ""
    role: str = ""
    input_template: str = ""
    output_format: Literal["text", "json"] = "text"
    # JSON Schema subset (object/array/string/number/integer/boolean/enum, nested). RESEARCH L4.
    output_schema: dict[str, Any] | None = None
    params: dict[str, Any] = Field(default_factory=dict)  # temperature, seed, mock_responses ...
    workdir: str = "shared"
    allowed_tools: list[str] = Field(default_factory=list)


class DatasetConfig(_Config):
    """One item per file (`folder`) or per non-empty line (`jsonl`). The graph below runs once per item."""

    source: Literal["folder", "jsonl"] = "folder"
    path: str = ""
    glob: str = "*.md"
    limit: int | None = None
    shuffle: bool = False
    seed: int | None = None  # for `shuffle`; the same seed gives the same order


class HumanConfig(_Config):
    once_per_run: bool = True
    message: str = ""


class CheckpointConfig(_Config):
    pass


class ExportConfig(_Config):
    """Appends one training example per item to data/runs/<run_id>/export/<name>.jsonl (Phase 4)."""

    name: str = "export"  # file name without extension
    format: Literal["chat", "pair"] = "chat"
    source_node: str = ""  # the session node whose input / output become the example
    input_of: Literal["first", "last"] = "first"  # which pass of source_node supplies the input (the answer is always the last)
    score_node: str = ""  # the node whose latest JSON output `condition` and `pair.score` read
    condition: str = ""  # e.g. "score >= 85"; an item that fails it is not exported


# General teams (Phase 20): what a person puts in and what they get back.


class InputConfig(_Config):
    """What a person puts in. Several files or lines make the graph run once per item, like a dataset."""

    kind: Literal["file", "text", "folder", "list"] = "text"
    text: str = ""  # `text`: the whole thing is one item. `list`: one item per line, or CSV (see `csv`)
    files: list[str] = Field(default_factory=list)  # `file`: uploaded files, paths under the data folder
    folder: str = ""  # `folder`: every txt / md / pdf / docx file in it is one item
    csv: bool = False  # `list`: the text is CSV with a header row; each row is one item of "column: value" lines


class OutputConfig(_Config):
    title: str = ""  # heading of the result document; empty = the graph's name


class Criterion(_Config):
    """One line of the rubric an AI judge scores with, 1 to 5 (Phase 20)."""

    name: str = Field(min_length=1, max_length=60)
    description: str = Field(default="", max_length=200)


# --------------------------------------------------------------------------- nodes


class NodeUi(BaseModel):
    """How the canvas shows one node (Phase 11). Display only: execution, hashing and checks never read it."""

    model_config = ConfigDict(extra="forbid")
    free_pos: Position | None = None  # place on the free canvas (`position` keeps the same value for older readers)
    map_pos: Position | None = None  # place in the automatic "map" view, when moved by hand there
    card_pos: Position | None = None  # place of the card in the editor (Phase 12); absent = arranged on first open
    pinned: bool | None = None  # "tidy up" leaves a pinned node where it is
    memo: str | None = None  # one line shown under the station name


class _NodeBase(BaseModel):
    id: str = Field(min_length=1)
    label: str = ""
    position: Position = Field(default_factory=Position)
    # Marks a node the ablation experiment may take out (Phase 7b). None = not saved at all, so old graphs stay as they are.
    removable: bool | None = None
    # Display only: nodes with the same name are drawn inside one box on the canvas. Execution never reads it.
    group: str | None = None
    ui: NodeUi | None = None


class SessionNode(_NodeBase):
    type: Literal["session"] = "session"
    config: SessionConfig = Field(default_factory=SessionConfig)


class DatasetNode(_NodeBase):
    type: Literal["dataset"] = "dataset"
    config: DatasetConfig = Field(default_factory=DatasetConfig)


class HumanNode(_NodeBase):
    type: Literal["human"] = "human"
    config: HumanConfig = Field(default_factory=HumanConfig)


class CheckpointNode(_NodeBase):
    type: Literal["checkpoint"] = "checkpoint"
    config: CheckpointConfig = Field(default_factory=CheckpointConfig)


class ExportNode(_NodeBase):
    type: Literal["export"] = "export"
    config: ExportConfig = Field(default_factory=ExportConfig)


class InputNode(_NodeBase):
    type: Literal["input"] = "input"
    config: InputConfig = Field(default_factory=InputConfig)


class OutputNode(_NodeBase):
    type: Literal["output"] = "output"
    config: OutputConfig = Field(default_factory=OutputConfig)


class RouterRule(_Config):
    condition: str = ""  # same syntax as an edge condition, read from the JSON output of the node that feeds the router
    edge: str = ""  # id of an outgoing edge of the router: the one that fires when the condition is true
    label: str = ""


class RouterConfig(_Config):
    """Sends its input along exactly one outgoing edge: the one of the first rule whose condition holds (Phase 7a)."""

    rules: list[RouterRule] = Field(default_factory=list)
    default_edge: str = ""  # taken when no rule matches; empty: no edge fires and the targets are skipped


class RouterNode(_NodeBase):
    type: Literal["router"] = "router"
    config: RouterConfig = Field(default_factory=RouterConfig)


# Stage nodes (Phase 8): they run ONCE, after every item of the dataset is over, on what the items produced
# (the export file). They are not part of the per-item pass of the graph.


class TrainConfig(_Config):
    """An external training command: a Python of its own (never the engine's), a training script and a converter.

    Contract of the scripts (the `scicheck-qlora` preset follows it):
      train:   <python> <train_script> --config <config_file> --data <jsonl> --out <dir> --control-dir <dir>
               [--init-adapter <dir>] [--model <id>] [--max-steps <n>]   exit 0 done / 3 stopped after saving a checkpoint
      convert: <python> <convert_script> --config <config_file> --adapter <dir>/adapter --out <file.gguf> [--base-dir <dir>]
    A pause creates `STOP` in the control folder; running again continues from the saved checkpoint."""

    preset: Literal["scicheck-qlora", "custom"] = "scicheck-qlora"
    # An empty field takes the preset's value; with `custom` python and train_script are required.
    python: str = ""
    train_script: str = ""
    convert_script: str = ""
    config_file: str = ""
    workdir: str = ""  # the folder the commands run in (the training project's root)
    vcvars: str = ""  # vcvars64.bat: its environment is merged in (Triton needs cl.exe)
    ze_path: str = ""  # ZE_PATH of the Level Zero SDK
    hf_home: str = ""  # HF_HOME: where the Hugging Face model cache lives
    env: dict[str, str] = Field(default_factory=dict)  # extra environment variables
    data: str = ""  # training JSONL; empty = the export file of the node that feeds this one
    model: str = ""  # --model: overrides the base model of the training config (a small one for smoke tests)
    base_dir: str = ""  # --base-dir of the converter (config/tokenizer of the base model)
    max_steps: int | None = Field(default=None, ge=1)
    init_adapter: str = ""  # "{best_adapter}": the adapter of the best model (a scicheck prepare step must come first)
    convert: bool = True  # also turn the adapter into a GGUF adapter Ollama can load
    train_args: list[str] = Field(default_factory=list)
    convert_args: list[str] = Field(default_factory=list)
    timeout_min: int = Field(default=720, ge=1)


class RegisterConfig(_Config):
    """Makes an Ollama model out of a base model plus a GGUF adapter: writes a Modelfile and runs `ollama create`."""

    model_name: str = ""  # the new name, e.g. "ells-distill:v1"
    base_model: str = ""  # Modelfile `FROM`, an Ollama model the adapter was trained for
    adapter: str = ""  # GGUF adapter file; empty = the one the train node produced
    system: str = ""  # optional SYSTEM line
    parameters: dict[str, Any] = Field(default_factory=dict)  # PARAMETER lines (temperature, num_ctx ...)
    ollama: str = "ollama"  # the program to run


class EvalConfig(_Config):
    """Runs two Ollama models over the same evaluation set and compares them item by item (paired difference +
    bootstrap interval, like an A/B experiment). The set is a JSONL of chat examples: the last `assistant` message is
    the reference answer, the messages before it are the prompt."""

    # `scicheck-dev`: the frozen dev split of the scicheck-distill project (read only), asked the way scicheck asks (its system
    # prompt, JSON schema as `format`, its temperature / num_ctx / seed) and scored with `scicheck-f1`. `path` and `scorer` are then ignored.
    preset: Literal["custom", "scicheck-dev"] = "custom"
    baseline_model: str = ""  # the model before training
    model: str = ""  # the new model; empty = the one the register node made
    path: str = ""  # evaluation JSONL; empty = the training data (warned: that flatters the new model)
    limit: int | None = Field(default=None, ge=1)
    # exact / json_equal / json_field: 1 or 0 per item. token_f1: how much of the reference answer's words the model's answer has (0..1), for free text.
    # scicheck-f1: the metrics of scicheck-distill (f1_strict, precision, recall, clean_fp_rate, recall by error type) over the whole set.
    scorer: Literal["exact", "json_field", "json_equal", "token_f1", "scicheck-f1"] = "json_field"
    field: str = ""  # json_field: the top-level key whose value must match the reference
    user_suffix: str = ""  # appended to the last user message (the training did the same, e.g. " /no_think")
    think: bool | None = None  # Ollama `think` option for models that can reason
    temperature: float = 0.0
    seed: int = 0
    num_predict: int = Field(default=512, ge=1)
    num_ctx: int | None = Field(default=None, ge=256)  # Ollama context window; empty = the model's own
    timeout_s: int = Field(default=300, ge=1)
    # Asks every item this many times (whole passes, one after the other) and reports how often each item got the same
    # answer. Scores, differences and the promotion rule always use the first pass, so k changes no verdict.
    repeats: int = Field(default=1, ge=1, le=10)


class PromoteConfig(_Config):
    """The promotion rule of scicheck-distill as a node: the model the eval node tested replaces the one it was compared with
    (the baseline) when `metric` rose by at least `min_delta` AND `fp_metric` rose by at most `fp_slack`; a large gain
    (`big_gain`) relaxes the allowance to `big_fp_slack`.

    `preset: scicheck` takes every value from the `rounds:` block of scicheck-distill's config when the node runs; a
    field that is filled in overrides that one value. `custom` uses only what is written here. The same rule can be written
    as an edge condition on the eval node's output, see `condition` in this node's result."""

    preset: Literal["scicheck", "custom"] = "scicheck"
    metric: str | None = None
    min_delta: float | None = None
    fp_metric: str | None = None
    fp_slack: float | None = None
    big_gain: float | None = None
    big_fp_slack: float | None = None


class ScicheckConfig(_Config):
    """One step of a scicheck-distill round, run with scicheck's own code in its own Python (`.venv`). scicheck's folder
    is only read: `prepare` copies what the round needs into data/runs/<run>/scicheck and every later step works there.
    Settings come from scicheck's config/config.yaml; the two sizes below override it (rehearsals)."""

    step: Literal["prepare", "rollout", "score", "analyze", "targeted_gen", "verify_new", "audit", "build_data", "check_stop"] = "prepare"
    root: str = ""  # empty = the scicheck-distill folder of this PC
    rollout_size: int | None = Field(default=None, ge=1)  # rounds.train_sample_per_round
    targeted_items: int | None = Field(default=None, ge=1)  # rounds.targeted_items_per_round
    timeout_min: int = Field(default=1440, ge=1)


class ScicheckNode(_NodeBase):
    type: Literal["scicheck"] = "scicheck"
    config: ScicheckConfig = Field(default_factory=ScicheckConfig)


class TrainNode(_NodeBase):
    type: Literal["train"] = "train"
    config: TrainConfig = Field(default_factory=TrainConfig)


class RegisterNode(_NodeBase):
    type: Literal["register"] = "register"
    config: RegisterConfig = Field(default_factory=RegisterConfig)


class EvalNode(_NodeBase):
    type: Literal["eval"] = "eval"
    config: EvalConfig = Field(default_factory=EvalConfig)


class PromoteNode(_NodeBase):
    type: Literal["promote"] = "promote"
    config: PromoteConfig = Field(default_factory=PromoteConfig)


Node = Annotated[
    SessionNode | DatasetNode | HumanNode | CheckpointNode | ExportNode | RouterNode | TrainNode | RegisterNode | EvalNode | PromoteNode | ScicheckNode | InputNode | OutputNode,
    Field(discriminator="type"),
]

STAGE_NODE_TYPES = ("train", "register", "eval", "promote", "scicheck")  # run once after all items (Phase 8)
RESERVED_NODE_TYPES: dict[str, str] = {}  # (no type is reserved any more)


# --------------------------------------------------------------------------- edges


class EdgeConfig(BaseModel):
    """Shared by handoff, parallel and loop. `max_iterations` is only meaningful for loop."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    # JSON key is "as" (a Python keyword), so the attribute is `as_` with an alias.
    as_: str | None = Field(default=None, alias="as")
    mode: Literal["full", "field", "file"] = "full"
    field: str | None = None
    condition: str | None = None
    max_iterations: int | None = None
    # With a condition: when it is false the target node is skipped even if its other inputs arrived.
    # (Without it a node runs as soon as any one of its inputs is active.)
    required: bool | None = None


class _EdgeBase(BaseModel):
    id: str = Field(min_length=1)
    source: str = Field(min_length=1)
    target: str = Field(min_length=1)
    config: EdgeConfig = Field(default_factory=EdgeConfig)


class HandoffEdge(_EdgeBase):
    type: Literal["handoff"] = "handoff"


class LoopEdge(_EdgeBase):
    type: Literal["loop"] = "loop"


class ParallelEdge(_EdgeBase):
    """A handoff whose sibling targets run at the same time. A node that several parallel edges lead into starts
    only after all of them have finished (the normal rule: it waits until every incoming edge is resolved)."""

    type: Literal["parallel"] = "parallel"


Edge = Annotated[HandoffEdge | LoopEdge | ParallelEdge, Field(discriminator="type")]


# --------------------------------------------------------------------------- graph


class GraphBody(BaseModel):
    """What a client sends. id and version are assigned by the server."""

    name: str = Field(min_length=1, max_length=200)
    nodes: list[Node] = Field(default_factory=list)
    edges: list[Edge] = Field(default_factory=list)
    # The judging rubric kept with the graph. None = a save that does not know about it: the previous one is kept.
    rubric: list[Criterion] | None = None


class GraphRecord(GraphBody):
    """A stored, immutable graph version."""

    id: str
    version: int
    created_at: datetime


class GraphSummary(BaseModel):
    id: str
    name: str
    version: int
    updated_at: datetime
    archived: bool = False


class ArchiveRequest(BaseModel):
    archived: bool


# --------------------------------------------------------------------------- API helper models


class Issue(BaseModel):
    """One validation finding. Messages are Korean (shown to the user as-is)."""

    level: Literal["error", "warning"]
    node_id: str | None = None
    edge_id: str | None = None
    message: str


class OllamaModels(BaseModel):
    available: bool
    models: list[str] = Field(default_factory=list)
    error: str | None = None


class PromotionPreset(BaseModel):
    available: bool
    metric: str | None = None
    min_delta: float | None = None
    fp_metric: str | None = None
    fp_slack: float | None = None
    big_gain: float | None = None
    big_fp_slack: float | None = None
    source: str | None = None
    error: str | None = None


class TemplateInfo(BaseModel):
    id: str  # file stem, e.g. "coding-team"
    name: str
    node_count: int
    edge_count: int
    graph: GraphBody
    category: str = ""  # start screen tab: training | study | research | writing | work | dev ("" = the blank canvas)
    project_missing: bool = False  # a template of one of the user's own projects, whose folder is not on this PC
