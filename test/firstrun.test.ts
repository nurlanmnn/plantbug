import { rmSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runDemo } from "../src/demo.js";
import { check } from "../src/engine.js";
import { demoRepo } from "./helpers/repo.js";

describe("first run", () => {
  it("runs the built-in demo", async () => {
    expect(Object.fromEntries((await runDemo()).results.map((r) => [r.title, r.status]))).toEqual({
      "unknown codes silently accepted": "missed",
      "$50 orders lose the discount": "missed",
      "discount doubled to 20%": "caught",
    });
  });

  it("doesn't call the model when there's no way to run the tests", async () => {
    const dir = demoRepo("demo-ts");
    rmSync(path.join(dir, "node_modules")); // a symlink
    let called = false;
    const provider = {
      name: "fake",
      model: "fake",
      generate: async () => {
        called = true;
        throw new Error("unexpected model call");
      },
    };
    await expect(
      check({ cwd: dir, base: "main", count: 8, provider, timeoutMs: 120_000, judge: false, cache: false }),
    ).rejects.toThrow(/Couldn't find vitest or jest/);
    expect(called).toBe(false);
  });
});
