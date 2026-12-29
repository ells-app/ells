"""Phase 20: put things in, get documents out, the six examples, my tools and measuring a team with a mock judge."""

import io
import json
import time
import zipfile

import pytest

from agentloom import documents
from agentloom.paths import default_templates_dir

EXAMPLES = ["research-report-review", "research-paper-summary", "study-quiz", "writing-polish", "work-minutes", "dev-code-review"]


def pdf_bytes(text: str) -> bytes:
    """A one-page PDF with `text` (ASCII) in it, written by hand so no extra library is needed."""
    stream = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode() if text else b""
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out, offsets = b"%PDF-1.4\n", []
    for n, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (n, body)
    start = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offsets)
    return out + b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF" % (len(objects) + 1, start)


def docx_bytes(text: str) -> bytes:
    from docx import Document

    doc, out = Document(), io.BytesIO()
    doc.add_paragraph(text)
    doc.save(out)
    return out.getvalue()


def upload(client, name: str, data: bytes) -> dict:
    res = client.post("/uploads", params={"name": name}, content=data)
    assert res.status_code == 201, res.text
    return res.json()


def mocked(template: str, replies: dict[str, list] | None = None) -> dict:
    """An example graph with every AI station on the mock runner."""
    body = json.loads((default_templates_dir() / f"{template}.json").read_text(encoding="utf-8"))
    for node in body["nodes"]:
        if node["type"] == "session":
            node["config"].update(runner="mock", model="")
            if replies and node["id"] in replies:
                node["config"]["params"] = {"mock_responses": replies[node["id"]]}
    return body


def finish(client, run_id: str) -> dict:
    for _ in range(600):
        detail = client.get(f"/runs/{run_id}").json()
        if detail["status"] not in ("queued", "running"):
            return detail
        time.sleep(0.02)
    raise AssertionError("run did not finish")


def run(client, body: dict, **config) -> dict:
    graph = client.post("/graphs", json=body).json()
    res = client.post("/runs", json={"graph_id": graph["id"], **config})
    assert res.status_code == 201, res.text
    return finish(client, res.json()["id"])


def put_in(body: dict, **config) -> dict:
    next(n for n in body["nodes"] if n["type"] == "input")["config"] = config
    return body


# ---------------------------------------------------------------- the examples

LOOPS = {
    "research-paper-summary": {"check": [{"ok": False, "missing": "limits"}, {"ok": True, "missing": ""}], "core": ["first", "second"],
                               "plain": ["plain one", "plain two"]},
    "study-quiz": {"check": [{"ok": False, "problems": "q2"}, {"ok": True, "problems": ""}], "writer": ["quiz one", "quiz two"]},
    "writing-polish": {"score": [{"score": 60, "feedback": "more"}, {"score": 90, "feedback": ""}], "rewrite": ["draft one", "draft two"]},
}
RESULT = {"research-paper-summary": "plain two", "study-quiz": "quiz two", "writing-polish": "draft two"}


@pytest.mark.parametrize("name", EXAMPLES)
def test_each_example_runs_to_the_end_on_the_mock_runner(client, tmp_path, name):
    body = mocked(name, LOOPS.get(name))
    source = next(n for n in body["nodes"] if n["type"] == "input")
    if source["config"]["kind"] == "file":
        path = upload(client, "report.txt", "a short report".encode())["path"]
        put_in(body, kind="file", files=[path])
    else:
        put_in(body, kind="text", text="some words to work on")
    detail = run(client, body)
    assert detail["status"] == "completed", detail["error"]
    docs = client.get(f"/runs/{detail['id']}/documents").json()
    assert len(docs) == 1 and docs[0]["text"]
    if name in RESULT:  # the loop went round once and the document is the revised one
        assert docs[0]["text"] == RESULT[name]


def test_the_examples_are_grouped_for_the_start_screen(client):
    found = {t["id"]: t["category"] for t in client.get("/templates").json()}
    assert {found[n] for n in EXAMPLES} == {"research", "study", "writing", "work", "dev"}
    assert found["distill-loop"] == "training" and found["blank"] == ""


# ---------------------------------------------------------------- putting in

@pytest.mark.parametrize("name, data, words", [
    ("a.txt", "한글 메모".encode("cp949"), "한글 메모"),
    ("b.md", "# 제목".encode(), "# 제목"),
    ("c.pdf", pdf_bytes("hello pdf"), "hello pdf"),
    ("d.docx", docx_bytes("워드 문장"), "워드 문장"),
])
def test_the_four_kinds_of_file_are_read(client, name, data, words):
    saved = upload(client, name, data)
    assert saved["error"] is None and saved["chars"] >= len(words)
    detail = run(client, put_in(mocked("work-minutes"), kind="file", files=[saved["path"]]))
    put = next(r for r in detail["node_runs"] if r["node_id"] == "input")
    assert words in put["output_text"]


def test_a_file_without_words_is_refused_and_not_kept(client, tmp_path):
    for name, data in (("scan.pdf", pdf_bytes("")), ("broken.docx", b"not a zip"), ("photo.txt", b"\x00\x01\x02")):
        saved = upload(client, name, data)
        assert saved["path"] == "" and "스캔본" in saved["error"]
    assert not list((tmp_path / "uploads").rglob("*.*"))


def test_an_upload_name_cannot_leave_the_uploads_folder(client, tmp_path):
    saved = upload(client, "..\\..\\evil.txt", b"x")
    assert saved["name"] == "evil.txt" and (tmp_path / saved["path"]).is_file()
    assert client.post("/uploads", params={"name": "a.txt"}, content=b"x", headers={"origin": "http://evil.example"}).status_code == 403


@pytest.mark.parametrize("config, items", [
    ({"kind": "list", "text": "first\n\n second \nthird"}, ["first", "second", "third"]),
    ({"kind": "list", "csv": True, "text": 'name,note\nkim,"a, b"\nlee,c'}, ["name: kim\nnote: a, b", "name: lee\nnote: c"]),
])
def test_a_list_runs_the_team_once_per_line_or_row(client, config, items):
    detail = run(client, put_in(mocked("work-minutes"), **config))
    put = [r["output_text"] for r in sorted(detail["node_runs"], key=lambda r: r["item_index"]) if r["node_id"] == "input"]
    assert put == items and len(client.get(f"/runs/{detail['id']}/documents").json()) == len(items)


def test_a_folder_gives_its_readable_files_one_by_one(client, tmp_path):
    folder = tmp_path / "stack"
    folder.mkdir()
    (folder / "one.txt").write_text("1", encoding="utf-8")
    (folder / "two.md").write_text("2", encoding="utf-8")
    (folder / "skip.png").write_bytes(b"\x89PNG")
    detail = run(client, put_in(mocked("work-minutes"), kind="folder", folder=str(folder)))
    assert [i["label"] for i in detail["items"]] == ["one.txt", "two.md"]


def test_what_is_given_for_a_run_wins_over_the_graph(client):
    body = put_in(mocked("work-minutes"), kind="text", text="")
    detail = run(client, body, inputs={"input": {"kind": "text", "text": "given now"}})
    assert detail["status"] == "completed"
    assert next(r for r in detail["node_runs"] if r["node_id"] == "input")["output_text"] == "given now"
    empty = run(client, body)
    assert empty["status"] == "failed" and "넣은 글이 없어요" in empty["error"]


# ---------------------------------------------------------------- getting out

def test_download_md_docx_and_a_zip_of_all(client):
    from docx import Document

    body = put_in(mocked("work-minutes", {"minutes": ["## 결정\n- **하나**"]}), kind="list", text="a\nb")
    detail = run(client, body)
    base = f"/runs/{detail['id']}/download"
    md = client.get(base, params={"format": "md", "item": 0})
    assert md.content.decode("utf-8-sig") == "# 회의록\n\n## 결정\n- **하나**\n" and "attachment" in md.headers["content-disposition"]
    word = Document(io.BytesIO(client.get(base, params={"format": "docx", "item": 1}).content))
    assert [p.text for p in word.paragraphs] == ["회의록", "결정", "하나"]
    archive = zipfile.ZipFile(io.BytesIO(client.get(base, params={"format": "docx"}).content))
    assert len(archive.namelist()) == 2 and all(n.endswith(".docx") for n in archive.namelist())
    assert client.get(base, params={"format": "exe"}).status_code == 422


def test_to_markdown_keeps_an_own_heading():
    assert documents.to_markdown("t", "# mine\nbody") == "# mine\nbody"


# ---------------------------------------------------------------- my tools

def test_a_tool_is_kept_and_goes_with_its_graph(client):
    graph = client.post("/graphs", json=mocked("work-minutes")).json()
    assert client.put(f"/tools/{graph['id']}", json={"name": "회의록"}).status_code == 200
    assert [t["name"] for t in client.get("/tools").json()] == ["회의록"]
    client.delete(f"/graphs/{graph['id']}")
    assert client.get("/tools").json() == []


# ---------------------------------------------------------------- the rubric and the comparison

RUBRIC = [{"name": "clear", "description": "is it clear"}, {"name": "exact", "description": "is it exact"}]


def graded(a: int, b: int) -> dict:
    return {"scores": {"clear": a, "exact": b}, "reason": f"{a}{b}"}


def test_the_rubric_is_suggested_recorded_and_kept_with_the_graph(client):
    graph = client.post("/graphs", json=mocked("work-minutes")).json()
    reply = {"criteria": [{"name": n, "description": "d"} for n in "abcdefg"]}
    res = client.post("/compare/rubric", json={"graph_id": graph["id"], "runner": "mock", "params": {"mock_responses": [reply]}})
    assert [c["name"] for c in res.json()["rubric"]] == list("abcde")  # at most five
    record = next(r for r in client.get("/runs").json() if r["kind"] == "judge")
    node = client.get(f"/runs/{record['id']}").json()["node_runs"][0]
    assert node["rendered_prompt"] and node["raw_response"] and record["calls"] == 1

    saved = client.put(f"/graphs/{graph['id']}/rubric", json={"rubric": RUBRIC}).json()
    assert saved["version"] == 1 and saved["rubric"] == RUBRIC  # no new version: the two to compare stay apart
    again = client.put(f"/graphs/{graph['id']}", json={"name": "renamed", "nodes": saved["nodes"], "edges": saved["edges"]}).json()
    assert again["rubric"] == RUBRIC  # an editor save, which does not send it, keeps it


def two_versions(client) -> str:
    graph = client.post("/graphs", json=mocked("work-minutes", {"minutes": ["OLD RESULT"]})).json()
    client.put(f"/graphs/{graph['id']}", json=mocked("work-minutes", {"minutes": ["NEW RESULT"]}))
    return graph["id"]


def compare(client, graph_id: str, items: int, replies: list) -> dict:
    res = client.post("/compare", json={
        "graph_id": graph_id, "version_a": 1, "version_b": 2, "items": items, "rubric": RUBRIC, "judge_runner": "mock",
        "inputs": {"kind": "list", "text": "\n".join(f"memo {i}" for i in range(items))}, "params": {"mock_responses": replies}})
    assert res.status_code == 201, res.text
    for _ in range(600):
        found = client.get(f"/compare/{res.json()['id']}").json()
        if found["status"] in ("done", "failed"):
            return found
        time.sleep(0.02)
    raise AssertionError("comparison did not finish")


def judge_prompts(client) -> list[str]:
    judge = next(r for r in client.get("/runs").json() if r["kind"] == "judge")
    return [n["rendered_prompt"] for n in client.get(f"/runs/{judge['id']}").json()["node_runs"]]


def test_the_judge_sees_the_two_results_in_a_mixed_order_and_the_scores_follow_the_version(client):
    graph_id = two_versions(client)
    # The judge always likes the first result more: with a mixed order neither version can always win.
    found = compare(client, graph_id, 12, [{"first": graded(5, 5), "second": graded(1, 1)}])
    assert found["status"] == "done", found["error"]
    firsts = [p.split("## 첫 번째 결과\n")[1].split("\n")[0] for p in judge_prompts(client)]
    assert set(firsts) == {"OLD RESULT", "NEW RESULT"}
    for item, first in zip(found["items"], firsts):
        assert (item["a"], item["b"]) == ((5.0, 1.0) if first == "OLD RESULT" else (1.0, 5.0))
    assert not found["few"] and found["judged"] == 12


def test_picking_never_tells_the_version_before_the_choice(client):
    graph_id = two_versions(client)
    found = compare(client, graph_id, 6, [{"first": graded(3, 3), "second": graded(3, 3)}])
    cid = found["id"]
    assert found["winner"] == "same" and found["few"] and found["pick_total"] == 5 and found["picks"] == 0
    assert "OLD RESULT" not in json.dumps(found) and "NEW RESULT" not in json.dumps(found)  # the result screen holds no text

    for n in range(5):
        view = client.get(f"/compare/{cid}/pick").json()
        assert set(view) == {"done", "item_index", "number", "total", "label", "input_text", "left", "right"}
        assert view["number"] == n + 1 and {view["left"], view["right"]} == {"OLD RESULT", "NEW RESULT"}
        assert client.get(f"/compare/{cid}/pick").json() == view  # a reload shows the same sides
        answer = client.post(f"/compare/{cid}/pick", json={"item_index": view["item_index"], "choice": "left"}).json()
        assert answer["left_is"] == ("a" if view["left"] == "OLD RESULT" else "b")
    assert client.get(f"/compare/{cid}/pick").json()["done"] is True
    after = client.get(f"/compare/{cid}").json()
    assert after["picks"] == 5 and after["picked_a"] + after["picked_b"] == 5 and after["agreed"] == 0  # the judge said "same"
    assert client.post(f"/compare/{cid}/pick", json={"item_index": 0, "choice": "same"}).status_code == 422


def test_the_closest_items_come_first_and_a_new_rubric_scores_again(client):
    graph_id = two_versions(client)
    same = {"first": graded(3, 3), "second": graded(3, 3)}
    far = {"first": graded(5, 5), "second": graded(1, 1)}
    found = compare(client, graph_id, 7, [far, far, same, far, same, far, far])
    view = client.get(f"/compare/{found['id']}/pick").json()
    assert view["item_index"] == 2
    res = client.post(f"/compare/{found['id']}/judge", json={"rubric": RUBRIC[:1]})
    assert res.status_code == 200
    for _ in range(600):
        again = client.get(f"/compare/{found['id']}").json()
        if again["status"] in ("done", "failed"):
            break
        time.sleep(0.02)
    assert [c["name"] for c in again["criteria"]] == ["clear"] and again["picks"] == 0
    assert again["run_a"] == found["run_a"]  # the team did not work twice


def test_comparing_needs_an_input_and_a_result_box(client):
    graph = client.post("/graphs", json={"name": "t", "nodes": [{"id": "a", "type": "session", "config": {"runner": "mock"}}], "edges": []}).json()
    res = client.post("/compare", json={"graph_id": graph["id"], "version_a": 1, "version_b": 1, "inputs": {"kind": "text", "text": "x"},
                                        "rubric": RUBRIC, "judge_runner": "mock"})
    assert res.status_code == 422
    assert client.get("/compare/c_000000000000").status_code == 404
    assert client.get("/compare/..%2Fsecret").status_code == 404


def test_compare_refuses_a_version_with_errors_in_plain_words(client):
    body = next(t["graph"] for t in client.get("/templates").json() if t["id"] == "work-minutes")
    body["edges"].append({"id": "e_broken", "source": "nowhere", "target": body["nodes"][1]["id"], "type": "handoff", "config": {}})
    gid = client.post("/graphs", json=body).json()["id"]
    made = client.post("/compare", json={"graph_id": gid, "version_a": 1, "version_b": 1, "inputs": {"kind": "text", "text": "x"},
                                         "rubric": [{"name": "n"}], "judge_runner": "mock"})
    assert made.status_code == 409 or made.status_code == 422
    assert "오류" in str(made.json())


@pytest.mark.parametrize("text,title", [
    ("물리 마찰 실험 보고서: 마찰계수를 쟀다.\n둘째 줄", "물리 마찰 실험 보고서"),
    ("# 회의 메모\n내용", "회의 메모"),
    ("오후 3:00 회의", "오후 3:00 회의"),
    ("아주 긴 첫 줄은 낱말 사이에서 잘라서 스무 글자 안으로 줄여요", "아주 긴 첫 줄은 낱말 사이에서…"),
])
def test_pasted_text_is_named_by_a_short_title(text, title):
    assert documents.short_title(text) == title and len(title) <= 20


def test_a_downloaded_document_has_its_title_once():
    assert documents.to_markdown("종합 피드백", "## 종합 피드백\n\n본문") == "# 종합 피드백\n\n본문\n"
    assert documents.to_markdown("제목", "# 다른 제목\n본문") == "# 다른 제목\n본문"
    assert documents.to_markdown("제목", "## 작은 제목") == "# 제목\n\n## 작은 제목\n"
