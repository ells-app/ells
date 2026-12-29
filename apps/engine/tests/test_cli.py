"""Headless runs share the web path's executor and storage."""

import asyncio
import json
import sqlite3

import pytest
from conftest import edge, graph, session

from agentloom.cli import EXIT_FAILED, EXIT_OK, EXIT_PAUSED, EXIT_USAGE, main, run_file
from agentloom.runtime.models import RunConfig


def write(tmp_path, body: dict):
    p = tmp_path / "g.ells.json"
    p.write_text(json.dumps(body), encoding="utf-8")
    return p


def test_cli_runs_a_graph_file_and_stores_the_run(tmp_path, capsys):
    data = tmp_path / "data"
    body = graph([session("a", params={"mock_responses": ["alpha"]}), session("b")], [edge("e1", "a", "b")])
    code = main(["run", str(write(tmp_path, body)), "--data-dir", str(data), "--item-limit", "1"])
    out = capsys.readouterr().out
    assert code == EXIT_OK
    assert "상태: completed" in out and "호출 2회" in out and "alpha" in out
    con = sqlite3.connect(data / "agentloom.db")
    rows = con.execute("select node_id, status, rendered_prompt from node_runs order by id").fetchall()
    con.close()
    assert [(r[0], r[1]) for r in rows] == [("a", "completed"), ("b", "completed")]


@pytest.mark.parametrize("quiet", [False, True])
def test_cli_says_what_to_do_when_a_run_waits_for_a_person(tmp_path, capsys, quiet):
    """A run started here cannot be answered from the web page, so the line names two things that do work."""
    body = graph([session("a"), {"id": "h", "type": "human", "label": "h", "config": {}}], [edge("e", "a", "h")])
    path = write(tmp_path, body)

    async def until_it_waits() -> str:
        task = asyncio.create_task(run_file(path, RunConfig(), tmp_path / "data", quiet=quiet))
        out = ""
        for _ in range(500):
            out += capsys.readouterr().out
            if "--auto-approve" in out:
                break
            await asyncio.sleep(0.02)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        return out

    out = asyncio.run(until_it_waits())
    assert "명령줄로 시작한 실행은 웹에서 승인할 수 없습니다" in out
    assert "--auto-approve로 다시 실행하거나, 앱에서 실행하세요" in out


def test_cli_exit_codes_for_failure_pause_and_bad_input(tmp_path, capsys):
    data = str(tmp_path / "data")
    failing = graph([session("a", params={"mock_error": "other"})], [])
    assert main(["run", str(write(tmp_path, failing)), "--data-dir", data]) == EXIT_FAILED
    chain = graph([session("a"), session("b"), session("c")], [edge("e1", "a", "b"), edge("e2", "b", "c")])
    assert main(["run", str(write(tmp_path, chain)), "--data-dir", data, "--max-calls", "1"]) == EXIT_PAUSED
    cyc = graph([session("a"), session("b")], [edge("e1", "a", "b"), edge("e2", "b", "a")])
    assert main(["run", str(write(tmp_path, cyc)), "--data-dir", data]) == EXIT_USAGE
    assert main(["run", str(tmp_path / "missing.json"), "--data-dir", data]) == EXIT_USAGE
    capsys.readouterr()
