"""Reads "when can I call again" out of a usage-limit error message (best effort: the wording is not a contract)."""

import re
from datetime import datetime, timedelta, timezone

_EPOCH = re.compile(r"(?:\||resets?(?: at)?|until|retry[- ]after:?)\s*(\d{10})(?!\d)", re.I)
_ISO = re.compile(r"\b(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\b")
_SPAN = re.compile(r"(?:reset|try again|retry)\w*\s+(?:in|after)\s+(?=\d)(?:(\d+)h)?\s*(?:(\d+)m(?!s))?\s*(?:(\d+(?:\.\d+)?)s)?(?![a-z])", re.I)
_CLOCK = re.compile(r"(?:resets?(?: at)?|try again at)\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?!\d)", re.I)
_REL = re.compile(r"(?:in|after|retry[- ]after:?)\s*(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\b", re.I)
_RETRY_AFTER_PLAIN = re.compile(r"retry[- ]after:?\s*(\d+)\s*$", re.I)

BUFFER_S = 30  # a little after the stated time: the limit may lift a moment later than the message says


def parse_reset_time(text: str, now: datetime) -> datetime | None:
    """The moment the limit lifts, or None when the message does not say. `now` is timezone-aware (UTC).

    A bare clock time ("resets 9:40pm") is the user's local time and means its next occurrence.
    """
    if not text:
        return None
    m = _EPOCH.search(text)
    if m:
        t = datetime.fromtimestamp(int(m.group(1)), tz=timezone.utc)
        if t > now:
            return t + timedelta(seconds=BUFFER_S)
    m = _ISO.search(text)
    if m:
        try:
            t = datetime.fromisoformat(m.group(1).replace("Z", "+00:00"))
            if t.tzinfo is None:
                t = t.astimezone()  # naive = local time
            t = t.astimezone(timezone.utc)
            if t > now:
                return t + timedelta(seconds=BUFFER_S)
        except ValueError:
            pass
    m = _SPAN.search(text)
    if m and any(m.groups()):
        hours, minutes, secs = (float(g or 0) for g in m.groups())
        return now + timedelta(seconds=hours * 3600 + minutes * 60 + secs + BUFFER_S)
    m = _REL.search(text) or _RETRY_AFTER_PLAIN.search(text)
    if m:
        if m.re is _REL:
            n, unit = float(m.group(1)), m.group(2).lower()
            seconds = n * (3600 if unit.startswith("h") else 60 if unit.startswith("m") else 1)
        else:
            seconds = float(m.group(1))
        return now + timedelta(seconds=seconds + BUFFER_S)
    m = _CLOCK.search(text)
    if m:
        hour, minute, ampm = int(m.group(1)), int(m.group(2) or 0), (m.group(3) or "").lower()
        if ampm == "pm" and hour < 12:
            hour += 12
        elif ampm == "am" and hour == 12:
            hour = 0
        if hour > 23 or minute > 59:
            return None
        local_now = now.astimezone()
        target = local_now.replace(hour=hour, minute=minute, second=0, microsecond=0)
        if target <= local_now:
            target += timedelta(days=1)
        return target.astimezone(timezone.utc) + timedelta(seconds=BUFFER_S)
    return None
