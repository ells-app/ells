"""Paired comparison of two graph variants (RESEARCH L8, L9). numpy only.

Every number is a per-item value; the items are paired (same item through A and through B), so what is
analysed is the difference B - A per item: its mean, a bootstrap confidence interval, and a paired Cohen's d.
"""

from dataclasses import asdict, dataclass

import numpy as np

N_BOOT = 10_000
CONFIDENCE = 0.95

# Sample-size levels (RESEARCH L8): < 10 too small, < 30 weak, < 50 fair, >= 50 good.
TOO_SMALL, WEAK, FAIR = 10, 30, 50


def sample_level(n: int) -> str:
    if n < TOO_SMALL:
        return "too_small"
    if n < WEAK:
        return "weak"
    if n < FAIR:
        return "fair"
    return "good"


SAMPLE_NOTE = {
    "too_small": "표본 부족 (항목 10개 미만): 신뢰구간이 넓고 불안정합니다. 방향만 참고하세요.",
    "weak": "표본 약함 (항목 30개 미만): 작은 차이는 잡기 어렵습니다.",
    "fair": "표본 보통 (항목 30~49개): 50개 이상을 권장합니다.",
    "good": "",
}


@dataclass
class PairedResult:
    n: int
    mean_a: float | None
    mean_b: float | None
    mean_diff: float | None  # B - A
    ci_low: float | None
    ci_high: float | None
    cohens_d: float | None  # paired: mean(diff) / sd(diff)
    # no_data | insufficient (n < 2) | different | no_difference | equivalent | meaningful
    verdict: str
    sample_level: str
    sample_note: str
    rel_diff: float | None  # mean_diff / |mean_a|, None when mean_a is 0
    ci_level: float = CONFIDENCE  # 0.95, or higher when the interval was corrected for several comparisons

    def to_dict(self) -> dict:
        return asdict(self)


def bootstrap_ci(diffs: np.ndarray, *, n_boot: int = N_BOOT, seed: int = 0, confidence: float = CONFIDENCE) -> tuple[float, float]:
    """Percentile bootstrap interval of the mean of `diffs`. The same seed always gives the same interval."""
    n = len(diffs)
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, n, size=(n_boot, n))
    means = diffs[idx].mean(axis=1)
    tail = (1.0 - confidence) / 2.0
    lo, hi = np.quantile(means, [tail, 1.0 - tail])
    return float(lo), float(hi)


def paired_stats(
    a: list[float], b: list[float], *, seed: int = 0, n_boot: int = N_BOOT, min_effect: float | None = None,
    confidence: float = CONFIDENCE,
) -> PairedResult:
    """`a[i]` and `b[i]` belong to the same item. `min_effect` = smallest difference that matters (optional)."""
    if len(a) != len(b):
        raise ValueError("a and b must be paired (same length)")
    n = len(a)
    level = sample_level(n)
    note = SAMPLE_NOTE[level]
    if n == 0:
        return PairedResult(0, None, None, None, None, None, None, "no_data", "too_small", SAMPLE_NOTE["too_small"], None, confidence)
    av, bv = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
    diffs = bv - av
    mean_a, mean_b, mean_d = float(av.mean()), float(bv.mean()), float(diffs.mean())
    rel = mean_d / abs(mean_a) if mean_a != 0 else None
    if n < 2:
        return PairedResult(n, mean_a, mean_b, mean_d, None, None, None, "insufficient", level, note, rel, confidence)
    lo, hi = bootstrap_ci(diffs, n_boot=n_boot, seed=seed, confidence=confidence)
    sd = float(diffs.std(ddof=1))
    d = mean_d / sd if sd > 0 else (0.0 if mean_d == 0 else None)
    return PairedResult(n, mean_a, mean_b, mean_d, lo, hi, d, verdict_of(lo, hi, min_effect), level, note, rel, confidence)


def corrected_confidence(k: int, alpha: float = 1.0 - CONFIDENCE) -> float:
    """Bonferroni: k comparisons share the error rate alpha, each interval gets level 1 - alpha / k (RESEARCH L9)."""
    return 1.0 - alpha / max(1, k)


def split_items(indexes: list[int], holdout_ratio: float, seed: int) -> tuple[list[int], list[int], bool]:
    """(exploration, confirmation, split?) — the same indexes and seed always split the same way.

    Candidates are chosen on the exploration items, the final numbers come from the held-out confirmation items.
    With fewer than 2 items on either side there is nothing to estimate on that side: no split is made then, and
    both lists are all the items (the caller says so)."""
    n = len(indexes)
    n_confirm = round(n * holdout_ratio)
    if holdout_ratio <= 0 or n - n_confirm < 2 or n_confirm < 2:
        return list(indexes), list(indexes), False
    order = list(np.random.default_rng(seed).permutation(n))
    confirm = sorted(indexes[i] for i in order[:n_confirm])
    explore = sorted(indexes[i] for i in order[n_confirm:])
    return explore, confirm, True


def verdict_of(lo: float, hi: float, min_effect: float | None) -> str:
    """With a smallest meaningful difference: inside it entirely = equivalent, outside it entirely = meaningful.
    Otherwise (or in between) the interval alone decides: it contains 0 = no difference."""
    if min_effect is not None and min_effect > 0:
        if lo > -min_effect and hi < min_effect:
            return "equivalent"
        if lo >= min_effect or hi <= -min_effect:
            return "meaningful"
    return "no_difference" if lo <= 0.0 <= hi else "different"


def half_width(res: PairedResult) -> float | None:
    """Half the width of the interval: the "± x" shown next to a difference."""
    if res.ci_low is None or res.ci_high is None:
        return None
    return (res.ci_high - res.ci_low) / 2.0
