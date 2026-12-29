from conftest import sample_graph


def test_create_get_update_bumps_version(client):
    created = client.post("/graphs", json=sample_graph()).json()
    gid = created["id"]
    assert created["version"] == 1
    assert gid.startswith("g_")

    got = client.get(f"/graphs/{gid}").json()
    assert got["version"] == 1
    assert [n["id"] for n in got["nodes"]] == ["a", "b"]
    assert got["edges"][0]["source"] == "a"

    v2 = client.put(f"/graphs/{gid}", json=sample_graph(label_b="grader v2")).json()
    assert v2["version"] == 2
    v3 = client.put(f"/graphs/{gid}", json=sample_graph(label_b="grader v3")).json()
    assert v3["version"] == 3

    latest = client.get(f"/graphs/{gid}").json()
    assert latest["version"] == 3
    assert latest["nodes"][1]["label"] == "grader v3"


def test_old_versions_are_immutable_and_readable(client):
    gid = client.post("/graphs", json=sample_graph(label_b="first")).json()["id"]
    client.put(f"/graphs/{gid}", json=sample_graph(label_b="second"))

    v1 = client.get(f"/graphs/{gid}", params={"version": 1}).json()
    assert v1["version"] == 1
    assert v1["nodes"][1]["label"] == "first"
    assert client.get(f"/graphs/{gid}", params={"version": 99}).status_code == 404


def test_list_graphs_shows_latest_version(client):
    gid = client.post("/graphs", json=sample_graph("one")).json()["id"]
    client.put(f"/graphs/{gid}", json=sample_graph("one renamed"))
    client.post("/graphs", json=sample_graph("two"))

    items = client.get("/graphs").json()
    by_id = {i["id"]: i for i in items}
    assert len(items) == 2
    assert by_id[gid]["version"] == 2
    assert by_id[gid]["name"] == "one renamed"


def test_unknown_graph_is_404(client):
    assert client.get("/graphs/g_missing").status_code == 404
    assert client.put("/graphs/g_missing", json=sample_graph()).status_code == 404


def test_rejects_empty_name_and_bad_node(client):
    bad = sample_graph()
    bad["name"] = ""
    assert client.post("/graphs", json=bad).status_code == 422
    bad = sample_graph()
    bad["nodes"][0]["id"] = ""
    assert client.post("/graphs", json=bad).status_code == 422


def test_stored_json_is_canonical_sorted(client, tmp_path):
    """Stable key order keeps versions diff-friendly (RESEARCH L2)."""
    import sqlite3

    gid = client.post("/graphs", json=sample_graph()).json()["id"]
    con = sqlite3.connect(tmp_path / "agentloom.db")
    (text,) = con.execute("select json from graph_versions where graph_id=?", (gid,)).fetchone()
    con.close()
    assert text.index('"edges"') < text.index('"name"') < text.index('"nodes"')
