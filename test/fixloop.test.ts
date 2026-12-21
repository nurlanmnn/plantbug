import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { check } from "../src/engine.js";
import { createProvider } from "../src/llm/index.js";
import type { Provider } from "../src/llm/provider.js";
import { fixPrompt } from "../src/report.js";
import { demoRepo, EXAMPLES } from "./helpers/repo.js";

function counting(inner: Provider): Provider & { calls: number } {
  const p = {
    ...inner,
    calls: 0,
    generate: ((req) => {
      p.calls++;
      return inner.generate(req);
    }) as Provider["generate"],
  };
  return p;
}

describe("the fix loop", () => {
  it("re-plants the same bugs after tests are added, and the new tests catch them", async () => {
    const dir = demoRepo("demo-ts");
    const provider = counting(createProvider({ mutantsFile: path.join(EXAMPLES, "demo-ts/mutants.json") }));
    const opts = { cwd: dir, base: "main", count: 8, provider, timeoutMs: 120_000, judge: false, cache: true };

    const first = await check(opts);
    expect(first.cached).toBe(false);
    const prompt = fixPrompt(first)!;
    expect(prompt).toContain("the tests missed 3 of them");
    expect(prompt).toContain("Do not change any source file");
    expect(prompt).toContain("if (total > 50) {");

    // What an agent would add: tests for the boundary and the unknown code.
    writeFileSync(
      path.join(dir, "test/discount-gaps.test.ts"),
      `import { expect, it } from "vitest";
import { applyDiscount, UnknownCodeError } from "../src/discount.js";

it("gives SAVE10 at exactly $50", () => {
  expect(applyDiscount([{ price: 50, quantity: 1 }], "SAVE10")).toBe(45);
});

it("rejects unknown codes", () => {
  expect(() => applyDiscount([{ price: 50, quantity: 1 }], "NOPE")).toThrow(UnknownCodeError);
});
`,
    );

    const second = await check(opts);
    expect(second.cached).toBe(true);
    expect(provider.calls).toBe(1);
    const missed = second.results.filter((r) => r.status === "missed").map((r) => r.title);
    expect(missed).toEqual(["FREESHIP also takes 10% off"]);
  });
});
