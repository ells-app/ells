import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { experimentHref, OLD_ADDRESSES, runHref } from "./routes";

const SRC = path.resolve(__dirname, "..");

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return sources(full);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [full] : [];
  });

describe("record addresses", () => {
  it("carries the id as a query value", () => {
    expect(runHref("r_1")).toBe("/runs/view?id=r_1");
    expect(experimentHref("x 1")).toBe("/experiments/view?id=x%201");
  });

  it("sends old addresses on without catching the pages themselves", () => {
    const [runs, experiments] = OLD_ADDRESSES.map((r) => new RegExp(`^${r.source.replace(/:id(\(.*\))$/, "$1")}$`));
    expect(runs.test("/runs/r_abc123")).toBe(true);
    expect(experiments.test("/experiments/x_abc123")).toBe(true);
    for (const page of ["/runs", "/runs/view", "/runs/view.txt"]) expect(runs.test(page)).toBe(false);
    for (const page of ["/experiments/new", "/experiments/view"]) expect(experiments.test(page)).toBe(false);
  });

  it("is the only place that builds a record address", () => {
    const old = /(href=|push\(|replace\(|assign\()[^\n]*[`"']\/(runs|experiments)\/(?!view|new)/;
    const found = sources(SRC).filter((f) => !f.endsWith("routes.ts") && old.test(readFileSync(f, "utf8")));
    expect(found).toEqual([]);
  });
});
