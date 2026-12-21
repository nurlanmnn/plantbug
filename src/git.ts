import { cp, mkdtemp, rm, symlink, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { exec, git } from "./exec.js";
import type { ChangedFile, LineRange } from "./types.js";

export async function repoRoot(cwd: string): Promise<string> {
  return (await git(["rev-parse", "--show-toplevel"], cwd)).trim();
}

/** Pick a base ref when the user didn't pass one. */
export async function defaultBase(root: string): Promise<string> {
  for (const ref of ["origin/main", "origin/master", "main", "master"]) {
    const r = await exec("git", ["rev-parse", "--verify", "--quiet", ref], { cwd: root });
    if (r.code === 0) return ref;
  }
  throw new Error("Couldn't find main or master. Pass the base branch with --diff <ref>.");
}

export async function mergeBase(root: string, base: string): Promise<string> {
  return (await git(["merge-base", base, "HEAD"], root)).trim();
}

/**
 * The diff from the merge base to the working tree, so uncommitted edits count.
 * `unified` is the number of context lines.
 */
export async function diffText(root: string, baseSha: string, unified: number, paths: string[] = []): Promise<string> {
  const args = ["diff", `--unified=${unified}`, "--no-color", "--no-ext-diff", "--find-renames", baseSha];
  return git(paths.length ? [...args, "--", ...paths] : args, root);
}

/** Parse a `git diff --unified=0` into the changed line ranges of each file's new version. */
export function parseDiff(diff: string): ChangedFile[] {
  const files: ChangedFile[] = [];
  let current: ChangedFile | undefined;
  let pendingNew = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      current = undefined;
      pendingNew = false;
      continue;
    }
    if (line.startsWith("new file mode")) {
      pendingNew = true;
      continue;
    }
    if (line.startsWith("+++ ")) {
      const target = line.slice(4).trim();
      if (target === "/dev/null") {
        current = undefined; // deleted file
      } else {
        current = { path: stripPrefix(target), ranges: [], isNew: pendingNew };
        files.push(current);
      }
      pendingNew = false;
      continue;
    }
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (m && current) {
      const start = Number(m[1]);
      const count = m[2] === undefined ? 1 : Number(m[2]);
      if (count > 0) current.ranges.push({ start, end: start + count - 1 });
    }
  }
  return files.filter((f) => f.ranges.length > 0);
}

function stripPrefix(p: string): string {
  const unquoted = p.startsWith('"') && p.endsWith('"') ? p.slice(1, -1) : p;
  return unquoted.replace(/^b\//, "");
}

export function inRanges(line: number, ranges: LineRange[]): boolean {
  return ranges.some((r) => line >= r.start && line <= r.end);
}

export async function untrackedFiles(root: string): Promise<string[]> {
  const out = await git(["ls-files", "--others", "--exclude-standard", "-z"], root);
  return out.split("\0").filter(Boolean);
}

export async function trackedFiles(root: string): Promise<string[]> {
  const out = await git(["ls-files", "-z"], root);
  return out.split("\0").filter(Boolean);
}

/** Directories holding installed dependencies, linked into each sandbox instead of copied. */
const DEPENDENCY_DIRS = ["node_modules", ".venv", "venv"];

export interface Sandbox {
  dir: string;
  dispose(): Promise<void>;
}

/**
 * A throwaway copy of the working tree: a detached git worktree at a snapshot of
 * the current tracked changes, plus untracked files, plus links to installed
 * dependencies. Mutants are applied here so the user's checkout is never touched.
 */
export async function createSandbox(root: string, snapshot: string, untracked: string[]): Promise<Sandbox> {
  const parent = await mkdtemp(path.join(tmpdir(), "plantbug-"));
  const dir = path.join(parent, "wt");
  await git(["worktree", "add", "--detach", "--quiet", dir, snapshot], root);
  for (const rel of untracked) {
    if (DEPENDENCY_DIRS.some((d) => rel === d || rel.startsWith(`${d}/`))) continue;
    await cp(path.join(root, rel), path.join(dir, rel), { recursive: true, force: true }).catch(() => undefined);
  }
  for (const dep of DEPENDENCY_DIRS) {
    const src = path.join(root, dep);
    if (await exists(src)) {
      await symlink(src, path.join(dir, dep), "dir").catch(() => undefined);
    }
  }
  return {
    dir,
    async dispose() {
      await exec("git", ["worktree", "remove", "--force", dir], { cwd: root });
      await rm(parent, { recursive: true, force: true });
      await exec("git", ["worktree", "prune"], { cwd: root });
    },
  };
}

/**
 * A commit object holding the working tree's tracked changes, without touching
 * the index, stash list or files. Falls back to HEAD when nothing is uncommitted.
 */
export async function snapshotCommit(root: string): Promise<string> {
  const sha = (await git(["stash", "create"], root)).trim();
  return sha || (await git(["rev-parse", "HEAD"], root)).trim();
}

export async function commitMessages(root: string, baseSha: string): Promise<string> {
  const r = await exec("git", ["log", "--format=%s%n%n%b", `${baseSha}..HEAD`], { cwd: root });
  return r.code === 0 ? r.stdout.trim() : "";
}

export async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}
