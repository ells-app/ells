"""The items of a dataset run (docs/ARCHITECTURE.md section 3): which files / lines there are, in which order.

The list is decided once when the run starts and written to `data/runs/<run_id>/items.json` (paths and line
numbers, not contents), so a resumed run goes through exactly the same items in the same order even if the
folder changes meanwhile. The text of an item is read when its turn comes and recorded as the dataset node's output.
"""

import json
import random
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from .. import documents
from ..graph.schema import DatasetConfig, InputConfig
from ..paths import REPO_ROOT


class DatasetError(Exception):
    """The dataset cannot be read. The message is shown to the user as it is."""


@dataclass
class ItemSpec:
    index: int
    label: str = ""  # file name, or "줄 N"
    path: str | None = None  # absolute path of the file
    line: int | None = None  # JSONL: 1-based line number in the file
    text: str | None = None  # typed or pasted by the person (an input node without a file)
    document: bool = False  # `path` is a document whose words are taken out (txt, md, pdf, docx)


def resolve_path(raw: str, data_dir: Path) -> Path:
    p = Path(raw.strip())
    if not p.is_absolute():
        p = REPO_ROOT / raw.strip() if (REPO_ROOT / raw.strip()).exists() else data_dir / raw.strip()
        if not p.exists() and Path(raw.strip()).parts[:1] == ("data",):  # "data/…" where the data folder is elsewhere
            p = data_dir.joinpath(*Path(raw.strip()).parts[1:])
    return p


def plan_items(cfg: DatasetConfig, data_dir: Path, item_limit: int | None, fallback_seed: int | None) -> list[ItemSpec]:
    """Every item the dataset has, shuffled (with a seed) and cut to the smaller of `limit` and the run's item_limit."""
    raw = cfg.path.strip()
    if not raw:
        raise DatasetError("데이터셋 경로가 비어 있습니다.")
    p = resolve_path(raw, data_dir)
    if not p.exists():
        raise DatasetError(f"데이터셋 경로를 찾을 수 없습니다: {raw}")
    specs: list[ItemSpec] = []
    if cfg.source == "jsonl":
        if not p.is_file():
            raise DatasetError(f"JSONL 데이터셋은 파일이어야 합니다: {raw}")
        for n, line in enumerate(p.read_text(encoding="utf-8", errors="replace").splitlines(), start=1):
            if line.strip():
                specs.append(ItemSpec(len(specs), f"줄 {n}", str(p), n))
        if not specs:
            raise DatasetError(f"JSONL 파일이 비어 있습니다: {raw}")
    else:
        files = sorted(f for f in (p.glob(cfg.glob or "*") if p.is_dir() else [p]) if f.is_file())
        if not files:
            raise DatasetError(f"폴더에 '{cfg.glob}' 에 맞는 파일이 없습니다: {raw}")
        specs = [ItemSpec(i, f.name, str(f)) for i, f in enumerate(files)]
    if cfg.shuffle:
        seed = cfg.seed if cfg.seed is not None else (fallback_seed if fallback_seed is not None else 0)
        random.Random(seed).shuffle(specs)
        for i, s in enumerate(specs):
            s.index = i
    limits = [x for x in (cfg.limit, item_limit) if x is not None]
    return specs[: min(limits)] if limits else specs


def plan_input(cfg: InputConfig, data_dir: Path, item_limit: int | None) -> list[ItemSpec]:
    """The items of an input node: one per file, per file in the folder, or per line / CSV row."""
    if cfg.kind in ("file", "folder"):
        if cfg.kind == "file":
            files = [resolve_path(f, data_dir) for f in cfg.files]
        else:
            folder = resolve_path(cfg.folder, data_dir) if cfg.folder.strip() else None
            files = sorted(f for f in folder.iterdir() if f.is_file() and f.suffix.lower() in documents.SUFFIXES) if folder and folder.is_dir() else []
        if not files:
            raise DatasetError("넣은 파일이 없어요.")
        specs = [ItemSpec(i, f.name, str(f), document=True) for i, f in enumerate(files)]
    else:
        if cfg.kind == "text":
            texts = [cfg.text] if cfg.text.strip() else []
        elif cfg.csv:
            texts = documents.csv_rows(cfg.text)
        else:
            texts = [line.strip() for line in cfg.text.splitlines() if line.strip()]
        if not texts:
            raise DatasetError("넣은 글이 없어요.")
        # A CSV row reads "column: value": it is named by its first value, not by the column.
        named = [t.partition("\n")[0].partition(": ")[2] or t if cfg.kind == "list" and cfg.csv else t for t in texts]
        specs = [ItemSpec(i, documents.short_title(n), text=t) for i, (n, t) in enumerate(zip(named, texts))]
    return specs[:item_limit] if item_limit else specs


def read_item(spec: ItemSpec) -> tuple[str, dict[str, Any] | None]:
    """The text of an item (a JSONL line is handed over as it is) and, for a JSONL line holding an object, that object."""
    if spec.text is not None:
        return spec.text, None
    if spec.document and spec.path:
        try:
            return documents.extract_text(Path(spec.path)), None
        except documents.Unreadable as exc:
            raise DatasetError(str(exc)) from exc
    if spec.path is None:
        raise DatasetError("항목의 파일 경로가 없습니다.")
    try:
        text = Path(spec.path).read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        raise DatasetError(f"항목을 읽을 수 없습니다: {spec.path} ({exc})") from exc
    if spec.line is None:
        return text, None
    lines = text.splitlines()
    if spec.line > len(lines) or not lines[spec.line - 1].strip():
        raise DatasetError(f"{spec.path} 의 {spec.line}번째 줄이 바뀌었거나 없습니다.")
    line = lines[spec.line - 1]
    try:
        obj = json.loads(line)
    except ValueError:
        obj = None
    return line, obj if isinstance(obj, dict) else None


def items_path(run_dir: Path) -> Path:
    return run_dir / "items.json"


def save_items(run_dir: Path, specs: list[ItemSpec]) -> None:
    path = items_path(run_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps([asdict(s) for s in specs], ensure_ascii=False, indent=2), encoding="utf-8")


def load_items(run_dir: Path) -> list[ItemSpec] | None:
    try:
        return [ItemSpec(**d) for d in json.loads(items_path(run_dir).read_text(encoding="utf-8"))]
    except (OSError, ValueError, TypeError):
        return None
