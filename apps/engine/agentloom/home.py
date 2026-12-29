"""Read-only summaries for the home screen: the round-by-round scores and the disk left for data."""

import csv
import json
import re
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any

from pydantic import BaseModel

ROUND_TAG = re.compile(r":r(\d+)$")  # "scicheck:r04", "ells-scicheck:r05"


class RoundPoint(BaseModel):
    round: int | None  # None = the base model before any training
    model: str
    f1: float
    fp_rate: float
    n: int = 0  # items the scores were measured on
    promoted: bool | None = None
    source: str  # "agentloom" | "scicheck"
    run_id: str | None = None
    gain_ok: bool | None = None
    fp_ok: bool | None = None


class HomeRounds(BaseModel):
    points: list[RoundPoint]
    project: bool  # the scicheck folder's own records are part of it


class HomePc(BaseModel):
    disk_free_gb: float


def disk_free_gb(path: Path) -> float:
    return round(shutil.disk_usage(path).free / 1024**3, 1)


def scicheck_points(root: Path) -> list[RoundPoint]:
    """The dev scores in `metrics/rounds.csv`, one per round (the latest), with the decisions `state.json` recorded.
    Both files are only read. Anything missing or unreadable leaves that part out."""
    try:
        with (root / "metrics" / "rounds.csv").open(encoding="utf-8-sig", newline="") as fh:
            rows = [r for r in csv.DictReader(fh) if r.get("split") == "dev"]
    except (OSError, ValueError, csv.Error):
        return []
    decided: dict[int, bool] = {}
    try:
        for event in json.loads((root / "state.json").read_text(encoding="utf-8")).get("history", []):
            if event.get("event") == "promote" and isinstance(event.get("promoted"), bool):
                decided[event.get("round")] = event["promoted"]  # a later decision replaces an earlier one
    except (OSError, ValueError, AttributeError):
        pass
    latest: dict[int | None, RoundPoint] = {}
    for row in rows:
        try:
            tag = ROUND_TAG.search(row["model"])
            number = int(row["round"]) if tag else None
            latest[number] = RoundPoint(
                round=number, model=row["model"], f1=float(row["f1_strict"]), fp_rate=float(row["clean_fp_rate"]),
                n=int(row["n"]), promoted=decided.get(number) if tag else None, source="scicheck",
            )
        except (KeyError, TypeError, ValueError):
            continue
    return list(latest.values())


def run_point(run_id: str, ev: dict[str, Any], promote: dict[str, Any]) -> RoundPoint | None:
    """One finished round run as a point, or None when its outputs do not say which round or how good."""
    try:
        tag = ROUND_TAG.search(str(promote["model"]))
        metrics = ev["metrics"]["model"]
        if tag is None:
            return None
        return RoundPoint(
            round=int(tag.group(1)), model=str(promote["model"]), f1=float(metrics["f1_strict"]),
            fp_rate=float(metrics["clean_fp_rate"]), n=int(ev.get("n") or metrics.get("n") or 0),
            promoted=bool(promote["promote"]), source="agentloom", run_id=run_id,
            gain_ok=promote.get("gain_ok"), fp_ok=promote.get("fp_ok"),
        )
    except (KeyError, TypeError, ValueError):
        return None


def merge_points(own: list[tuple[datetime, RoundPoint]], project: list[RoundPoint]) -> list[RoundPoint]:
    """ells's runs win over the folder's record of the same round. A rehearsal on a handful of items is not the
    same measurement, so points over less than half of the largest item count are left out."""
    most = max([p.n for p in project] + [p.n for _, p in own], default=0)
    by_round = {p.round: p for p in project if p.n * 2 >= most}
    best: dict[int | None, tuple[int, datetime]] = {}
    for started, p in own:
        if p.n * 2 < most or (p.round in best and best[p.round] >= (p.n, started)):
            continue
        best[p.round] = (p.n, started)
        by_round[p.round] = p
    return sorted(by_round.values(), key=lambda p: -1 if p.round is None else p.round)
