"""Keeps the engine listening on Windows.

CPython's proactor loop closes the *listening* socket when a single accept fails (cpython gh-93821). A client that
gives up before it is accepted (a page reloaded while the engine is busy or starting) makes that accept fail with
WinError 64, and from then on every connection is refused although the process is alive. Such an accept is simply
tried again. The selector loop does not have the bug but cannot run subprocesses, which the CLI runners need.
"""

import asyncio
import logging
import sys

log = logging.getLogger(__name__)

# 64: "The specified network name is no longer available", the peer reset the connection.
_PEER_GONE = (64, 1236)  # 1236: ERROR_CONNECTION_ABORTED


def keep_listening() -> None:
    """Patches the proactor's accept once. Does nothing outside Windows."""
    if sys.platform != "win32":
        return
    from asyncio import windows_events

    original = windows_events.IocpProactor.accept
    if getattr(original, "keeps_listening", False):
        return

    def accept(self, listener):
        async def retry():
            while True:
                try:
                    return await original(self, listener)
                except OSError as exc:
                    if exc.winerror not in _PEER_GONE or listener.fileno() == -1:
                        raise
                    log.warning("a client left before it was accepted (WinError %s); still listening", exc.winerror)

        return asyncio.ensure_future(retry(), loop=self._loop)

    accept.keeps_listening = True
    windows_events.IocpProactor.accept = accept
