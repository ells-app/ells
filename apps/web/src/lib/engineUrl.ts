/** Where the engine listens. On its own so that the language can be asked before anything else is loaded. */
export const ENGINE_URL = `${process.env.NEXT_PUBLIC_ENGINE_URL ?? "http://localhost:8765"}/api`;
