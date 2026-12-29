import { worded } from "./engineText";
import type {
  ResourcesOut,
  Settings,
  EditPreview,
  EditProposeRequest,
  ExperimentCreate,
  ExperimentDetail,
  ExperimentSummary,
  GraphBody,
  GraphRecord,
  Connection,
  CompareCreate,
  CompareDetail,
  Criterion,
  PickView,
  ResultDocument,
  Tool,
  Upload,
  Helper,
  Folders,
  GraphSummary,
  KeyTest,
  Library,
  Paths,
  PullState,
  HomePc,
  HomeRounds,
  Issue,
  OllamaModels,
  RunCreate,
  RunDetail,
  ResumeRequest,
  RunnerStatus,
  RunSummary,
  TemplateInfo,
} from "@/lib/convert";
import type { components } from "@/types/api";
import { tx } from "../copy";
import { ENGINE_URL } from "./engineUrl";

// The engine's origin ("" = the page's own, in the installed app). Everything it answers lives under /api.
export { ENGINE_URL };

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public detail?: unknown,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${ENGINE_URL}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
  } catch {
    // Network failure: the engine is not running (or CORS blocked it).
    throw new ApiError(0, tx.api.request(ENGINE_URL));
  }
  if (!res.ok) {
    const text = await res.text();
    let detail: unknown;
    try {
      detail = worded(JSON.parse(text) as { detail?: unknown }).detail;
    } catch {
      detail = undefined;
    }
    // The engine's own sentence when it gave one; never the raw response body.
    const said = typeof detail === "string" ? detail : (detail as { message?: unknown } | undefined)?.message;
    throw new ApiError(res.status, typeof said === "string" ? said : tx.api.request2(res.status), detail);
  }
  if (res.status === 204) return undefined as T;
  return worded((await res.json()) as T);
}

/** First pydantic complaint of a 422, as "위치: 메시지" (the engine's schema errors are in English). */
export function describeSchemaError(e: ApiError): string {
  const first = Array.isArray(e.detail) ? (e.detail[0] as { loc?: unknown[]; msg?: string } | undefined) : undefined;
  if (!first) return e.message;
  const where = (first.loc ?? []).filter((p) => p !== "body").join(" > ");
  return `${where}: ${first.msg ?? ""}`;
}

export const exportUrl = (runId: string, large = false, share = false) => `${ENGINE_URL}/runs/${encodeURIComponent(runId)}/export?large=${large}&share=${share}`;

export const downloadUrl = (runId: string, format: "md" | "docx", item?: number) =>
  `${ENGINE_URL}/runs/${encodeURIComponent(runId)}/download?format=${format}${item === undefined ? "" : `&item=${item}`}`;

export const api = {
  upload: (file: File) =>
    request<Upload>(`/uploads?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" } }),
  documents: (runId: string) => request<ResultDocument[]>(`/runs/${encodeURIComponent(runId)}/documents`),
  tools: () => request<Tool[]>("/tools"),
  saveTool: (graphId: string, name: string) => request<Tool>(`/tools/${encodeURIComponent(graphId)}`, { method: "PUT", body: JSON.stringify({ name }) }),
  removeTool: (graphId: string) => request<void>(`/tools/${encodeURIComponent(graphId)}`, { method: "DELETE" }),
  suggestRubric: (graphId: string, version: number) =>
    request<{ rubric: Criterion[] }>("/compare/rubric", { method: "POST", body: JSON.stringify({ graph_id: graphId, version }) }),
  saveRubric: (graphId: string, rubric: Criterion[]) =>
    request<GraphRecord>(`/graphs/${encodeURIComponent(graphId)}/rubric`, { method: "PUT", body: JSON.stringify({ rubric }) }),
  createCompare: (body: Omit<CompareCreate, "params">) => request<CompareDetail>("/compare", { method: "POST", body: JSON.stringify(body) }),
  getCompare: (id: string) => request<CompareDetail>(`/compare/${encodeURIComponent(id)}`),
  rejudge: (id: string, rubric: Criterion[]) =>
    request<CompareDetail>(`/compare/${encodeURIComponent(id)}/judge`, { method: "POST", body: JSON.stringify({ rubric }) }),
  nextPick: (id: string) => request<PickView>(`/compare/${encodeURIComponent(id)}/pick`),
  pick: (id: string, itemIndex: number, choice: "left" | "right" | "same") =>
    request<{ left_is: "a" | "b" }>(`/compare/${encodeURIComponent(id)}/pick`, { method: "POST", body: JSON.stringify({ item_index: itemIndex, choice }) }),
  listGraphs: () => request<GraphSummary[]>("/graphs"),
  runDigests: () => request<Record<string, components["schemas"]["RunDigest"]>>("/run-digests?limit=200"),
  firstDatasetItem: (config: unknown) =>
    request<components["schemas"]["DatasetFirst"]>("/datasets/first", { method: "POST", body: JSON.stringify(config) }),
  getSettings: () => request<Settings>("/settings"),
  putSettings: (body: Settings) => request<Settings>("/settings", { method: "PUT", body: JSON.stringify(body) }),
  getResources: () => request<ResourcesOut>("/resources"),
  createExperiment: (body: ExperimentCreate) => request<ExperimentDetail>("/experiments", { method: "POST", body: JSON.stringify(body) }),
  listExperiments: () => request<ExperimentSummary[]>("/experiments"),
  getExperiment: (id: string) => request<ExperimentDetail>(`/experiments/${encodeURIComponent(id)}`),
  cancelExperiment: (id: string) => request<ExperimentDetail>(`/experiments/${encodeURIComponent(id)}/cancel`, { method: "POST" }),
  proposeEdit: (body: Pick<EditProposeRequest, "instruction" | "graph">) => request<EditPreview>("/edit/propose", { method: "POST", body: JSON.stringify(body) }),
  applyExperiment: (id: string) => request<ExperimentDetail>(`/experiments/${encodeURIComponent(id)}/apply`, { method: "POST" }),
  resumeExperiment: (id: string, maxCostUsd?: number) =>
    request<ExperimentDetail>(`/experiments/${encodeURIComponent(id)}/resume`, {
      method: "POST",
      body: JSON.stringify(maxCostUsd ? { max_cost_usd: maxCostUsd } : {}),
    }),
  graphUsage: (graphs: string[]) =>
    request<components["schemas"]["GraphUsage"]>("/graphs/usage", { method: "POST", body: JSON.stringify({ graphs }) }),
  deleteGraphs: (body: components["schemas"]["DeleteGraphs"]) =>
    request<components["schemas"]["ManageResult"]>("/graphs/delete", { method: "POST", body: JSON.stringify(body) }),
  archiveGraph: (id: string, archived: boolean) =>
    request<void>(`/graphs/${encodeURIComponent(id)}/archived`, { method: "PUT", body: JSON.stringify({ archived }) }),
  getGraph: (id: string, version?: number) =>
    request<GraphRecord>(`/graphs/${encodeURIComponent(id)}${version ? `?version=${version}` : ""}`),
  createGraph: (body: GraphBody) => request<GraphRecord>("/graphs", { method: "POST", body: JSON.stringify(body) }),
  updateGraph: (id: string, body: GraphBody) =>
    request<GraphRecord>(`/graphs/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(body) }),
  /** Validates the editor's current (possibly unsaved) graph. Without an id the graph is not stored yet. */
  validate: (id: string | null, body: GraphBody) =>
    request<Issue[]>(id ? `/graphs/${encodeURIComponent(id)}/validate` : "/validate", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  ollamaModels: () => request<OllamaModels>("/runners/ollama/models"),
  templates: () => request<TemplateInfo[]>("/templates"),
  scicheckPromotion: () => request<components["schemas"]["PromotionPreset"]>("/presets/scicheck-promotion"),
  runners: () => request<RunnerStatus[]>("/runners"),
  startRun: (body: RunCreate) => request<RunSummary>("/runs", { method: "POST", body: JSON.stringify(body) }),
  getRun: (id: string) => request<RunDetail>(`/runs/${encodeURIComponent(id)}`),
  cancelRun: (id: string) => request<RunSummary>(`/runs/${encodeURIComponent(id)}/cancel`, { method: "POST" }),
  connection: (id: string) => request<Connection>(`/connections/${id}`),
  claudeLogin: () => request<Connection>("/connections/claude_code/login", { method: "POST" }),
  codexLogin: () => request<Connection>("/connections/codex/login", { method: "POST" }),
  geminiLogin: () => request<Connection>("/connections/gemini_cli/login", { method: "POST" }),
  helper: () => request<Helper>("/helper"),
  trainingXpu: () => request<Connection>("/connections/training/xpu", { method: "POST" }),
  startOllama: () => request<Connection>("/connections/ollama/start", { method: "POST" }),
  ollamaLibrary: () => request<Library>("/connections/ollama/library"),
  deleteModel: (model: string, confirmBest: boolean) =>
    request<Library>("/connections/ollama/delete", { method: "POST", body: JSON.stringify({ model, confirm_best: confirmBest }) }),
  pullState: () => request<PullState>("/connections/ollama/pull"),
  pullModel: (model: string) => request<PullState>("/connections/ollama/pull", { method: "POST", body: JSON.stringify({ model }) }),
  saveKey: (provider: string, key: string) => request<Connection>("/connections/keys", { method: "POST", body: JSON.stringify({ provider, key }) }),
  removeKey: (provider: string) => request<Connection>(`/connections/keys/${provider}`, { method: "DELETE" }),
  testKey: (provider: string) => request<KeyTest>(`/connections/keys/${provider}/test`, { method: "POST" }),
  folders: (path: string) => request<Folders>(`/connections/folders?path=${encodeURIComponent(path)}`),
  connectionPaths: () => request<Paths>("/connections/paths"),
  savePaths: (body: Paths) => request<Paths>("/connections/paths", { method: "PUT", body: JSON.stringify(body) }),
  homeRounds: () => request<HomeRounds>("/home/rounds"),
  homePc: () => request<HomePc>("/home/pc"),
  listRuns: (graphId?: string, limit = 100) =>
    request<RunSummary[]>(`/runs?limit=${limit}${graphId ? `&graph_id=${encodeURIComponent(graphId)}` : ""}`),
  listArchivedRuns: () => request<RunSummary[]>("/runs?limit=500&archived=true"),
  manageRecords: (body: components["schemas"]["ManageRequest"]) =>
    request<components["schemas"]["ManageResult"]>("/records/manage", { method: "POST", body: JSON.stringify(body) }),
  about: () => request<components["schemas"]["About"]>("/about"),
  openDataFolder: () => request<void>("/about/open-data-folder", { method: "POST" }),
  checkUpdate: () => request<components["schemas"]["Update"]>("/about/check-update", { method: "POST" }),
  practise: (templateId: string) => request<components["schemas"]["RunSummary"]>(`/templates/${encodeURIComponent(templateId)}/practice`, { method: "POST" }),
  exportInfo: (id: string) => request<components["schemas"]["ExportInfo"]>(`/runs/${encodeURIComponent(id)}/export/info`),
  renameRun: (id: string, name: string) =>
    request<RunSummary>(`/runs/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  pauseRun: (id: string) => request<RunSummary>(`/runs/${encodeURIComponent(id)}/pause`, { method: "POST" }),
  resumeRun: (id: string, budgets?: ResumeRequest) =>
    request<RunSummary>(`/runs/${encodeURIComponent(id)}/resume`, { method: "POST", body: JSON.stringify(budgets ?? {}) }),
  checkpointRun: (id: string) =>
    request<{ result: string }>(`/runs/${encodeURIComponent(id)}/checkpoint`, { method: "POST" }),
  /** One recorded node execution again, same input (new run). `force` is explicit because it calls the model. */
  rerunNode: (runId: string, nodeRunId: number) =>
    request<RunSummary>(`/runs/${encodeURIComponent(runId)}/rerun`, {
      method: "POST",
      body: JSON.stringify({ node_run_id: nodeRunId, force: true }),
    }),
  branchRun: (runId: string, nodeId: string, itemIndex = 0) =>
    request<RunSummary>(`/runs/${encodeURIComponent(runId)}/branch`, {
      method: "POST",
      body: JSON.stringify({ node_id: nodeId, force: true, item_index: itemIndex }),
    }),
  /** Answers the question a `human` node is waiting on. */
  decideHuman: (runId: string, nodeId: string, decision: "approve" | "reject", note: string) =>
    request<RunSummary>(`/runs/${encodeURIComponent(runId)}/human/${encodeURIComponent(nodeId)}`, {
      method: "POST",
      body: JSON.stringify({ decision, note }),
    }),
  /** Copies the bundled sample papers into data/datasets/papers (existing files are kept). */
  copySamplePapers: () =>
    request<{ copied: string[]; skipped: string[]; path: string }>("/samples/papers", { method: "POST" }),
};

export const runSocketUrl = (runId: string) =>
  `${new URL(ENGINE_URL, globalThis.location?.href).href.replace(/^http/, "ws")}/ws/runs/${encodeURIComponent(runId)}`;
