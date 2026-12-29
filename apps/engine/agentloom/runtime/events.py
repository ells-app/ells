"""Event bus: the executor publishes, WebSocket subscribers (and the CLI) consume.

Event types (docs/ARCHITECTURE.md section 3): run_started, node_started, node_finished, node_failed,
loop_iteration, checkpoint_saved, run_paused, run_finished, run_failed. Added in Phase 2: node_skipped (a branch
whose condition was false), loop_limit (a loop stopped at max_iterations), run_cancelled. Added in Phase 3:
run_resumed (a stopped run continues; `run_paused` carries reason "user" or "budget").
Every event carries run_id, item_index and ts.
"""

import asyncio
from datetime import datetime, timezone
from typing import Any

Event = dict[str, Any]

TERMINAL_EVENTS = {"run_finished", "run_failed", "run_paused", "run_cancelled"}


def make_event(run_id: str, type_: str, item_index: int = 0, **fields: Any) -> Event:
    return {"type": type_, "run_id": run_id, "item_index": item_index, "ts": datetime.now(timezone.utc).isoformat(), **fields}


class _Channel:
    def __init__(self) -> None:
        self.history: list[Event] = []
        self.subscribers: list[asyncio.Queue[Event | None]] = []
        self.closed = False
        self.replay_from = 0  # a resumed run replays only what happened since the resume (older parts are in the DB)


class EventBus:
    def __init__(self) -> None:
        self._channels: dict[str, _Channel] = {}

    def _channel(self, run_id: str) -> _Channel:
        return self._channels.setdefault(run_id, _Channel())

    def publish(self, event: Event) -> None:
        ch = self._channel(event["run_id"])
        ch.history.append(event)
        for q in ch.subscribers:
            q.put_nowait(event)
        if event["type"] in TERMINAL_EVENTS:
            self.close(event["run_id"])

    def close(self, run_id: str) -> None:
        ch = self._channel(run_id)
        ch.closed = True
        for q in ch.subscribers:
            q.put_nowait(None)

    def reopen(self, run_id: str) -> None:
        """A paused run that continues: accept events again. A subscriber that connects now is shown the new
        part only; replaying the old part would end with its `run_paused` and look like the run had stopped."""
        ch = self._channel(run_id)
        ch.closed = False
        ch.replay_from = len(ch.history)

    def known(self, run_id: str) -> bool:
        return run_id in self._channels

    async def subscribe(self, run_id: str):
        """Yields every event of the run from its start (history first), ends when the run is over."""
        ch = self._channel(run_id)
        q: asyncio.Queue[Event | None] = asyncio.Queue()
        for event in ch.history[ch.replay_from:]:
            q.put_nowait(event)
        if ch.closed:
            q.put_nowait(None)
        else:
            ch.subscribers.append(q)
        try:
            while True:
                event = await q.get()
                if event is None:
                    return
                yield event
        finally:
            if q in ch.subscribers:
                ch.subscribers.remove(q)
