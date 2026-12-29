from agentloom.experiments.analysis import apply_sample_floor, headline
from agentloom.experiments.models import ExperimentResult, MetricResult, PairedOut


def _result(level: str, verdict: str) -> ExperimentResult:
    stats = PairedOut(n=3, mean_diff=3.3, ci_low=1.3, ci_high=5.3, verdict=verdict, sample_level=level)
    return ExperimentResult(metrics=[MetricResult(key="score", label="점수", stats=stats)])


def test_below_the_floor_the_sentence_only_gives_a_direction():
    assert headline(_result("too_small", "different"), "B") == "B: 점수 +3.3 ± 2.0, 방향만 참고"
    assert headline(_result("too_small", "no_difference"), "B").endswith("방향만 참고")
    assert headline(_result("weak", "different"), "B").endswith("차이 있음")
    assert "판정 불가" in headline(_result("too_small", "insufficient"), "B")


def test_a_sentence_stored_before_is_rewritten_when_read():
    result = _result("too_small", "different")
    result.headline = "B: 점수 +3.3 ± 2.0, 차이 있음"
    apply_sample_floor("ab", result, "B")
    assert result.headline == "B: 점수 +3.3 ± 2.0, 방향만 참고"
