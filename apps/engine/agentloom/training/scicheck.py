"""The scicheck-distill evaluation, ported by reading (Phase 9).

The definitions below are copied from `orchestrator/scoring.py` and `orchestrator/stages.py` of the scicheck-distill project
(`%USERPROFILE%/scicheck-distill`, read only: nothing in that folder is imported, run or written here). A test compares
every function with the original source on the same inputs (`tests/test_scicheck.py`), so a change over there that this
port does not follow is caught.

What scicheck measures (dev set = `data/items/dev.jsonl`, frozen by SHA-256):
  per item   tp/fp/fn of "strict" (error type AND location match) and "lenient" (location only) findings;
  per set    precision, recall, f1_strict (micro-averaged over all findings), f1_lenient, clean_fp_rate (share of
             error-free paragraphs on which the model reported anything), json_valid_rate, perfect_rate,
             recall_by_type (per error type: share of planted errors found strict).
"""

from __future__ import annotations

import difflib
import hashlib
import json
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from .presets import project_root

ERROR_TYPES = ["E1", "E2", "E3", "E4", "E5", "E6", "E7"]

# The structured-output schema scicheck hands to Ollama (`format`) when it asks the student.
STUDENT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "has_error": {"type": "boolean"},
        "findings": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "type": {"type": "string", "enum": ERROR_TYPES},
                    "quote": {"type": "string"},
                    "reason": {"type": "string"},
                    "fix": {"type": "string"},
                },
                "required": ["type", "quote", "reason"],
            },
        },
    },
    "required": ["has_error", "findings"],
}

# Settings of the student calls when `config/config.yaml` cannot be read (the values it had on 2026-12-22).
DEFAULT_STUDENT = {"num_ctx": 4096, "temperature": 0.2, "max_new_tokens": 1024, "think": False, "request_timeout_sec": 420, "seed": 20261030}


# ---------------------------------------------------------------------------------------------- scoring (scoring.py)


def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKC", s or "")
    return re.sub(r"\s+", "", s).lower()


def span_match(quote: str, span: str) -> bool:
    q, g = _norm(quote), _norm(span)
    if not q or not g:
        return False
    if g in q or q in g:
        # a very short quote ("1") must not match by accident
        return min(len(q), len(g)) >= min(4, len(g))
    return difflib.SequenceMatcher(None, q, g).ratio() >= 0.6


def validate_output(out: Any) -> bool:
    if not isinstance(out, dict) or not isinstance(out.get("has_error"), bool):
        return False
    f = out.get("findings")
    if not isinstance(f, list):
        return False
    for x in f:
        if not isinstance(x, dict) or x.get("type") not in ERROR_TYPES or not isinstance(x.get("quote"), str):
            return False
    return True


def score_item(item: dict, out: Any) -> dict:
    """One item. strict = type + location match, lenient = location only (same matching order as the original)."""
    gold = item.get("errors", []) if item.get("has_error") else []
    if not validate_output(out):
        return {"item_id": item["item_id"], "valid": False, "tp_s": 0, "tp_l": 0,
                "fp_s": 0, "fp_l": 0, "fn_s": len(gold), "fn_l": len(gold),
                "clean": not gold, "clean_fp": False, "perfect": False,
                "per_type": {g["type"]: 0 for g in gold}}
    finds = out["findings"]
    used_s: set[int] = set()
    used_l: set[int] = set()
    per_type: dict[str, int] = {}
    hits_s: list[bool] = []
    hits_l: list[bool] = []
    for g in gold:
        hit_s = hit_l = False
        for fi, f in enumerate(finds):
            if span_match(f.get("quote", ""), g["span"]):
                if fi not in used_l and not hit_l:
                    used_l.add(fi)
                    hit_l = True
                if f["type"] == g["type"] and fi not in used_s and not hit_s:
                    used_s.add(fi)
                    hit_s = True
        per_type[g["type"]] = int(hit_s)
        hits_s.append(hit_s)
        hits_l.append(hit_l)
    tp_s, tp_l = sum(hits_s), sum(hits_l)
    fp_s, fp_l = len(finds) - len(used_s), len(finds) - len(used_l)
    clean = not gold
    return {
        "item_id": item["item_id"], "valid": True,
        "tp_s": tp_s, "fp_s": fp_s, "fn_s": len(gold) - tp_s,
        "tp_l": tp_l, "fp_l": fp_l, "fn_l": len(gold) - tp_l,
        "clean": clean, "clean_fp": clean and len(finds) > 0,
        "perfect": tp_s == len(gold) and fp_s == 0,
        "per_type": per_type,
    }


def _prf(tp: float, fp: float, fn: float) -> tuple[float, float, float]:
    p = tp / (tp + fp) if tp + fp else (1.0 if fn == 0 else 0.0)
    r = tp / (tp + fn) if tp + fn else 1.0
    f = 2 * p * r / (p + r) if p + r else 0.0
    return p, r, f


def aggregate(scores: list[dict]) -> dict:
    def S(k: str) -> int:
        return sum(s[k] for s in scores)

    p_s, r_s, f_s = _prf(S("tp_s"), S("fp_s"), S("fn_s"))
    _, _, f_l = _prf(S("tp_l"), S("fp_l"), S("fn_l"))
    clean = [s for s in scores if s["clean"]]
    per_type: dict[str, list[int]] = {}
    for s in scores:
        for t, h in s["per_type"].items():
            per_type.setdefault(t, []).append(h)
    return {
        "n": len(scores),
        "precision": round(p_s, 4), "recall": round(r_s, 4),
        "f1_strict": round(f_s, 4), "f1_lenient": round(f_l, 4),
        "clean_fp_rate": round(sum(s["clean_fp"] for s in clean) / len(clean), 4) if clean else 0.0,
        "json_valid_rate": round(sum(s["valid"] for s in scores) / len(scores), 4) if scores else 0.0,
        "perfect_rate": round(sum(s["perfect"] for s in scores) / len(scores), 4) if scores else 0.0,
        "recall_by_type": {t: round(sum(v) / len(v), 4) for t, v in sorted(per_type.items())},
    }


def parse_student_output(raw: str) -> Any:
    """The student's reply as scicheck reads it (`Student.check`): the whole text must be one JSON value, else None."""
    try:
        return json.loads(raw)
    except Exception:
        return None


# ---------------------------------------------------------------------------------------------- promotion (stages.py)

PROMOTE_TOLERANCE = 1e-9  # the original's float slack


def promotion(cand: dict, best: dict, *, metric: str = "f1_strict", min_delta: float = 0.01, fp_metric: str = "clean_fp_rate",
              fp_slack: float = 0.05, big_gain: float | None = None, big_fp_slack: float | None = None) -> dict:
    """`Stages.promote` of scicheck: the candidate replaces the best model when `metric` rose by `min_delta` or more AND the
    false-alarm rate did not rise by more than `fp_slack`. With `big_gain` set, a rise of that size relaxes the false-alarm
    allowance to `big_fp_slack` (scicheck has done so since 2026-11-21: 0.10 and 0.15). Returns the decision and the numbers."""
    gain = cand[metric] - best[metric]
    fp_delta = cand[fp_metric] - best[fp_metric]
    slack = fp_slack
    relaxed = False
    if big_gain is not None and big_fp_slack is not None and gain >= big_gain:
        slack = max(fp_slack, big_fp_slack)  # a big gain relaxes the false-alarm limit
        relaxed = slack != fp_slack
    gain_ok = gain >= min_delta - PROMOTE_TOLERANCE
    fp_ok = cand[fp_metric] <= best[fp_metric] + slack + PROMOTE_TOLERANCE
    return {"promote": bool(gain_ok and fp_ok), "gain": round(gain, 4), "fp_delta": round(fp_delta, 4), "gain_ok": gain_ok, "fp_ok": fp_ok,
            "fp_slack_used": slack, "relaxed": relaxed}


# the names of the keys of `rounds:` in scicheck's config that make up its promotion rule (`Stages.promote`)
_RULE_KEYS = {"metric": "promote_metric", "min_delta": "promote_min_delta", "fp_slack": "promote_fp_slack",
              "big_gain": "promote_big_gain", "big_fp_slack": "promote_fp_slack_big"}


def promotion_rule(root: Path | None = None) -> dict[str, Any]:
    """scicheck's current promotion rule, read from `rounds:` of config/config.yaml. There is no fallback value here: a
    rule that cannot be read is an error. The false-alarm metric is not a setting: `Stages.promote` uses clean_fp_rate."""
    root = root or project_root()
    f = root / "config" / "config.yaml"
    try:
        text = f.read_text(encoding="utf-8")
    except OSError as exc:
        raise SciCheckError(f"scicheck 설정을 읽을 수 없어 승격 규칙을 알 수 없습니다: {f}") from exc
    block = re.search(r"^rounds:[^\n]*\n((?:[ \t]+[^\n]*\n|[ \t]*\n|#[^\n]*\n)+)", text + "\n", re.M)
    out: dict[str, Any] = {"fp_metric": "clean_fp_rate", "source": str(f)}
    missing = []
    for name, key in _RULE_KEYS.items():
        m = re.search(rf"^[ \t]+{key}:[ \t]*([^\s#]+)", block.group(1) if block else "", re.M)
        if not m:
            missing.append(key)
            continue
        try:
            out[name] = m.group(1) if name == "metric" else float(m.group(1))
        except ValueError:
            missing.append(key)
    required = [k for k in ("promote_metric", "promote_min_delta", "promote_fp_slack") if k in missing]
    if required:
        raise SciCheckError(f"scicheck 설정의 rounds 에 {', '.join(required)} 값이 없습니다: {f}")
    # `promote_big_gain` / `..._big` came later (2026-11-21); a config without them has no relaxation
    if "big_gain" not in out or "big_fp_slack" not in out:
        out["big_gain"] = out["big_fp_slack"] = None
    return out


# ---------------------------------------------------------------------------------------------- paired bootstrap


def _sums(scores: list[dict]) -> np.ndarray:
    """One row per item: tp_s, fp_s, fn_s, clean, clean_fp (what f1_strict and clean_fp_rate are made of)."""
    return np.array([[s["tp_s"], s["fp_s"], s["fn_s"], int(s["clean"]), int(s["clean_fp"])] for s in scores], dtype=float)


def _metrics_from(rows: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """f1_strict and clean_fp_rate for each bootstrap sample (rows: [B, n, 5])."""
    tp, fp, fn, clean, cfp = (rows[..., i].sum(axis=-1) for i in range(5))
    with np.errstate(divide="ignore", invalid="ignore"):
        p = np.where(tp + fp > 0, tp / (tp + fp), np.where(fn == 0, 1.0, 0.0))
        r = np.where(tp + fn > 0, tp / (tp + fn), 1.0)
        f = np.where(p + r > 0, 2 * p * r / (p + r), 0.0)
        fpr = np.where(clean > 0, cfp / clean, 0.0)
    return f, fpr


def paired_bootstrap(base: list[dict], new: list[dict], *, seed: int = 0, n_boot: int = 10_000, level: float = 0.95) -> dict:
    """The same resampled items go to both models (paired), the metric of each is recomputed and differenced.
    Gives the interval of the f1_strict and clean_fp_rate difference (new - base)."""
    n = len(base)
    if n == 0 or n != len(new):
        return {}
    a, b = _sums(base), _sums(new)
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, n, size=(n_boot, n))
    fa, ra = _metrics_from(a[idx])
    fb, rb = _metrics_from(b[idx])
    lo, hi = (1 - level) / 2 * 100, (1 + level) / 2 * 100
    d_f, d_r = fb - fa, rb - ra
    return {
        "f1_strict": [float(np.percentile(d_f, lo)), float(np.percentile(d_f, hi))],
        "clean_fp_rate": [float(np.percentile(d_r, lo)), float(np.percentile(d_r, hi))],
        "n_boot": n_boot,
    }


# ---------------------------------------------------------------------------------------------- the dev set


@dataclass
class DevSet:
    items: list[dict]
    system: str
    settings: dict[str, Any]
    info: dict[str, Any]


class SciCheckError(Exception):
    pass


def _read_jsonl(path: Path) -> list[dict]:
    out = []
    with path.open(encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                out.append(json.loads(line))
    return out


def student_settings(root: Path) -> dict[str, Any]:
    """`student:` block of config/config.yaml (num_ctx, temperature, think, max_new_tokens, request_timeout_sec) and
    `project.seed`, read with a few regular expressions (no YAML library: the file is read, never executed)."""
    out = dict(DEFAULT_STUDENT)
    f = root / "config" / "config.yaml"
    try:
        text = f.read_text(encoding="utf-8")
    except OSError:
        return out
    m = re.search(r"^\s+seed:\s*(\d+)", text, re.M)
    if m:
        out["seed"] = int(m.group(1))
    block = re.search(r"^student:\s*\n((?:[ \t]+.*\n|\n)+)", text, re.M)
    if block:
        for key in ("num_ctx", "max_new_tokens", "request_timeout_sec"):
            m = re.search(rf"^\s+{key}:\s*(\d+)", block.group(1), re.M)
            if m:
                out[key] = int(m.group(1))
        m = re.search(r"^\s+temperature:\s*([0-9.]+)", block.group(1), re.M)
        if m:
            out["temperature"] = float(m.group(1))
        m = re.search(r"^\s+think:\s*(true|false)", block.group(1), re.M)
        if m:
            out["think"] = m.group(1) == "true"
    return out


def load_dev(root: Path | None = None, limit: int | None = None) -> DevSet:
    """The frozen dev split, read only. Refuses when it is not the frozen one:
      - every item's paper (`doc_id`) must be a dev paper of `data/splits.json` (never a train or test paper);
      - the file's SHA-256 must be the one scicheck froze in `state.json` (`evalset_sha256.dev`)."""
    root = root or project_root()
    dev_file = root / "data" / "items" / "dev.jsonl"
    splits_file = root / "data" / "splits.json"
    if not dev_file.is_file() or not splits_file.is_file():
        raise SciCheckError(f"scicheck 평가 세트를 찾을 수 없습니다: {dev_file} / {splits_file}")
    splits = json.loads(splits_file.read_text(encoding="utf-8"))
    dev_docs, other = set(splits.get("dev", [])), set(splits.get("train", [])) | set(splits.get("test", []))
    items = _read_jsonl(dev_file)
    stray = sorted({i["doc_id"] for i in items if i.get("doc_id") not in dev_docs})
    if stray:
        leaked = [d for d in stray if d in other]
        raise SciCheckError(f"dev.jsonl 에 splits.json 의 dev 가 아닌 논문이 있습니다 ({len(stray)}개{', train/test 와 겹침 ' + str(len(leaked)) + '개' if leaked else ''}): {stray[:3]}")
    sha = hashlib.sha256(dev_file.read_bytes()).hexdigest()
    frozen = None
    try:
        frozen = (json.loads((root / "state.json").read_text(encoding="utf-8")).get("evalset_sha256") or {}).get("dev")
    except (OSError, ValueError):
        pass
    note = ""
    if frozen and frozen != sha:
        raise SciCheckError("dev.jsonl 이 scicheck 가 동결한 파일(state.json 의 evalset_sha256)과 다릅니다. 평가 세트는 바뀌면 안 됩니다.")
    if not frozen:
        note = "state.json 의 동결 SHA 를 읽지 못해 파일이 동결본인지 확인하지 못했습니다."
    system = (root / "prompts" / "student_system.md").read_text(encoding="utf-8").strip()
    total = len(items)
    if limit:
        items = items[:limit]
    info = {"file": str(dev_file), "sha256": sha, "frozen_sha256": frozen, "items_total": total, "items_used": len(items),
            "dev_papers": len(dev_docs), "clean_items": sum(1 for i in items if not i.get("has_error")), "note": note}
    return DevSet(items, system, student_settings(root), info)
