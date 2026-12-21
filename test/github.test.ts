import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pullRequestContext } from "../src/github.js";
import { COMMENT_MARKER, renderMarkdown } from "../src/report.js";
import type { MutantResult, RunReport } from "../src/types.js";
import { demoRepo, EXAMPLES } from "./helpers/repo.js";

const run = promisify(execFile);
const ROOT = path.resolve(import.meta.dirname, "..");

function mutant(id: number, status: MutantResult["status"], extra: Partial<MutantResult> = {}): MutantResult {
  return {
    id,
    status,
    risk: 3,
    file: "src/a.ts",
    line: 10 + id,
    original: "if (a >= 1) {",
    mutated: "if (a > 1) {",
    title: `bug ${id}`,
    story: "In production, <b>things</b> break.",
    kind: "logic",
    ...extra,
  };
}

const report = (results: MutantResult[]): RunReport => ({
  base: "origin/main",
  model: "claude-haiku-5-5",
  provider: "anthropic",
  results,
  usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.003 },
  durationMs: 95_000,
  cached: false,
  testCommand: "vitest run test/a.test.ts",
});

describe("renderMarkdown", () => {
  it("leads with up to 3 missed bugs and folds the rest away", () => {
    const md = renderMarkdown(
      report([
        mutant(1, "missed", { kind: "requirement" }),
        mutant(2, "missed"),
        mutant(3, "missed"),
        mutant(4, "missed"),
        mutant(5, "caught"),
        mutant(6, "invalid", { reason: "doesn't parse" }),
      ]),
      { limit: 3, link: (m) => `https://x/blob/sha/${m.file}#L${m.line}` },
    );
    expect(md.startsWith(COMMENT_MARKER)).toBe(true);
    expect(md).toContain("### 🪲 plantbug: your tests caught 1 of 5 planted bugs");
    expect(md).toContain("**Missed 1: bug 1** ([src/a.ts:11](https://x/blob/sha/src/a.ts#L11))");
    expect(md).toContain("```diff\n- if (a >= 1) {\n+ if (a > 1) {\n```");
    expect(md).toContain("_breaks a stated requirement_");
    expect(md).toContain("<details><summary>1 more missed</summary>");
    expect(md).toContain("- ✅ caught: bug 5");
    expect(md).toContain("skipped: doesn't parse");
    expect(md).toContain("&lt;b&gt;things&lt;/b&gt;");
    expect(md).toContain("5 bugs planted · 1m 35s · $0.0030 · claude-haiku-5-5");
  });

  it("uses a longer fence when the code contains backticks", () => {
    const md = renderMarkdown(report([mutant(1, "missed", { original: "x = ```", mutated: "x = ``" })]), { limit: 3 });
    expect(md).toContain("````diff");
  });

  it("says so when every bug was caught", () => {
    expect(renderMarkdown(report([mutant(1, "caught")]), { limit: 3 })).toContain("caught all 1 planted bugs");
  });
});

describe("pullRequestContext", () => {
  it("reads the pull request from the Actions event", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "plantbug-event-"));
    const eventPath = path.join(dir, "event.json");
    writeFileSync(
      eventPath,
      JSON.stringify({
        pull_request: {
          number: 7,
          title: "Add refunds",
          body: null,
          base: { ref: "main", repo: { full_name: "o/r" } },
          head: { sha: "abc", repo: { full_name: "someone/r" } },
        },
      }),
    );
    const ctx = await pullRequestContext({ GITHUB_EVENT_PATH: eventPath, GITHUB_REPOSITORY: "o/r" });
    expect(ctx).toMatchObject({ owner: "o", repo: "r", number: 7, body: "", baseRef: "main", fromFork: true });
    expect(await pullRequestContext({})).toBeUndefined();
  });
});

describe("plantbug check --comment", () => {
  const requests: { method: string; url: string; body?: any }[] = [];
  let existing: { id: number; body: string; html_url: string }[] = [];
  let apiUrl = "";
  const server = createServer(async (req: IncomingMessage, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    requests.push({ method: req.method!, url: req.url!, body });
    res.setHeader("content-type", "application/json");
    if (req.method === "GET") return res.end(JSON.stringify(existing));
    res.end(JSON.stringify({ html_url: "https://github.com/o/r/pull/7#issuecomment-1" }));
  });

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  async function runInActions() {
    const dir = demoRepo("demo-ts");
    const events = mkdtempSync(path.join(tmpdir(), "plantbug-gh-"));
    const eventPath = path.join(events, "event.json");
    writeFileSync(
      eventPath,
      JSON.stringify({
        pull_request: {
          number: 7,
          title: "Add discount codes",
          body: readFileSync(path.join(EXAMPLES, "demo-ts/PR.md"), "utf8"),
          base: { ref: "main", repo: { full_name: "o/r" } },
          head: { sha: "abc123", repo: { full_name: "o/r" } },
        },
      }),
    );
    const outputs = path.join(events, "out");
    const summary = path.join(events, "summary");
    // The Action checks out with an origin remote; point origin/main at the base.
    await run("git", ["update-ref", "refs/remotes/origin/main", "main"], { cwd: dir });
    await run(
      "node",
      [path.join(ROOT, "node_modules/.bin/tsx"), path.join(ROOT, "src/cli.ts"), "check", "--comment", "--mutants", path.join(EXAMPLES, "demo-ts/mutants.json")],
      {
        cwd: dir,
        env: {
          ...process.env,
          GITHUB_EVENT_PATH: eventPath,
          GITHUB_REPOSITORY: "o/r",
          GITHUB_API_URL: apiUrl,
          GITHUB_TOKEN: "t",
          GITHUB_OUTPUT: outputs,
          GITHUB_STEP_SUMMARY: summary,
        },
      },
    );
    return { outputs: readFileSync(outputs, "utf8"), summary: readFileSync(summary, "utf8") };
  }

  it("posts one comment, then updates it on the next run", async () => {
    const first = await runInActions();
    expect(first.outputs).toBe("score=25\n");
    expect(first.summary).toContain("your tests caught 1 of 4 planted bugs");
    const post = requests.find((r) => r.method === "POST");
    expect(post?.url).toBe("/repos/o/r/issues/7/comments");
    expect(post?.body.body).toContain("https://github.com/o/r/blob/abc123/src/discount.ts#L");
    expect(post?.body.body).toContain("Prompt to hand these to your coding agent");

    requests.length = 0;
    existing = [{ id: 99, body: `${COMMENT_MARKER}\nold`, html_url: "x" }];
    await runInActions();
    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      "GET /repos/o/r/issues/7/comments?per_page=100&page=1",
      "PATCH /repos/o/r/issues/comments/99",
    ]);
  });
});
