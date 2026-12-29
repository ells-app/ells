import pytest

from agentloom.graph.condition import (
    BoolOp,
    Comparison,
    ConditionSyntaxError,
    condition_fields,
    parse_condition,
)


def test_simple_comparisons():
    assert parse_condition("score < 85") == Comparison("score", "<", 85.0)
    assert parse_condition("score >= 85.5") == Comparison("score", ">=", 85.5)
    assert parse_condition("delta > -3") == Comparison("delta", ">", -3.0)
    assert parse_condition("verdict == 'pass'") == Comparison("verdict", "==", "pass")
    assert parse_condition('verdict != "fail"') == Comparison("verdict", "!=", "fail")
    assert parse_condition("approved == false") == Comparison("approved", "==", False)
    assert parse_condition("approved == true") == Comparison("approved", "==", True)


def test_and_binds_tighter_than_or():
    expr = parse_condition("a < 1 or b < 2 and c < 3")
    assert isinstance(expr, BoolOp) and expr.op == "or"
    assert expr.operands[0] == Comparison("a", "<", 1.0)
    inner = expr.operands[1]
    assert isinstance(inner, BoolOp) and inner.op == "and"
    assert [c.field for c in inner.operands] == ["b", "c"]


def test_dotted_and_unicode_field_names_and_dedup():
    assert parse_condition("result.score < 3") == Comparison("result.score", "<", 3.0)
    assert parse_condition("점수 >= 80") == Comparison("점수", ">=", 80.0)
    assert condition_fields(parse_condition("a < 1 and b < 2 or a > 5")) == ["a", "b"]


@pytest.mark.parametrize(
    "text, needle",
    [
        ("", "비어"),
        ("   ", "비어"),
        ("score", "비교 연산자"),
        ("score <", "비교할 값"),
        ("< 85", "필드 이름"),
        ("score = 85", "=="),
        ("score < 85 90", "and"),
        ("score < 85 and", "필드 이름"),
        ("score < 85 &&  x < 1", "해석할 수 없는"),
        ("(score < 85)", "괄호"),
        ("name == 'abc", "따옴표"),
        ("score < 'high'", "숫자끼리"),
        ("approved > true", "숫자끼리"),
        ("and < 3", "필드 이름"),
        ("score < abc", "비교할 값"),
    ],
)
def test_syntax_errors_are_reported_in_korean(text, needle):
    with pytest.raises(ConditionSyntaxError) as info:
        parse_condition(text)
    assert needle in str(info.value)
    assert info.value.pos >= 1
