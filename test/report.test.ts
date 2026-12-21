import { describe, expect, it } from "vitest";
import { renderText, summarize } from "../src/report.js";
import type { MutantResult, RunReport } from "../src/types.js";

function m(id: number, status: MutantResult["status"], risk = 3): MutantResult {
  return {
    id,
    status,
    risk,
    file: "src/a.ts",
    line: id,
    original: "a >= 1",
    mutated: "a > 1",
    title: `bug ${id}`,
    story: "In production, things break.",
    kind: "logic",
  };
}

const report = (results: MutantResult[]): RunReport => ({
  base: "main",
  model: "file",
  provider: "file",
  results,
  usage: { inputTokens: 0, outputTokens: 0, costUsd: 0.0123 },
  durationMs: 61_000,
  cached: false,
  testCommand: "vitest run",
});

describe("report", () => {
  it("counts timeouts as caught and leaves invalid and equivalent bugs out of the score", () => {
    const s = summarize(report([m(1, "caught"), m(2, "timeout"), m(3, "missed"), m(4, "invalid"), m(5, "equivalent")]));
    expect(s).toMatchObject({ planted: 3, caught: 2, invalid: 1, equivalent: 1, score: 67 });
  });

  it("shows at most 3 missed bugs, riskiest first", () => {
    const text = renderText(report([m(1, "missed", 1), m(2, "missed", 5), m(3, "missed", 3), m(4, "missed", 4)]), {
      limit: 3,
      color: false,
    });
    expect(text).toContain("your tests caught 0 of 4 planted bugs");
    expect(text.indexOf("bug 2")).toBeLessThan(text.indexOf("bug 4"));
    expect(text).not.toContain("bug 1");
    expect(text).toContain("1 more missed");
    expect(text).toContain("- a >= 1\n+ a > 1");
    expect(text).toContain("1m 1s · $0.01");
  });
});
