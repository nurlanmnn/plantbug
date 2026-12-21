import { readFile } from "node:fs/promises";
import path from "node:path";
import { exec, type ExecResult } from "./exec.js";
import { exists } from "./git.js";
import type { Language } from "./testmap.js";

export interface TestRunner {
  /** Human-readable form, shown in the report. */
  describe(files: string[]): string;
  run(dir: string, files: string[], timeoutMs: number): Promise<ExecResult>;
}

function shellQuote(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Make the sandbox's copy of the code win over editable installs that point at the original checkout. */
/**
 * Secrets plantbug itself uses. The code under test (possibly from a PR) never
 * needs them, so they're removed from the test environment.
 */
const PRIVATE_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "GITHUB_TOKEN", "GH_TOKEN"];

export function sandboxEnv(dir: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const extra = [dir, path.join(dir, "src")];
  const existing = base.PYTHONPATH ? [base.PYTHONPATH] : [];
  const env = { ...base };
  for (const key of PRIVATE_ENV) delete env[key];
  return {
    ...env,
    PYTHONPATH: [...extra, ...existing].join(path.delimiter),
    PYTHONDONTWRITEBYTECODE: "1",
    CI: process.env.CI ?? "1",
    FORCE_COLOR: "0",
    NO_COLOR: "1",
  };
}

/** A user-supplied shell command. `{files}` is replaced by the test files to run, if present. */
export function customRunner(command: string): TestRunner {
  const render = (files: string[]) =>
    command.includes("{files}") ? command.replace("{files}", files.map(shellQuote).join(" ")) : command;
  return {
    describe: render,
    run: (dir, files, timeoutMs) =>
      exec(render(files), [], { cwd: dir, shell: true, timeoutMs, env: sandboxEnv(dir) }),
  };
}

function binRunner(display: string, bin: string, baseArgs: string[]): TestRunner {
  return {
    describe: (files) => [display, ...baseArgs, ...files].join(" "),
    run: (dir, files, timeoutMs) =>
      exec(path.join(dir, bin), [...baseArgs, ...files], { cwd: dir, timeoutMs, env: sandboxEnv(dir) }),
  };
}

async function pythonBin(root: string): Promise<string> {
  for (const venv of [".venv", "venv"]) {
    const p = path.join(root, venv, "bin", "python");
    if (await exists(p)) return p;
  }
  return "python3";
}

/** Work out how to run this repo's tests for one language. */
export async function detectRunner(root: string, lang: Language): Promise<TestRunner | undefined> {
  if (lang === "ts") {
    const pkgPath = path.join(root, "package.json");
    if (!(await exists(pkgPath))) return undefined;
    const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    if (deps.vitest && (await exists(path.join(root, "node_modules/.bin/vitest")))) {
      return binRunner("vitest", "node_modules/.bin/vitest", ["run", "--reporter=dot"]);
    }
    if (deps.jest && (await exists(path.join(root, "node_modules/.bin/jest")))) {
      return binRunner("jest", "node_modules/.bin/jest", ["--silent"]);
    }
    return undefined;
  }
  if (lang === "py") {
    const python = await pythonBin(root);
    return {
      describe: (files) => ["pytest", "-x", "-q", ...files].join(" "),
      run: (dir, files, timeoutMs) =>
        exec(python, ["-m", "pytest", "-x", "-q", "-p", "no:cacheprovider", ...files], {
          cwd: dir,
          timeoutMs,
          env: sandboxEnv(dir),
        }),
    };
  }
  return undefined;
}

/** Last lines of a failed run, for error messages. */
export function tail(r: ExecResult, lines = 15): string {
  return `${r.stdout}\n${r.stderr}`.trim().split("\n").slice(-lines).join("\n");
}
