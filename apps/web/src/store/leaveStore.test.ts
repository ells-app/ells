import { beforeEach, describe, expect, it, vi } from "vitest";
import { byRecent, lastResult } from "@/lib/graphList";
import { paletteEntry } from "@/lib/catalog";
import { useGraphStore } from "./graphStore";
import { askLeave, useLeaveStore } from "./leaveStore";

/** A save that works, or one that fails and leaves the graph changed. */
const saving = (works: boolean) => useGraphStore.setState({ save: async () => useGraphStore.setState({ dirty: !works }) });

describe("leaving with unsaved changes", () => {
  const go = vi.fn();
  beforeEach(() => {
    go.mockReset();
    useLeaveStore.getState().cancel();
    useGraphStore.setState({ status: "ready", graphId: null, nodes: [], edges: [], dirty: true });
  });
  const change = () => {
    useGraphStore.getState().addNode(paletteEntry("mock")!, { x: 0, y: 0 });
  };

  it("an empty unsaved graph has nothing to lose", () => {
    askLeave(go);
    expect(go).toHaveBeenCalled();
    expect(useLeaveStore.getState().pending).toBeNull();
  });

  it("changes are asked about, and cancel stays", () => {
    change();
    askLeave(go);
    expect(go).not.toHaveBeenCalled();
    useLeaveStore.getState().cancel();
    expect(go).not.toHaveBeenCalled();
    expect(useLeaveStore.getState().pending).toBeNull();
  });

  it("leaving without saving goes", () => {
    change();
    askLeave(go);
    useLeaveStore.getState().discardAndGo();
    expect(go).toHaveBeenCalledOnce();
  });

  it("saving first goes only when the save worked", async () => {
    change();
    saving(false);
    askLeave(go);
    await useLeaveStore.getState().saveAndGo();
    expect(go).not.toHaveBeenCalled();
    saving(true);
    askLeave(go);
    await useLeaveStore.getState().saveAndGo();
    expect(go).toHaveBeenCalledOnce();
  });
});

describe("my graphs", () => {
  it("sorts by what was opened last, and says one word about the last run", () => {
    const graphs = [{ id: "a", updated_at: "2026-12-02T00:00:00Z" }, { id: "b", updated_at: "2026-12-01T00:00:00Z" }];
    expect(byRecent(graphs, {}).map((g) => g.id)).toEqual(["a", "b"]);
    expect(byRecent(graphs, { b: "2026-12-03T00:00:00Z" }).map((g) => g.id)).toEqual(["b", "a"]);
    const runs = [{ id: "r2", graph_id: "a", status: "completed" }, { id: "r1", graph_id: "a", status: "failed" }];
    expect(lastResult("a", runs, {})).toBe("완료");
    expect(lastResult("a", runs, { r2: false })).toBe("미승격");
    expect(lastResult("b", runs, {})).toBe("실행 전");
  });
});
