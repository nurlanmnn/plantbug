import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { check } from "./engine.js";
import { createProvider } from "./llm/index.js";
import type { MutantPlan, RunReport } from "./types.js";

/**
 * A tiny shop where an agent added discount codes with a test that passes but proves
 * little. Plain JavaScript on Node's own test runner, so there's nothing to install.
 */
const BEFORE: Record<string, string> = {
  "package.json": `{ "name": "plantbug-demo", "private": true, "type": "module" }\n`,
  "src/cart.js": `export function subtotal(items) {
  return items.reduce((sum, item) => sum + item.price * item.quantity, 0);
}
`,
};

const AFTER: Record<string, string> = {
  "src/discount.js": `import { subtotal } from "./cart.js";

/** SAVE10 takes 10% off orders of $50 or more. Any other code is rejected. */
export function applyDiscount(items, code) {
  const total = subtotal(items);
  if (code !== "SAVE10") {
    throw new Error("Unknown discount code: " + code);
  }
  if (total >= 50) {
    return Math.round(total * 0.9 * 100) / 100;
  }
  return total;
}
`,
  "test/discount.test.js": `import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDiscount } from "../src/discount.js";

test("takes 10% off with SAVE10", () => {
  assert.equal(applyDiscount([{ price: 40, quantity: 3 }], "SAVE10"), 108);
});

test("leaves small orders alone", () => {
  assert.equal(applyDiscount([{ price: 10, quantity: 2 }], "SAVE10"), 20);
});
`,
};

const PLAN: MutantPlan = {
  mutants: [
    {
      file: "src/discount.js",
      original: `    throw new Error("Unknown discount code: " + code);`,
      mutated: `    return total;`,
      title: "unknown codes silently accepted",
      story: "In production, a mistyped or expired code would be accepted with no error.",
      kind: "requirement",
      risk: 4,
    },
    {
      file: "src/discount.js",
      original: `  if (total >= 50) {`,
      mutated: `  if (total > 50) {`,
      title: "$50 orders lose the discount",
      story: "In production, a customer spending exactly $50 would not get the 10% off they were promised.",
      kind: "requirement",
      risk: 3,
    },
    {
      file: "src/discount.js",
      original: `    return Math.round(total * 0.9 * 100) / 100;`,
      mutated: `    return Math.round(total * 0.8 * 100) / 100;`,
      title: "discount doubled to 20%",
      story: "In production, every SAVE10 order would get twice the discount.",
      kind: "logic",
      risk: 5,
    },
  ],
};

/** Run a real check on the demo shop in a temp folder, with prepared bugs instead of a model. */
export async function runDemo(): Promise<RunReport> {
  const tmp = await mkdtemp(path.join(tmpdir(), "plantbug-demo-"));
  try {
    const repo = path.join(tmp, "shop");
    await mkdir(repo);
    const git = (...args: string[]) => void execFileSync("git", args, { cwd: repo, stdio: "pipe" });
    const commit = async (files: Record<string, string>, message: string) => {
      for (const [name, content] of Object.entries(files)) {
        await mkdir(path.dirname(path.join(repo, name)), { recursive: true });
        await writeFile(path.join(repo, name), content);
      }
      git("add", "-A");
      git("commit", "-q", "-m", message);
    };
    git("init", "-q");
    // Don't depend on the user's git identity, commit signing or hooks.
    git("config", "user.name", "plantbug demo");
    git("config", "user.email", "demo@example.com");
    git("config", "commit.gpgsign", "false");
    git("config", "core.hooksPath", path.join(tmp, "no-hooks"));
    git("checkout", "-q", "-b", "main");
    await commit(BEFORE, "A small shop");
    git("checkout", "-q", "-b", "feature");
    await commit(AFTER, "Add discount codes");

    const mutantsFile = path.join(tmp, "mutants.json");
    await writeFile(mutantsFile, JSON.stringify(PLAN));
    return await check({
      cwd: repo,
      base: "main",
      count: PLAN.mutants.length,
      provider: createProvider({ mutantsFile }),
      testCommand: "node --test {files}",
      timeoutMs: 60_000,
      judge: false,
      cache: false,
    });
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
