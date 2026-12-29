import { describe, expect, it } from "vitest";
import { detailLine, needsConnecting, statusLabel } from "./connections";
import type { Connection } from "./convert";

const conn = (over: Partial<Connection>): Connection => ({ id: "x", status: "ok", models: [], keys: [], missing: [], default_path: true, api_login: false, ...over });

describe("connection cards", () => {
  it("says what is wrong in the words of that item", () => {
    expect(statusLabel("claude_code", undefined)).toBe("확인 중");
    expect(statusLabel("claude_code", conn({ status: "missing" }))).toBe("설치 안 됨");
    expect(statusLabel("project", conn({ status: "missing" }))).toBe("폴더 없음");
    expect(statusLabel("ollama", conn({ status: "off" }))).toBe("꺼져 있어요");
  });

  it("shows only the last four characters of a key", () => {
    const c = conn({ keys: [{ provider: "openai", set: true, last4: "9f3a" }, { provider: "gemini", set: false }] });
    expect(detailLine("api_keys", c)).toBe("OpenAI 끝자리 9f3a");
    expect(detailLine("api_keys", conn({ status: "no_key" }))).toBe("저장한 키가 없어요");
  });

  it("sums the models and offers to connect only what is not connected", () => {
    const c = conn({ version: "0.9", models: [{ name: "a", size_gb: 2.6 }, { name: "b", size_gb: 9.3 }] });
    expect(detailLine("ollama", c)).toBe("버전 0.9, 모델 2개, 모두 11.9 GB");
    expect(needsConnecting("ollama", c)).toBe(false);
    expect(needsConnecting("ollama", conn({ status: "no_model" }))).toBe(true);
    expect(needsConnecting("gpu", conn({}))).toBe(false);
  });
});
