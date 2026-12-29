"""Edge condition parser. No eval(): a tiny tokenizer + recursive descent parser.

Grammar (docs/ARCHITECTURE.md section 2, plus boolean literals):

    expr    := and_expr ("or" and_expr)*
    and_expr:= compare ("and" compare)*
    compare := FIELD OP LITERAL          OP: < <= > >= == !=
    LITERAL := number | 'string' | "string" | true | false

`FIELD` is a field of the source node's JSON output; dotted paths (a.b) are allowed.
Evaluation belongs to the executor (Phase 2); this module only parses and checks syntax.
"""

import re
from dataclasses import dataclass

KEYWORDS = {"and", "or", "true", "false"}
ORDERING_OPS = {"<", "<=", ">", ">="}

_TOKEN_RE = re.compile(
    r"""
    (?P<ws>\s+)
  | (?P<number>-?\d+(?:\.\d+)?)
  | (?P<string>'[^']*'|"[^"]*")
  | (?P<op><=|>=|==|!=|<|>)
  | (?P<ident>[^\W\d]\w*(?:\.[^\W\d]\w*)*)
    """,
    re.VERBOSE,
)


class ConditionSyntaxError(ValueError):
    """`pos` is a 1-based column in the original text."""

    def __init__(self, message: str, pos: int):
        super().__init__(message)
        self.message = message
        self.pos = pos

    def __str__(self) -> str:
        return f"{self.pos}번째 글자 근처: {self.message}"


@dataclass(frozen=True)
class Comparison:
    field: str
    op: str
    value: float | str | bool


@dataclass(frozen=True)
class BoolOp:
    op: str  # "and" | "or"
    operands: tuple["Expr", ...]


Expr = Comparison | BoolOp


@dataclass(frozen=True)
class _Token:
    kind: str  # number | string | op | ident | end
    text: str
    pos: int  # 1-based


def _tokenize(text: str) -> list[_Token]:
    tokens: list[_Token] = []
    i = 0
    while i < len(text):
        m = _TOKEN_RE.match(text, i)
        if m is None:
            ch = text[i]
            if ch in "'\"":
                raise ConditionSyntaxError("문자열의 닫는 따옴표가 없습니다.", i + 1)
            if ch in "()":
                raise ConditionSyntaxError("괄호는 지원하지 않습니다. 'and'/'or'로만 연결하세요.", i + 1)
            if ch == "=":
                raise ConditionSyntaxError("'=' 대신 '==' 를 쓰세요.", i + 1)
            if ch == "!":
                raise ConditionSyntaxError("'!' 대신 '!=' 를 쓰세요.", i + 1)
            raise ConditionSyntaxError(f"해석할 수 없는 글자 '{ch}' 입니다.", i + 1)
        kind = m.lastgroup or ""
        if kind != "ws":
            tokens.append(_Token(kind, m.group(), i + 1))
        i = m.end()
    tokens.append(_Token("end", "", len(text) + 1))
    return tokens


class _Parser:
    def __init__(self, tokens: list[_Token]):
        self.tokens = tokens
        self.i = 0

    @property
    def cur(self) -> _Token:
        return self.tokens[self.i]

    def advance(self) -> _Token:
        tok = self.cur
        self.i += 1
        return tok

    def is_kw(self, word: str) -> bool:
        return self.cur.kind == "ident" and self.cur.text == word

    def parse(self) -> Expr:
        expr = self._or()
        if self.cur.kind != "end":
            raise ConditionSyntaxError(
                f"'{self.cur.text}' 앞에 'and' 또는 'or'가 필요합니다.", self.cur.pos
            )
        return expr

    def _or(self) -> Expr:
        parts = [self._and()]
        while self.is_kw("or"):
            self.advance()
            parts.append(self._and())
        return parts[0] if len(parts) == 1 else BoolOp("or", tuple(parts))

    def _and(self) -> Expr:
        parts = [self._compare()]
        while self.is_kw("and"):
            self.advance()
            parts.append(self._compare())
        return parts[0] if len(parts) == 1 else BoolOp("and", tuple(parts))

    def _compare(self) -> Expr:
        tok = self.cur
        if tok.kind == "end":
            raise ConditionSyntaxError("필드 이름이 필요합니다. 예: score < 85", tok.pos)
        if tok.kind != "ident" or tok.text in KEYWORDS:
            raise ConditionSyntaxError(f"필드 이름이 와야 할 자리에 '{tok.text}' 가 있습니다.", tok.pos)
        field = self.advance().text

        op_tok = self.cur
        if op_tok.kind != "op":
            found = "조건식이 끝났습니다." if op_tok.kind == "end" else f"여기에는 '{op_tok.text}' 가 있습니다."
            raise ConditionSyntaxError(f"'{field}' 뒤에 비교 연산자(< <= > >= == !=)가 필요합니다. {found}", op_tok.pos)
        self.advance()

        val_tok = self.cur
        value: float | str | bool
        if val_tok.kind == "number":
            value = float(val_tok.text)
        elif val_tok.kind == "string":
            value = val_tok.text[1:-1]
        elif val_tok.kind == "ident" and val_tok.text in ("true", "false"):
            value = val_tok.text == "true"
        else:
            found = "조건식이 끝났습니다." if val_tok.kind == "end" else f"여기에는 '{val_tok.text}' 가 있습니다."
            raise ConditionSyntaxError(
                f"'{op_tok.text}' 뒤에 비교할 값(숫자, '문자열', true/false)이 필요합니다. {found}", val_tok.pos
            )
        self.advance()

        if op_tok.text in ORDERING_OPS and not (isinstance(value, float)):
            raise ConditionSyntaxError(
                f"'{op_tok.text}' 는 숫자끼리만 비교할 수 있습니다. 문자열·true/false 에는 == 또는 != 를 쓰세요.",
                val_tok.pos,
            )
        return Comparison(field, op_tok.text, value)


def parse_condition(text: str) -> Expr:
    """Parse a condition or raise `ConditionSyntaxError` (Korean message)."""
    if not text.strip():
        raise ConditionSyntaxError("조건식이 비어 있습니다. 예: score < 85", 1)
    return _Parser(_tokenize(text)).parse()


_MISSING = object()


def _lookup(data: dict, path: str):
    cur = data
    for part in path.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return _MISSING
        cur = cur[part]
    return cur


def _compare(left, op: str, right) -> bool:
    # bool is a subclass of int in Python: keep true/false and numbers apart (true != 1)
    if isinstance(left, bool) != isinstance(right, bool):
        return False
    numeric = isinstance(left, (int, float)) and not isinstance(left, bool) and isinstance(right, float | int)
    if op in ORDERING_OPS and not numeric:
        return False
    if op == "==" or op == "!=":
        if not numeric and type(left) is not type(right):
            return False  # comparing across types never matches (and `!=` does not claim a mismatch either)
        return (left == right) if op == "==" else (left != right)
    return {"<": left < right, "<=": left <= right, ">": left > right, ">=": left >= right}[op]


def evaluate(expr: Expr, data: dict) -> bool:
    """Evaluates a parsed condition against a node's JSON output.

    A field that is missing, or has a type that cannot be compared, makes that comparison False
    (so a loop does not fire on a malformed reply instead of looping blindly).
    """
    if isinstance(expr, Comparison):
        left = _lookup(data, expr.field)
        return False if left is _MISSING else _compare(left, expr.op, expr.value)
    results = (evaluate(e, data) for e in expr.operands)
    return all(results) if expr.op == "and" else any(results)


def condition_fields(expr: Expr) -> list[str]:
    """Field names used by a parsed condition, in order of appearance, without duplicates."""
    found: list[str] = []

    def walk(e: Expr) -> None:
        if isinstance(e, Comparison):
            if e.field not in found:
                found.append(e.field)
        else:
            for sub in e.operands:
                walk(sub)

    walk(expr)
    return found
