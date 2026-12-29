"""Where a run waits for a person: the executor parks on `wait`, the API answers with `answer`."""

import asyncio

from .models import PendingHuman


class HumanGate:
    """At most one open question per run (the executor is sequential)."""

    def __init__(self) -> None:
        self._open: dict[str, tuple[PendingHuman, asyncio.Future[tuple[str, str]]]] = {}

    async def wait(self, run_id: str, pending: PendingHuman) -> tuple[str, str]:
        """Blocks until someone answers; returns (decision, note)."""
        fut: asyncio.Future[tuple[str, str]] = asyncio.get_running_loop().create_future()
        self._open[run_id] = (pending, fut)
        try:
            return await fut
        finally:
            self._open.pop(run_id, None)

    def pending(self, run_id: str) -> PendingHuman | None:
        entry = self._open.get(run_id)
        return entry[0] if entry else None

    def answer(self, run_id: str, node_id: str, decision: str, note: str) -> bool:
        entry = self._open.get(run_id)
        if entry is None or entry[0].node_id != node_id or entry[1].done():
            return False
        entry[1].set_result((decision, note))
        return True
