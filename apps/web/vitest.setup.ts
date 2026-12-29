/**
 * Tests never reach an engine: one that is running on this PC holds the user's real data. A test that needs an answer
 * stubs `fetch` itself (vi.stubGlobal), and unstubbing comes back to this.
 */
globalThis.fetch = () => Promise.reject(new TypeError("web tests do not call an engine; stub fetch in the test"));

globalThis.WebSocket = class {
  constructor() {
    throw new TypeError("web tests do not open a connection to an engine");
  }
} as unknown as typeof WebSocket;
