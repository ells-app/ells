import { describe, expect, it } from "vitest";
import { armLabel, chartExtent, ciLabel, costText, rowVerdict, scoreText } from "./ablation";
import type { AblationRow, PairedOut } from "./convert";
import { apiToFlow, flowToApi } from "./convert";

const paired = (over: Partial<PairedOut> = {}): PairedOut => ({
  n: 10, mean_a: 70, mean_b: 70, mean_diff: 0, ci_low: -1, ci_high: 1, cohens_d: 0, verdict: "no_difference",
  sample_level: "weak", sample_note: "", rel_diff: 0, ci_level: 0.975, ...over,
});
const row = (over: Partial<AblationRow> = {}): AblationRow => ({ node_id: "n", label: "n", skipped: "", candidate: false, ...over });

describe("ablation display rules", () => {
  it("writes the corrected interval level without noise", () => {
    expect(ciLabel(0.95)).toBe("95%");
    expect(ciLabel(0.975)).toBe("97.5%");
    expect(ciLabel(0.99)).toBe("99%");
  });

  it("shows the cost change with a real minus sign", () => {
    expect(costText(-0.43)).toBe("−43%");
    expect(costText(0.1)).toBe("+10%");
    expect(costText(null)).toBe("-");
  });

  it("shows the score change with half the interval as the error", () => {
    expect(scoreText(paired({ mean_diff: -10, ci_low: -12, ci_high: -8 }))).toBe("−10.0 ± 2.0");
    expect(scoreText(null)).toBe("-");
  });

  it("calls a node a removal candidate, a contributor, or skipped", () => {
    expect(rowVerdict(row({ candidate: true, confirm: paired() })).label).toBe("제거 후보");
    expect(rowVerdict(row({ skipped: "분기·합류" })).label).toBe("건너뜀");
    const hurt = rowVerdict(row({ confirm: paired({ mean_diff: -10, ci_low: -12, ci_high: -8, verdict: "different" }) }));
    expect(hurt.tone).toBe("danger");
    expect(rowVerdict(row({ confirm: paired() })).label).toBe("점수 차이 없음");
    expect(rowVerdict(row({ confirm: paired({ verdict: "insufficient" }) })).tone).toBe("warn");
  });

  it("scales every row of the chart by the widest interval, symmetric around zero", () => {
    const rows = [row({ confirm: paired({ mean_diff: -10, ci_low: -12, ci_high: -8 }) }), row({ confirm: paired() })];
    expect(chartExtent(rows)).toBeCloseTo(14.4);
    expect(chartExtent([row({ skipped: "x" })])).toBe(1);
  });

  it("names the arms of an ablation run", () => {
    expect(armLabel("a")).toBe("기준");
    expect(armLabel("x:polish")).toBe("−polish");
  });
});

describe("the removable flag", () => {
  it("survives a round trip through the canvas and is not saved when unset", () => {
    const api = {
      name: "g",
      nodes: [
        { id: "a", type: "session", label: "a", position: { x: 0, y: 0 }, config: {}, removable: true },
        { id: "b", type: "session", label: "b", position: { x: 0, y: 0 }, config: {} },
      ],
      edges: [],
    } as never;
    const { nodes } = apiToFlow(api);
    expect(nodes[0].data.removable).toBe(true);
    expect(nodes[1].data.removable).toBeUndefined();
    const back = flowToApi("g", nodes, []);
    expect((back.nodes![0] as { removable?: boolean }).removable).toBe(true);
    expect("removable" in back.nodes![1]).toBe(false);
  });
});