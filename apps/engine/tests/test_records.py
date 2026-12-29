"""Tidying up the run history: archive, delete (with a backup) and export."""

import io
import json
from pathlib import Path
import sqlite3
import time
import zipfile
from contextlib import closing

from agentloom import export
from agentloom.records import backup_database
from conftest import graph, session
from test_phase3 import engine
from test_phase4 import papers
from test_phase5 import make, registry, wait_experiment


def a_run(client) -> str:
    gid = client.post("/graphs", json=graph([session("a")], [])).json()["id"]
    run_id = client.post("/runs", json={"graph_id": gid}).json()["id"]
    for _ in range(200):
        if client.get(f"/runs/{run_id}").json()["status"] == "completed":
            return run_id
        time.sleep(0.02)
    raise AssertionError("run did not finish")


def manage(client, action, **body):
    return client.post("/records/manage", json={"action": action, **body})


def ids(client, query=""):
    return [r["id"] for r in client.get(f"/runs{query}").json()]


def test_an_archived_run_leaves_the_list_and_comes_back(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        run_id = a_run(c)
        assert manage(c, "archive", runs=[run_id]).status_code == 200
        assert ids(c) == [] and ids(c, "?archived=true") == [run_id]
        assert c.get(f"/runs/{run_id}").json()["archived"] is True
        assert manage(c, "restore", runs=[run_id]).status_code == 200
        assert ids(c) == [run_id]


def test_deleting_backs_the_database_up_first_and_keeps_the_files_unless_asked(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        kept, gone = a_run(c), a_run(c)
        folders = {r: tmp_path / "runs" / r for r in (kept, gone)}
        reply = manage(c, "delete", runs=[kept]).json()
        assert reply["runs"] == 1 and folders[kept].is_dir()
        with closing(sqlite3.connect(tmp_path / reply["backup"])) as db:
            assert {r for (r,) in db.execute("select id from runs")} == {kept, gone}  # as it was before
        assert manage(c, "delete", runs=[gone], delete_files=True).status_code == 200
        assert not folders[gone].exists() and ids(c) == []
        assert c.get(f"/runs/{kept}").status_code == 404


def test_a_working_run_is_neither_deleted_nor_archived(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        run_id, other = a_run(c), a_run(c)
        c.app.state.services.runs.set_status(run_id, "running")
        for action in ("delete", "archive"):
            refused = manage(c, action, runs=[other, run_id])
            assert refused.status_code == 409 and "멈춘 뒤에" in refused.json()["detail"]
        assert sorted(ids(c)) == sorted([run_id, other])  # nothing happened to either
        assert not (tmp_path / "backups").exists()


def test_an_experiments_runs_are_only_handled_as_a_whole(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        exp = wait_experiment(c, make(c, papers(tmp_path, "AB"), n=2)["id"])
        unit = exp["units"][0]["run_id"]
        for action in ("delete", "archive"):
            refused = manage(c, action, runs=[unit])
            assert refused.status_code == 409 and "실험 묶음" in refused.json()["detail"]

        assert manage(c, "archive", experiments=[exp["id"]]).json()["runs"] == 4
        assert ids(c) == [] and len(ids(c, "?archived=true")) == 4
        assert c.get("/experiments").json()[0]["archived"] is True
        assert manage(c, "delete", experiments=[exp["id"]]).json() | {"backup": ""} == {"runs": 4, "experiments": 1, "backup": ""}
        assert c.get("/experiments").json() == [] and ids(c, "?archived=true") == []


def take(client, run_id, query=""):
    reply = client.get(f"/runs/{run_id}/export{query}")
    assert reply.status_code == 200 and reply.headers["content-type"] == "application/zip"
    return zipfile.ZipFile(io.BytesIO(reply.content))


def test_a_run_is_taken_away_with_its_results_and_logs(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        run_id = a_run(c)
        folder = tmp_path / "runs" / run_id
        (folder / "export").mkdir(parents=True, exist_ok=True)
        (folder / "export" / "data.jsonl").write_text(json.dumps({"from": str(folder / "export" / "data.jsonl")}) + "\n", encoding="utf-8")
        zipped = take(c, run_id)
        assert sorted(zipped.namelist()) == ["run.json", "결과/정거장별/01 a/출력.txt",
                                             "결과/학습 데이터/data.jsonl", "로그/01 a.log", "요약.md"]
        summary = zipped.read("요약.md").decode("utf-8-sig")
        assert "- AI 호출: 1번" in summary and "- 비용:" in summary and "판정 없음" in summary and "**a**" in summary
        assert not (tmp_path / "tmp").exists() or not list((tmp_path / "tmp").iterdir())  # the zip is not kept


def test_a_shared_export_has_no_path_of_this_pc_and_no_cost(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        run_id = a_run(c)
        folder = tmp_path / "runs" / run_id
        (folder / "train" / "t" / "out").mkdir(parents=True)
        (folder / "train" / "t" / "out" / "train.log").write_text(
            f'wrote {folder / "export" / "data.jsonl"}. spent $1.25 {{"total_cost_usd": 0.5, "n": 1}}\n', encoding="utf-8")
        (folder / "export").mkdir(exist_ok=True)
        (folder / "export" / "data.jsonl").write_text("{}\n", encoding="utf-8")
        zipped = take(c, run_id, "?share=true")
        texts = {n: zipped.read(n).decode("utf-8-sig") for n in zipped.namelist()}
        assert not [n for n, t in texts.items() if str(tmp_path) in t or json.dumps(str(tmp_path))[1:-1] in t]
        assert not [n for n, t in texts.items() if "cost" in t.lower() or "비용" in t]
        assert texts["로그/파일/train/t/out/train.log"] == 'wrote 결과/학습 데이터/data.jsonl. spent $- {"n": 1}\n'


def test_large_models_come_only_when_asked_for(tmp_path, monkeypatch):
    monkeypatch.setattr(export, "LARGE", 1000)
    with engine(tmp_path, registry=registry()) as c:
        run_id = a_run(c)
        out = tmp_path / "runs" / run_id / "train" / "t" / "out"
        (out / "adapter").mkdir(parents=True)
        (out / "adapter" / "weights.safetensors").write_bytes(b"0" * 5000)
        (out / "adapter" / "config.json").write_text("{}", encoding="utf-8")
        (out / "small.gguf").write_bytes(b"0" * 10)
        info = c.get(f"/runs/{run_id}/export/info").json()
        assert info["large_bytes"] == 5002 and info["large_files"] == ["weights.safetensors"]
        models = lambda z: sorted(n for n in z.namelist() if n.startswith("모델/"))
        assert models(take(c, run_id)) == ["모델/t/small.gguf"]
        assert models(take(c, run_id, "?large=true")) == ["모델/t/adapter/config.json", "모델/t/adapter/weights.safetensors", "모델/t/small.gguf"]


def graph_of(client, run_id) -> str:
    return client.get(f"/runs/{run_id}").json()["graph_id"]


def remove(client, graphs, **body):
    return client.post("/graphs/delete", json={"graphs": graphs, **body})


def test_a_graph_without_runs_is_simply_deleted_after_a_backup(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        gid = c.post("/graphs", json=graph([session("a")], [])).json()["id"]
        assert c.post("/graphs/usage", json={"graphs": [gid]}).json() == {"run_ids": [], "working": False, "experiments": 0, "other_runs": 0}
        reply = remove(c, [gid])
        assert reply.status_code == 200 and (tmp_path / reply.json()["backup"]).is_file()
        assert c.get("/graphs").json() == []


def test_a_graph_with_runs_needs_the_runs_to_go_with_it(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        run_id = a_run(c)
        gid = graph_of(c, run_id)
        manage(c, "archive", runs=[run_id])  # an archived record counts too
        assert c.post("/graphs/usage", json={"graphs": [gid]}).json()["run_ids"] == [run_id]
        refused = remove(c, [gid])
        assert refused.status_code == 409 and "실행 기록" in refused.json()["detail"]
        assert c.delete(f"/graphs/{gid}").status_code == 409
        assert remove(c, [gid], with_runs=True).json()["runs"] == 1
        assert c.get("/graphs").json() == [] and c.get(f"/runs/{run_id}").status_code == 404


def test_a_graph_with_a_working_run_stays(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        run_id = a_run(c)
        gid = graph_of(c, run_id)
        c.app.state.services.runs.set_status(run_id, "running")
        assert c.post("/graphs/usage", json={"graphs": [gid]}).json()["working"] is True
        refused = remove(c, [gid], with_runs=True)
        assert refused.status_code == 409 and "멈춘 뒤에" in refused.json()["detail"]
        assert [g["id"] for g in c.get("/graphs").json()] == [gid] and c.get(f"/runs/{run_id}").status_code == 200


def test_an_experiment_of_the_graph_goes_as_a_whole(tmp_path):
    with engine(tmp_path, registry=registry()) as c:
        exp = wait_experiment(c, make(c, papers(tmp_path, "AB"), n=2)["id"])
        first = exp["a"]["graph_id"]
        usage = c.post("/graphs/usage", json={"graphs": [first]}).json()
        assert (usage["experiments"], usage["other_runs"], len(usage["run_ids"])) == (1, 2, 4)
        assert remove(c, [first], with_runs=True).json() | {"backup": ""} == {"runs": 4, "experiments": 1, "backup": ""}
        assert c.get("/experiments").json() == []
        assert [g["id"] for g in c.get("/graphs").json()] == [exp["b"]["graph_id"]]


def test_only_the_newest_database_copies_are_kept(tmp_path):
    (tmp_path / "agentloom.db").write_bytes(b"")
    folder = tmp_path / "backups"
    folder.mkdir()
    for day in range(1, 13):
        (folder / f"agentloom-202601{day:02d}-000000-000000.db").write_bytes(b"")
    (folder / "mine.db").write_bytes(b"")  # not one of ours: left alone
    made = backup_database(tmp_path, keep=10)
    names = sorted(p.name for p in folder.iterdir())
    assert len(names) == 11 and "mine.db" in names and Path(made).name in names
    assert "agentloom-20260103-000000-000000.db" not in names and "agentloom-20260104-000000-000000.db" in names
