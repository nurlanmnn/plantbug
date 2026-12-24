import { spawn } from "node:child_process";

export interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export interface ExecOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  input?: string;
  shell?: boolean;
  /** Bytes of stdout and stderr to keep; the rest is dropped. Default 1 MB, enough for a test runner's log. */
  maxOutput?: number;
}

const MAX_OUTPUT = 1_000_000;

/** Run a command and collect its output. Never throws on a non-zero exit. */
export function exec(cmd: string, args: string[], opts: ExecOptions): Promise<ExecResult> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      shell: opts.shell ?? false,
      // Own process group, so a timeout can kill the whole test runner tree.
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"],
    });
    const maxOutput = opts.maxOutput ?? MAX_OUTPUT;
    const stdout = collector(maxOutput);
    const stderr = collector(maxOutput);
    let timedOut = false;
    child.stdout.on("data", stdout.add);
    child.stderr.on("data", stderr.add);
    let timer: NodeJS.Timeout | undefined;
    if (opts.timeoutMs) {
      timer = setTimeout(() => {
        timedOut = true;
        killTree(child.pid);
      }, opts.timeoutMs);
    }
    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      try {
        resolve({ code, stdout: stdout.text(), stderr: stderr.text(), timedOut, durationMs: Date.now() - started });
      } catch (err) {
        reject(err); // more output than fits in one string
      }
    });
    if (opts.input !== undefined) child.stdin.end(opts.input);
    else child.stdin.end();
  });
}

/** Joins the chunks before decoding, so a character split across two chunks survives. */
function collector(max: number): { add(d: Buffer): void; text(): string } {
  const chunks: Buffer[] = [];
  let size = 0;
  return {
    add(d) {
      if (size >= max) return;
      chunks.push(d);
      size += d.length;
    },
    text: () => Buffer.concat(chunks).toString(),
  };
}

function killTree(pid: number | undefined): void {
  if (!pid) return;
  try {
    if (process.platform === "win32") process.kill(pid, "SIGKILL");
    else process.kill(-pid, "SIGKILL");
  } catch {
    // already gone
  }
}

/**
 * Run git and return all of stdout, throwing with stderr on failure. The output is
 * never cut: a diff or file list with its end missing would silently hide changed files.
 */
export async function git(args: string[], cwd: string): Promise<string> {
  const r = await exec("git", args, { cwd, maxOutput: Infinity });
  if (r.code !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${r.stderr.trim() || r.stdout.trim()}`);
  }
  return r.stdout;
}
