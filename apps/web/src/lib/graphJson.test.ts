import { describe, expect, it } from "vitest";
import type { GraphBody } from "./convert";
import { exportFileName, parseImport, serializeGraph, sortKeysDeep } from "./graphJson";

const body = {
  name: "증류 루프",
  nodes: [
    { id: "b", type: "session", label: "B", position: { y: 2, x: 1 }, config: { zeta: 1, alpha: { y: 1, x: [{ b: 1, a: 2 }] } } },
  ],
  edges: [{ type: "loop", target: "b", source: "b", id: "e", config: { max_iterations: 2, as: "x" } }],
} as unknown as GraphBody;

describe("export format", () => {
  it("sorts keys at every depth, but keeps array order", () => {
    const sorted = sortKeysDeep({ b: [3, 1, { d: 1, c: 2 }], a: { z: 1, y: 2 } });
    expect(JSON.stringify(sorted)).toBe('{"a":{"y":2,"z":1},"b":[3,1,{"c":2,"d":1}]}');
  });

  it("serializes with sorted keys, 2-space indent and a trailing newline", () => {
    const text = serializeGraph(body);
    expect(text.endsWith("}\n")).toBe(true);
    expect(text.indexOf('"edges"')).toBeLessThan(text.indexOf('"name"'));
    expect(text.indexOf('"name"')).toBeLessThan(text.indexOf('"nodes"'));
    expect(text.indexOf('"alpha"')).toBeLessThan(text.indexOf('"zeta"'));
    expect(text.indexOf('"x": 1')).toBeLessThan(text.indexOf('"y": 2')); // position
    expect(text).toContain('\n  "edges": [\n    {');
  });

  it("is stable: exporting the same graph with shuffled key order gives identical text", () => {
    const shuffled = JSON.parse(JSON.stringify(body)) as GraphBody;
    (shuffled.nodes as unknown as Record<string, unknown>[])[0] = Object.fromEntries(
      Object.entries(shuffled.nodes![0]).reverse(),
    );
    expect(serializeGraph(shuffled)).toBe(serializeGraph(body));
  });

  it("round-trips through parseImport", () => {
    const parsed = parseImport(serializeGraph(body));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.body).toEqual(sortKeysDeep(body));
  });

  it("builds a safe <name>.ells.json file name", () => {
    expect(exportFileName("증류 루프 v1")).toBe("증류 루프 v1.ells.json");
    expect(exportFileName('a/b:c*d?"e')).toBe("a_b_c_d__e.ells.json");
    expect(exportFileName("  ")).toBe("graph.ells.json");
    expect(exportFileName("name. ")).toBe("name.ells.json");
  });
});

describe("import parsing (shape only; the engine validates)", () => {
  it("rejects non-JSON and wrong shapes with a Korean reason", () => {
    for (const text of ["{oops", "[]", "42", '{"nodes":[],"edges":[]}', '{"name":"x","nodes":{},"edges":[]}', '{"name":"x","nodes":[]}']) {
      const r = parseImport(text);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(5);
    }
  });

  it("keeps only the portable fields (drops id / version from an API response)", () => {
    const r = parseImport('{"id":"g_1","version":3,"created_at":"x","name":"n","nodes":[],"edges":[]}');
    expect(r).toEqual({ ok: true, body: { name: "n", nodes: [], edges: [] } });
  });
});
