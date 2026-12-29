import type { GraphBody } from "./convert";
import { ko } from "../copy/ko";

/** Recursively sorts object keys. Arrays keep their order (node/edge order is meaningful to the user). */
export function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeysDeep((value as Record<string, unknown>)[key]);
    return out;
  }
  return value;
}

/** Text of a `.ells.json` file: sorted keys, 2-space indent, trailing newline (git diff friendly, RESEARCH L2). */
export function serializeGraph(body: GraphBody): string {
  const clean = { name: body.name, nodes: body.nodes ?? [], edges: body.edges ?? [] };
  return `${JSON.stringify(sortKeysDeep(clean), null, 2)}\n`;
}

export function exportFileName(name: string): string {
  // Windows forbids \ / : * ? " < > | and trailing dots/spaces in file names.
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/[. ]+$/, "").trim();
  return `${safe || "graph"}.ells.json`;
}

export type ImportResult = { ok: true; body: GraphBody } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Shape check only. Whether the graph is *valid* is the engine's call (POST /validate). */
export function parseImport(text: string): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: ko.graphJson.parseImportError };
  }
  if (!isObj(data)) return { ok: false, error: ko.graphJson.parseImportError2 };
  if (typeof data.name !== "string" || !data.name.trim()) return { ok: false, error: ko.graphJson.parseImportError3 };
  if (!Array.isArray(data.nodes) || !Array.isArray(data.edges)) {
    return { ok: false, error: ko.graphJson.parseImportError4 };
  }
  // id / version / created_at from an API response are not part of the portable format.
  return { ok: true, body: { name: data.name, nodes: data.nodes, edges: data.edges } as GraphBody };
}

export function downloadText(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
