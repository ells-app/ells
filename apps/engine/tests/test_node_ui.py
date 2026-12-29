"""Phase 11: the canvas's display fields are stored with the graph and are optional."""

from agentloom.graph.schema import GraphBody


def _node(**extra):
    return {"id": "a", "type": "session", "label": "A", "position": {"x": 1, "y": 2}, "config": {}, **extra}


def test_graph_without_display_fields_stays_as_it_was():
    body = GraphBody.model_validate({"name": "old", "nodes": [_node()], "edges": []})
    assert "ui" not in body.model_dump(exclude_none=True)["nodes"][0]


def test_display_fields_round_trip():
    ui = {"free_pos": {"x": 1.0, "y": 2.0}, "map_pos": {"x": 240.0, "y": 0.0}, "pinned": True, "memo": "첫 단계"}
    body = GraphBody.model_validate({"name": "new", "nodes": [_node(ui=ui)], "edges": []})
    assert body.model_dump(exclude_none=True)["nodes"][0]["ui"] == ui
