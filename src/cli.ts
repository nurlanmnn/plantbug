#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { check, CheckError } from "./engine.js";
import { createProvider, type ProviderName } from "./llm/index.js";
import { renderDetails, renderText, summarize } from "./report.js";

const HELP = `plantbug: plant realistic bugs in your changed code and see which ones your tests miss.

Usage:
  plantbug check [options]

Options:
  --diff <ref>            Base branch or commit to compare against (default: origin/main, main, ...)
  --description <text>    What the change is supposed to do (default: commit messages since the base)
  --description-file <f>  Read the description from a file, e.g. the PR body
  --count <n>             How many bugs to plant (default: 8)
  --provider <name>       anthropic, openai, ollama or file (default: anthropic, or openai if only
                          OPENAI_API_KEY is set)
  --model <id>            Model to use (default for anthropic: claude-haiku-5-5)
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
      verbose: { type: "boolean", short: "v", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  const command = positionals[0];
  if (values.help || !command) {
    process.stdout.write(HELP);
    return values.help ? 0 : 2;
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
  const description = values["description-file"]
    ? await readFile(values["description-file"], "utf8")
    : values.description;

  const provider = createProvider({
    provider: providerName,
    model: values.model,
    baseUrl: values["base-url"],
    mutantsFile: values.mutants,
  });

  const log = values.json && !values.verbose ? undefined : (m: string) => void process.stderr.write(`${m}\n`);
  const report = await check({
    cwd: process.cwd(),
    base: values.diff,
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

  if (values.json) {
    process.stdout.write(`${JSON.stringify({ ...report, summary: summarize(report) }, null, 2)}\n`);
  } else {
    process.stdout.write(`\n${renderText(report, { limit: values.all ? Infinity : 3, color: process.stdout.isTTY === true })}\n`);
    if (values.verbose) process.stdout.write(`\n${renderDetails(report)}\n`);
  }

  const score = summarize(report).score;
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
