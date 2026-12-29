/** The tests themselves must not reach a running engine (see vitest.setup.ts). */
import { describe, expect, it } from "vitest";

describe("web tests", () => {
  it("cannot call or connect to an engine", async () => {
    await expect(fetch("http://localhost:8765/api/graphs")).rejects.toThrow("do not call an engine");
    expect(() => new WebSocket("ws://localhost:8765/api/ws")).toThrow("do not open a connection");
  });
});
