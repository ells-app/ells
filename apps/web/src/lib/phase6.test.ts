import { describe, expect, it } from "vitest";
import type { ResourcesOut, Settings } from "./convert";
import { fmtClock, fmtMb } from "./format";
import { readGauge } from "./resources";
import { applyRunEvent, isResumable, isTerminal, quotaBadge, startView, viewFromDetail, type RunEvent } from "./runEvents";
import { draftOf, parseDraft } from "./settingsForm";

const ev = (type: string, extra: Record<string, unknown> = {}): RunEvent => ({ type, run_id: "r1", item_index: 0, ...extra });
const fold = (events: RunEvent[]) => events.reduce(applyRunEvent, startView("r1"));

describe("waiting for a usage limit", () => {
  it("shows the wait, the time to go on, and goes back to running", () => {
    let v = fold([ev("run_started", { node_count: 4 }), ev("node_started", { node_id: "a", iteration: 0 }), ev("node_failed", { node_id: "a", iteration: 0, error: "limit", kind: "rate_limited" })]);
    v = applyRunEvent(v, ev("waiting_quota", { node_id: "a", resume_at: "2026-03-01T12:10:30+00:00", reason: "한도" }));
    expect(v.status).toBe("waiting_quota");
    expect(v.resumeAt).toBe("2026-03-01T12:10:30+00:00");
    expect(v.nodes.a).toMatchObject({ status: "waiting_quota", error: undefined }); // not shown as failed while it waits
    expect(isTerminal(v.status)).toBe(false); // the run is not over: it goes on by itself
    expect(isResumable(v.status)).toBe(false);
    v = applyRunEvent(v, ev("quota_resumed", { node_id: "a" }));
    expect(v).toMatchObject({ status: "running", resumeAt: undefined });
  });

  it("badge text names the time of day, or just the wait when the time is unknown", () => {
    const at = new Date(2026, 2, 1, 21, 40).toISOString();
    expect(quotaBadge({ ...startView("r1"), status: "waiting_quota", resumeAt: at })).toBe("한도 대기, 재개 예정 21:40");
    expect(quotaBadge({ ...startView("r1"), status: "waiting_quota" })).toBe("한도 대기");
  });

  it("is restored from a run detail after a page reload", () => {
    const v = viewFromDetail({ id: "r1", status: "waiting_quota", resume_at: "2026-03-01T12:10:30Z", paused_reason: "한도" }, 3);
    expect(v).toMatchObject({ status: "waiting_quota", resumeAt: "2026-03-01T12:10:30Z", pausedDetail: "한도" });
    const w = viewFromDetail({ id: "r1", status: "waiting_quota", node_runs: [{ node_id: "a", status: "failed", iteration: 0, retry_reason: "rate_limited", error: "x" }] }, 1);
    expect(w.nodes.a.status).toBe("waiting_quota");
  });
});

describe("waiting for the scheduler and local model size", () => {
  it("marks a node that waits for a slot, then shows the model size when it runs", () => {
    let v = fold([ev("node_waiting", { node_id: "s", iteration: 0, reason: "메모리 예산을 넘어 기다립니다" })]);
    expect(v.nodes.s).toMatchObject({ status: "waiting_resources", note: "메모리 예산을 넘어 기다립니다" });
    v = applyRunEvent(v, ev("node_started", { node_id: "s", iteration: 0, local: true, size_mb: 9500 }));
    expect(v.nodes.s).toMatchObject({ status: "running", sizeMb: 9500, note: undefined });
    v = applyRunEvent(v, ev("node_started", { node_id: "t", iteration: 0, local: false, size_mb: null }));
    expect(v.nodes.t.sizeMb).toBeUndefined(); // a remote model has no size to show
  });
});

describe("formats", () => {
  it("clock time and memory", () => {
    expect(fmtClock(new Date(2026, 0, 5, 9, 5).toISOString())).toBe("09:05");
    expect(fmtClock("nonsense")).toBe("");
    expect(fmtClock(null)).toBe("");
    expect(fmtMb(512)).toBe("512 MB");
    expect(fmtMb(9500)).toBe("9.3 GB");
    expect(fmtMb(14746)).toBe("14 GB");
    expect(fmtMb(null)).toBe("-");
  });
});

const res = (over: Partial<ResourcesOut> = {}): ResourcesOut => ({
  total_mb: 16384, total_source: "manual", budget_ratio: 0.9, budget_mb: 14745, used_mb: 9500, used_source: "ollama_ps", scheduled_mb: 0,
  loaded: [{ name: "qwen3:14b", size_mb: 9500, in_use: true }], active: [], waiting: 0, max_concurrent: 2, probes: [], note: "공유 메모리",
  ...over,
});

describe("the memory gauge", () => {
  it("shows used over budget, green until 80% and red above the budget", () => {
    const g = readGauge(res());
    expect(g.label).toBe("VRAM 9.3 GB / 14 GB");
    expect(g.tone).toBe("ok");
    expect(readGauge(res({ used_mb: 13000 })).tone).toBe("warn");
    expect(readGauge(res({ used_mb: 15000 })).tone).toBe("danger");
    expect(g.title).toContain("설정 화면에서 입력한 총량");
    expect(g.title).toContain("qwen3:14b");
  });

  it("counts what the running calls will need when that is more than what is loaded", () => {
    expect(readGauge(res({ used_mb: 0, scheduled_mb: 6000 })).usedMb).toBe(6000);
  });

  it("copes with no reading at all", () => {
    const g = readGauge(res({ total_mb: null, budget_mb: null, used_mb: null, used_source: "", loaded: [] }));
    expect(g.tone).toBe("muted");
    expect(g.ratio).toBeNull();
    expect(g.title).toContain("총량을 알 수 없음");
  });
});

const settings: Settings = {
  vram_total_mb: 16384, vram_budget_ratio: 0.9, max_concurrent: 2, quota_retry_minutes: 15,
  default_models: { claude_code: "sonnet", ollama: "", mock: "" },
  tutorial_seen: true, backup_keep: 10,
      theme: "system" as const, helper_ai: "" as const, language: "auto" as const,
};

describe("settings form", () => {
  it("round-trips the settings through the text fields", () => {
    const d = draftOf(settings);
    expect(d).toMatchObject({ totalGb: "16", budgetPercent: "90", maxConcurrent: "2", quotaRetryMinutes: "15", claudeModel: "sonnet" });
    const p = parseDraft(d, settings);
    expect(p).toEqual({ ok: true, settings });
  });

  it("converts GB and percent, and keeps the default model of a runner the form does not show", () => {
    const p = parseDraft({ ...draftOf(settings), totalGb: "24.5", budgetPercent: "75", maxConcurrent: "3", ollamaModel: " qwen3:14b " }, settings);
    expect(p.ok && p.settings).toMatchObject({ vram_total_mb: 25088, vram_budget_ratio: 0.75, max_concurrent: 3 });
    expect(p.ok && p.settings.default_models).toEqual({ claude_code: "sonnet", ollama: "qwen3:14b", mock: "" });
  });

  it("says what is wrong instead of sending nonsense", () => {
    const bad = (patch: object) => parseDraft({ ...draftOf(settings), ...patch }, settings);
    expect(bad({ totalGb: "" })).toMatchObject({ ok: false, error: expect.stringContaining("총량") });
    expect(bad({ budgetPercent: "5" })).toMatchObject({ ok: false, error: expect.stringContaining("예산") });
    expect(bad({ budgetPercent: "101" }).ok).toBe(false);
    expect(bad({ maxConcurrent: "0" })).toMatchObject({ ok: false, error: expect.stringContaining("동시 실행") });
    expect(bad({ quotaRetryMinutes: "0" })).toMatchObject({ ok: false, error: expect.stringContaining("재시도") });
  });
});