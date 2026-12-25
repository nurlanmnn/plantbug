import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { check } from "../src/engine.js";
import { createProvider } from "../src/llm/index.js";
import { demoRepo, EXAMPLES } from "./helpers/repo.js";

function statuses(results: { title: string; status: string }[]) {
  return Object.fromEntries(results.map((r) => [r.title, r.status]));
}

function status(dir: string): string {
  return execFileSync("git", ["status", "--porcelain"], { cwd: dir }).toString();
}

describe("check, end to end", () => {
  it("finds the bugs a weak TypeScript test misses", async () => {
    const dir = demoRepo("demo-ts");
    const before = status(dir);
    const report = await check({
      cwd: dir,
      base: "main",
      description: readFileSync(path.join(EXAMPLES, "demo-ts/PR.md"), "utf8"),
      count: 8,
      provider: createProvider({ mutantsFile: path.join(EXAMPLES, "demo-ts/mutants.json") }),
      timeoutMs: 120_000,
      judge: true,
      cache: false,
    });
    expect(statuses(report.results)).toEqual({
      "$50 orders lose the discount": "missed",
      "unknown codes silently accepted": "missed",
      "discount doubled to 20%": "caught",
      "FREESHIP also takes 10% off": "missed",
      "comment-only change": "equivalent",
      "broken syntax": "invalid",
      "quantity ignored": "invalid",
    });
    expect(report.results.find((r) => r.title === "quantity ignored")?.reason).toBe("not a changed source file");
    expect(report.testCommand).toContain("test/discount.test.ts");
    // The user's checkout is untouched and no worktrees are left behind.
    expect(status(dir)).toBe(before);
    expect(execFileSync("git", ["worktree", "list"], { cwd: dir }).toString().trim().split("\n")).toHaveLength(1);
  });

  it("still finds the source files behind a diff of several megabytes", async () => {
    const dir = demoRepo("demo-ts");
    // Sorts before src/, so the source files come last in the diff.
    writeFileSync(path.join(dir, "data.txt"), "a line of fixture data\n".repeat(100_000));
    execFileSync("git", ["add", "data.txt"], { cwd: dir });
    let prompt = "";
    const report = await check({
      cwd: dir,
      base: "main",
      count: 8,
      provider: {
        name: "file",
        model: "fake",
        async generate(req) {
          prompt = req.prompt;
          return { data: req.schema.parse({ mutants: [] }), usage: { inputTokens: 0, outputTokens: 0 } };
        },
      },
      timeoutMs: 120_000,
      judge: false,
      cache: false,
    });
    expect(report.results).toEqual([]);
    expect(prompt).toContain("## src/discount.ts");
    expect(prompt).toContain("+++ b/src/discount.ts");
    // The fixture itself isn't worth sending to the model.
    expect(prompt).not.toContain("a line of fixture data");
  });

  it("finds the bugs a weak pytest test misses", async () => {
    const dir = demoRepo("demo-py");
    const report = await check({
      cwd: dir,
      base: "main",
      count: 3,
      provider: createProvider({ mutantsFile: path.join(EXAMPLES, "demo-py/mutants.json") }),
      timeoutMs: 120_000,
      judge: true,
      cache: false,
    });
    expect(statuses(report.results)).toEqual({
      "admin check skipped": "missed",
      "refund can exceed the order": "missed",
      "refund halved": "caught",
    });
  });

  it("refuses to run when the tests already fail", async () => {
    const dir = demoRepo("demo-py");
    execFileSync("sh", ["-c", "echo 'def test_broken():\n    assert False' > tests/test_broken.py && git add -A && git -c user.name=t -c user.email=t@t commit -qm broken"], { cwd: dir });
    await expect(
      check({
        cwd: dir,
        base: "main",
        count: 3,
        provider: createProvider({ mutantsFile: path.join(EXAMPLES, "demo-py/mutants.json") }),
        timeoutMs: 120_000,
        judge: false,
        cache: false,
      }),
    ).rejects.toThrow(/tests fail before any bug is planted/);
  });

  it("includes uncommitted edits and untracked test files", async () => {
    const dir = demoRepo("demo-py");
    // A new, untracked test that covers the admin check.
    execFileSync(
      "sh",
      ["-c", `cat > tests/test_admin.py <<'PY'
import pytest
from shop.accounts import User
from shop.refunds import refund, RefundError

def test_non_admin_cannot_refund():
    with pytest.raises(RefundError):
        refund(User("bo"), 100.0, 10.0)
PY`],
      { cwd: dir },
    );
    const report = await check({
      cwd: dir,
      base: "main",
      count: 3,
      provider: createProvider({ mutantsFile: path.join(EXAMPLES, "demo-py/mutants.json") }),
      timeoutMs: 120_000,
      judge: false,
      cache: false,
    });
    expect(statuses(report.results)["admin check skipped"]).toBe("caught");
  });
});
