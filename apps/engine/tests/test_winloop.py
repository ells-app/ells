"""The engine keeps listening after a client gives up before being accepted (Windows, WinError 64)."""

import asyncio
import socket
import struct
import sys
import time

import pytest

from agentloom.winloop import keep_listening


def _abort(port: int) -> None:
    try:
        client = socket.create_connection(("127.0.0.1", port), timeout=1)
    except OSError:
        return
    client.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("HH", 1, 0))  # close with a reset
    client.close()


@pytest.mark.skipif(sys.platform != "win32", reason="proactor loop is Windows only")
def test_aborted_connections_do_not_stop_the_listener():
    keep_listening()

    async def handle(_reader, writer):
        writer.write(b"ok")
        writer.close()

    async def main() -> bytes:
        asyncio.get_running_loop().set_exception_handler(lambda *_: None)  # reset clients are noisy
        server = await asyncio.start_server(handle, "127.0.0.1", 0)
        port = server.sockets[0].getsockname()[1]
        await asyncio.sleep(0.05)
        for _ in range(3):
            for _ in range(20):
                _abort(port)
            time.sleep(0.1)  # the loop is busy while the resets arrive
            await asyncio.sleep(0.2)
        reader, writer = await asyncio.wait_for(asyncio.open_connection("127.0.0.1", port), 3)
        answer = await asyncio.wait_for(reader.read(), 3)
        writer.close()
        server.close()
        return answer

    with asyncio.Runner(loop_factory=asyncio.ProactorEventLoop) as runner:
        assert runner.run(main()) == b"ok"
