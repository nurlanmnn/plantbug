#!/usr/bin/env node
import { appendFile, readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { runDemo } from "./demo.js";
import { check, CheckError } from "./engine.js";
import { createProvider, type ProviderName } from "./llm/index.js";
import { lineLink, prDescription, pullRequestContext, upsertComment } from "./github.js";
import { fixPrompt, renderDetails, renderMarkdown, renderText, summarize } from "./report.js";

const HELP = `plantbug: plant realistic bugs in your changed code and see which ones your tests miss.

Usage:
  plantbug check [options]   Check the tests on your current branch
  plantbug demo              See it work on a tiny sample project, no API key needed

Options:
  --diff <ref>            Base branch or commit to compare against (default: origin/main, main, ...)
  --description <text>    What the change is supposed to do (default: commit messages since the base)
  --description-file <f>  Read the description from a file, e.g. the PR body
  --count <n>             How many bugs to plant (default: 8)
  --provider <name>       anthropic, openai, ollama or file (default: anthropic, or openai if only
                          OPENAI_API_KEY is set)
  --model <id>            Model to use (defaults: claude-haiku-5-5 for anthropic, gpt-6-luna for openai)
  --base-url <url>        Base URL for openai or ollama compatible servers
  --mutants <file.json>   Use a prepared plan instead of calling a model (implies --provider file)
  --test-command <cmd>    How to run tests. {files} is replaced by the relevant test files.
  --timeout <seconds>     Longest a single test run may take (default: 300)
  --jobs <n>              How many bugs to test at once (default: up to 4)
  --all                   Show every missed bug, not just the top 3
  --fail-below <percent>  Exit with code 1 when the tests catch less than this share of bugs
  --no-judge              Skip the model double-check of surviving bugs
  --no-cache              Plan fresh bugs even if this diff was checked before
  --json                  Print the full result as JSON
  --markdown              Print the result as the Markdown PR comment
  --fix-prompt            Print instructions for a coding agent to add tests for the missed bugs
  --comment               In GitHub Actions, post the result as a PR comment (needs GITHUB_TOKEN)
  --verbose               Show progress and every bug's outcome
  -h, --help              Show this help
`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      diff: { type: "string" },
      description: { type: "string" },
      "description-file": { type: "string" },
      count: { type: "string", default: "8" },
      provider: { type: "string" },
      model: { type: "string" },
      "base-url": { type: "string" },
      mutants: { type: "string" },
      "test-command": { type: "string" },
      timeout: { type: "string", default: "300" },
      jobs: { type: "string" },
      all: { type: "boolean", default: false },
      "fail-below": { type: "string" },
      "no-judge": { type: "boolean", default: false },
      "no-cache": { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      markdown: { type: "boolean", default: false },
      "fix-prompt": { type: "boolean", default: false },
      comment: { type: "boolean", default: false },
      verbose: { type: "boolean", short: "v", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  const command = positionals[0];
  if (values.help || !command) {
    process.stdout.write(HELP);
    return values.help ? 0 : 2;
  }
  if (command === "demo") {
    process.stdout.write("A sample shop just got discount codes. Its tests pass. Planting 3 bugs in the new code...\n");
    const report = await runDemo();
    process.stdout.write(`\n${renderText(report, { limit: 3, color: process.stdout.isTTY === true })}\n`);
    process.stdout.write(
      "\nThe demo's bugs were prepared in advance. On your code, a model writes them.\n" +
        "Try it on your branch: set ANTHROPIC_API_KEY or OPENAI_API_KEY, then run npx plantbug check\n",
    );
    return 0;
  }
  if (command !== "check") {
    process.stderr.write(`Unknown command "${command}".\n\n${HELP}`);
    return 2;
  }

  const providerName = values.provider as ProviderName | undefined;
  if (providerName && !["anthropic", "openai", "ollama", "file"].includes(providerName)) {
    throw new CheckError(`Unknown provider "${providerName}".`);
  }
  const count = positiveInt(values.count, "--count");
  const timeoutMs = positiveInt(values.timeout, "--timeout") * 1000;
  const jobs = values.jobs ? positiveInt(values.jobs, "--jobs") : undefined;
  const failBelow = values["fail-below"] !== undefined ? Number(values["fail-below"]) : undefined;
  // Inside GitHub Actions on a pull request, default to its base branch and description.
  const pr = await pullRequestContext();
  const description = values["description-file"]
    ? await readFile(values["description-file"], "utf8")
    : (values.description ?? (pr ? prDescription(pr) : undefined));
  const base = values.diff ?? (pr ? `origin/${pr.baseRef}` : undefined);

  const provider = createProvider({
    provider: providerName,
    model: values.model,
    baseUrl: values["base-url"],
    mutantsFile: values.mutants,
  });

  const log = values.json && !values.verbose ? undefined : (m: string) => void process.stderr.write(`${m}\n`);
  const report = await check({
    cwd: process.cwd(),
    base,
    description,
    count,
    provider,
    testCommand: values["test-command"],
    timeoutMs,
    jobs,
    judge: !values["no-judge"],
    cache: !values["no-cache"],
    log,
  });

  const markdown = renderMarkdown(report, { limit: 3, link: pr ? lineLink(pr) : undefined, fixHint: true });
  if (values.json) {
    process.stdout.write(`${JSON.stringify({ ...report, summary: summarize(report) }, null, 2)}\n`);
  } else if (values["fix-prompt"]) {
    process.stdout.write(`${fixPrompt(report, { rerun: `npx plantbug check --diff ${base ?? report.base}` }) ?? "The tests caught every planted bug. Nothing to fix."}\n`);
  } else if (values.markdown) {
    process.stdout.write(`${markdown}\n`);
  } else {
    process.stdout.write(`\n${renderText(report, { limit: values.all ? Infinity : 3, color: process.stdout.isTTY === true })}\n`);
    if (values.verbose) process.stdout.write(`\n${renderDetails(report)}\n`);
  }

  const score = summarize(report).score;
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `score=${score ?? ""}\n`);
  if (values.comment) {
    const token = process.env.GITHUB_TOKEN;
    if (!pr) throw new CheckError("--comment only works in GitHub Actions on a pull_request event.");
    if (!token) throw new CheckError("--comment needs GITHUB_TOKEN.");
    const url = await upsertComment(pr, token, markdown);
    process.stderr.write(`Posted ${url}\n`);
  }
  if (failBelow !== undefined && score !== undefined && score < failBelow) return 1;
  return 0;
}

function positiveInt(v: string | undefined, flag: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new CheckError(`${flag} must be a positive whole number.`);
  return n;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`plantbug: ${msg}\n`);
    process.exit(2);
  },
);
