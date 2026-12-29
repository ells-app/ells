"""Korean particles after a name in messages the screen shows. Mirrors web `lib/josa.ts` for Korean, English and digits."""

import re

_DIGITS = (2, 1, 0, 2, 0, 0, 2, 1, 1, 0)  # 0 open, 1 ㄹ, 2 another consonant: 영 일 이 삼 사 오 육 칠 팔 구


def _ending(word: str) -> int:
    text = re.sub(r"[\W_]+$", "", re.sub(r"\([^)]*\)\s*$", "", word))
    last = text[-1:]
    if "가" <= last <= "힣":
        final = (ord(last) - 0xAC00) % 28
        return 0 if final == 0 else 1 if final == 8 else 2
    if last.isdigit():
        return _DIGITS[int(last)]
    english = re.search(r"[A-Za-z]+$", text)
    if not english:
        return 0
    w = english.group()
    if w.isupper():
        return 1 if w[-1] in "LR" else 2 if w[-1] in "MN" else 0
    if w.lower().endswith("l"):
        return 1
    return 2 if re.search(r"(m|n|ng)$", w, re.I) else 0


def josa(word: str, pair: str) -> str:
    """`pair` is one of "이/가", "은/는", "을/를", "와/과", "로/으로"."""
    end, (a, b) = _ending(word), pair.split("/")
    if pair == "로/으로":
        particle = b if end == 2 else a
    elif pair == "와/과":
        particle = a if end == 0 else b
    else:
        particle = b if end == 0 else a
    return f"{word}{particle}"
