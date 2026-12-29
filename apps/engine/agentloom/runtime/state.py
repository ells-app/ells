"""What a run needs to continue after a stop: ids, counters and references only (docs/ARCHITECTURE.md section 3).

Output bodies stay where they already are (the `node_runs` rows and their files); `results` maps a node to the
row that holds its latest output. The same structure is built from the recorded rows to start a branch.
"""

import json
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

STATE_VERSION = 1


@dataclass
class ExecState:
    done: set[str] = field(default_factory=set)
    skipped: set[str] = field(default_factory=set)
    executions: dict[str, int] = field(default_factory=dict)  # node -> passes finished (next iteration number)
    loop_counts: dict[str, int] = field(default_factory=dict)  # loop edge -> times it sent execution back
    edge_active: dict[str, bool] = field(default_factory=dict)
    results: dict[str, int] = field(default_factory=dict)  # node -> node_runs.id of its latest completed run
    # Dataset runs: the item this state belongs to, and how every item so far ended (item index -> status).
    item_index: int = 0
    items: dict[int, str] = field(default_factory=dict)

    def to_dict(self, *, run_id: str, graph_version: int, pending: list[str],
                reason: str, node_id: str | None) -> dict[str, Any]:
        return {
            "version": STATE_VERSION,
            "run_id": run_id,
            "graph_version": graph_version,
            "item_index": self.item_index,
            "saved_at": datetime.now(timezone.utc).isoformat(),
            "reason": reason,
            "last_node": node_id,
            "done": sorted(self.done),
            "skipped": sorted(self.skipped),
            "pending": pending,
            "executions": self.executions,
            "loop_counts": self.loop_counts,
            "edge_active": self.edge_active,
            "results": self.results,
            "items": {str(k): v for k, v in sorted(self.items.items())},
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ExecState":
        if data.get("version") != STATE_VERSION:
            raise ValueError(f"저장된 상태의 형식 버전 {data.get('version')}은 읽을 수 없습니다.")
        return cls(
            done=set(data["done"]),
            skipped=set(data["skipped"]),
            executions={k: int(v) for k, v in data["executions"].items()},
            loop_counts={k: int(v) for k, v in data["loop_counts"].items()},
            edge_active={k: bool(v) for k, v in data["edge_active"].items()},
            results={k: int(v) for k, v in data["results"].items()},
            item_index=int(data.get("item_index", 0)),
            items={int(k): str(v) for k, v in data.get("items", {}).items()},  # absent in files written before Phase 4
        )


def write_state(path: Path, payload: dict[str, Any]) -> None:
    """Writes through a temp file so a crash mid-write never leaves a half state.json."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True), encoding="utf-8")
    for attempt in range(10):
        try:
            tmp.replace(path)
            return
        except PermissionError:  # Windows: a virus scanner or indexer may hold the old file open for a moment
            if attempt == 9:
                raise
            time.sleep(0.05 * (attempt + 1))


def read_state(path: Path) -> ExecState | None:
    """None when there is no usable file (the run then starts over from the beginning)."""
    try:
        return ExecState.from_dict(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError, KeyError):
        return None
