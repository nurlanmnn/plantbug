import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=plantbug", "-c", "user.email=plantbug@example.com", ...args], { cwd, stdio: "pipe" });
}

/**
 * Build a git repo from an example: `before/` committed on main, then `after/`
 * committed on a feature branch, which is what plantbug checks.
 */
export function demoRepo(example: "demo-ts" | "demo-py"): string {
  const dir = mkdtempSync(path.join(tmpdir(), `plantbug-${example}-`));
  const src = path.join(ROOT, "examples", example);
  git(dir, "init", "-q", "-b", "main");
  cpSync(path.join(src, "before"), dir, { recursive: true });
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "initial");
  git(dir, "checkout", "-q", "-b", "feature");
  cpSync(path.join(src, "after"), dir, { recursive: true });
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "Add the feature");
  if (example === "demo-ts") {
    // The demo needs vitest; reuse ours. Untracked and ignored by nobody, so add an exclude.
    symlinkSync(path.join(ROOT, "node_modules"), path.join(dir, "node_modules"), "dir");
    execFileSync("sh", ["-c", "echo node_modules >> .git/info/exclude"], { cwd: dir });
  }
  return dir;
}

export const EXAMPLES = path.join(ROOT, "examples");
