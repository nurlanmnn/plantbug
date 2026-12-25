import { availableParallelism } from "node:os";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { cacheKey, loadPlan, savePlan } from "./cache.js";
import {
  commitMessages,
  createSandbox,
  defaultBase,
  diffText,
  mergeBase,
  parseDiff,
  repoRoot,
  snapshotCommit,
  trackedFiles,
  untrackedFiles,
  type Sandbox,
} from "./git.js";
import { addUsage, JudgeSchema, type Provider } from "./llm/provider.js";
import { applyMutation, isNoOp, locate, syntaxError, touchesRanges } from "./mutate.js";
import { JUDGE_SYSTEM, judgePrompt, listing, PLAN_SYSTEM, planPrompt, PROMPT_VERSION } from "./prompt.js";
import { customRunner, detectRunner, tail, type TestRunner } from "./runner.js";
import { isTestFile, isTestSupport, languageOf, mapTests, type Language } from "./testmap.js";
import { MutantPlanSchema, type ChangedFile, type MutantResult, type RunReport, type Usage } from "./types.js";

export interface CheckOptions {
  cwd: string;
  base?: string;
  description?: string;
  count: number;
  provider: Provider;
  testCommand?: string;
  timeoutMs: number;
  jobs?: number;
  judge: boolean;
  cache: boolean;
  log?: (msg: string) => void;
}

const SUPPORTED: Language[] = ["ts", "py"];

/** Characters, roughly 100k tokens. */
const MAX_PROMPT_DIFF = 400_000;

export class CheckError extends Error {}

function noRunner(lang: Language): CheckError {
  return new CheckError(
    lang === "ts"
      ? "Couldn't find vitest or jest in node_modules. Install dependencies, or pass your test command, for example --test-command \"npm test\"."
      : "Couldn't work out how to run the tests. Pass --test-command.",
  );
}

export async function check(opts: CheckOptions): Promise<RunReport> {
  const started = Date.now();
  const log = opts.log ?? (() => undefined);
  const root = await repoRoot(opts.cwd);
  const base = opts.base ?? (await defaultBase(root));
  const baseSha = await mergeBase(root, base);
  const provider = opts.provider;
  let usage: Usage = { inputTokens: 0, outputTokens: 0, costUsd: provider.name === "file" ? 0 : undefined };

  const changed = parseDiff(await diffText(root, baseSha, 0));
  const targets = changed.filter((f) => !isTestSupport(f.path) && SUPPORTED.includes(languageOf(f.path)));
  const changedTests = changed.filter((f) => isTestFile(f.path)).map((f) => f.path);
  const emptyReport = (testCommand = ""): RunReport => ({
    base,
    model: provider.model,
    provider: provider.name,
    results: [],
    usage,
    durationMs: Date.now() - started,
    cached: false,
    testCommand,
  });
  if (targets.length === 0) {
    log(`No changed TypeScript, JavaScript or Python source files since ${base}.`);
    return emptyReport();
  }
  log(`Checking ${targets.length} changed file${targets.length === 1 ? "" : "s"} against ${base}.`);

  const contents = new Map<string, string>();
  for (const f of targets) contents.set(f.path, await readFile(path.join(root, f.path), "utf8"));

  // Find out that no tests can be run before paying for a plan, not after.
  const languages = [...new Set(targets.map((f) => languageOf(f.path)))];
  if (!opts.testCommand && !(await Promise.all(languages.map((l) => detectRunner(root, l)))).some(Boolean)) {
    throw noRunner(languages[0]);
  }

  // 1. Plan the bugs, or reuse the plan for this exact diff.
  const description = opts.description ?? (await commitMessages(root, baseSha));
  // The cache key covers the source changes only, not tests or commit messages. When an
  // agent adds tests to catch the missed bugs, the re-run plants the same bugs, so the
  // new tests are judged against exactly what they were written for.
  const sourceDiff = await diffText(root, baseSha, 3, targets.map((f) => f.path));
  // The model also sees changes to other files, unless they would swamp the prompt.
  let promptDiff = await diffText(root, baseSha, 3);
  if (promptDiff.length > MAX_PROMPT_DIFF) promptDiff = sourceDiff;
  const key = cacheKey([PROMPT_VERSION, provider.name, provider.model, opts.count, opts.description ?? "", sourceDiff]);
  let plan = opts.cache ? await loadPlan(root, key) : undefined;
  const cached = plan !== undefined;
  if (plan) {
    log("Reusing the planted bugs cached for this diff.");
  } else {
    log(`Planning ${opts.count} bugs with ${provider.name} (${provider.model})...`);
    const res = await provider.generate({
      system: PLAN_SYSTEM,
      prompt: planPrompt({
        description,
        diff: promptDiff,
        files: targets.map((file) => ({ file, content: contents.get(file.path)! })),
        count: opts.count,
      }),
      schema: MutantPlanSchema,
      schemaName: "mutant_plan",
      maxTokens: 16000,
    });
    plan = res.data;
    usage = addUsage(usage, res.usage);
    if (opts.cache) await savePlan(root, key, plan);
  }

  // 2. Drop bugs we can't apply, that sit outside the diff, change nothing, or don't parse.
  const byPath = new Map(targets.map((f) => [f.path, f]));
  const results: MutantResult[] = [];
  const runnable: { result: MutantResult; mutatedSource: string }[] = [];
  for (const [i, spec] of plan.mutants.entries()) {
    const result: MutantResult = { ...spec, id: i + 1, status: "invalid" };
    results.push(result);
    const file = byPath.get(spec.file);
    if (!file) {
      result.reason = "not a changed source file";
      continue;
    }
    const source = contents.get(file.path)!;
    const { found, snippet, reason } = locate(source, spec.original);
    if (!found || !snippet) {
      result.reason = reason;
      continue;
    }
    result.line = found.startLine;
    if (!touchesRanges(found, file.ranges)) {
      result.reason = "outside the changed lines";
      continue;
    }
    const mutatedSource = applyMutation(source, found, snippet, spec.mutated);
    if (await isNoOp(source, mutatedSource, file.path, root)) {
      result.status = "equivalent";
      result.reason = "only comments or formatting changed";
      continue;
    }
    const err = await syntaxError(file.path, mutatedSource, root);
    if (err) {
      result.reason = `doesn't parse: ${err}`;
      continue;
    }
    runnable.push({ result, mutatedSource });
  }
  if (runnable.length === 0) {
    log("None of the planted bugs could be applied.");
    return { ...emptyReport(), results, cached };
  }

  // 3. Work out which tests to run for each bug, and how.
  const allFiles = [...(await trackedFiles(root)), ...(await untrackedFiles(root))];
  const testMap = await mapTests(root, allFiles, targets.map((f) => f.path), changedTests);
  const runners = new Map<Language, TestRunner>();
  for (const lang of new Set(runnable.map((r) => languageOf(r.result.file)))) {
    const runner = opts.testCommand ? customRunner(opts.testCommand) : await detectRunner(root, lang);
    if (!runner) throw noRunner(lang);
    runners.set(lang, runner);
  }
  const plans = runnable.map(({ result, mutatedSource }) => {
    const lang = languageOf(result.file);
    return { result, mutatedSource, runner: runners.get(lang)!, tests: testMap.get(result.file) ?? [] };
  });
  const testCommandShown = [...new Set(plans.map((p) => p.runner.describe(p.tests)))].join("; ");

  // 4. Sandboxes: throwaway worktrees with the current changes, so the user's files are never touched.
  const jobs = Math.max(1, Math.min(opts.jobs ?? Math.min(4, availableParallelism()), plans.length));
  const snapshot = await snapshotCommit(root);
  const untracked = await untrackedFiles(root);
  const sandboxes: Sandbox[] = [];
  const cleanup = async () => {
    await Promise.all(sandboxes.map((s) => s.dispose().catch(() => undefined)));
  };
  const onSignal = () => {
    void cleanup().finally(() => process.exit(130));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    for (let i = 0; i < jobs; i++) sandboxes.push(await createSandbox(root, snapshot, untracked));

    // 5. The tests must pass before any bug is planted, or a failure proves nothing.
    const baselineMs = new Map<string, number>();
    for (const p of plans) {
      const k = `${p.runner.describe(p.tests)}`;
      if (baselineMs.has(k)) continue;
      log(`Running the tests once without bugs: ${k}`);
      const r = await p.runner.run(sandboxes[0].dir, p.tests, opts.timeoutMs);
      if (r.timedOut) throw new CheckError(`The tests took longer than ${Math.round(opts.timeoutMs / 1000)}s without any bugs planted. Raise --timeout.`);
      if (r.code !== 0) {
        throw new CheckError(`The tests fail before any bug is planted, so plantbug can't tell what they catch.\n\n${k}\n${tail(r)}`);
      }
      baselineMs.set(k, r.durationMs);
    }

    // 6. Plant each bug in a sandbox and run its tests.
    log(`Running tests against ${plans.length} planted bug${plans.length === 1 ? "" : "s"} (${jobs} at a time)...`);
    const queue = [...plans];
    await Promise.all(
      sandboxes.map(async (sb) => {
        for (let p = queue.shift(); p; p = queue.shift()) {
          const file = path.join(sb.dir, p.result.file);
          const original = await readFile(file, "utf8");
          const base = baselineMs.get(p.runner.describe(p.tests)) ?? 10_000;
          const limit = Math.min(opts.timeoutMs, Math.max(20_000, base * 5 + 10_000));
          await writeFile(file, p.mutatedSource);
          try {
            const r = await p.runner.run(sb.dir, p.tests, limit);
            p.result.durationMs = r.durationMs;
            p.result.testsRun = p.tests;
            p.result.status = r.timedOut ? "timeout" : r.code === 0 ? "missed" : "caught";
          } finally {
            await writeFile(file, original);
          }
          log(`  #${p.result.id} ${p.result.title}: ${p.result.status}`);
        }
      }),
    );
  } finally {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    await cleanup();
  }

  // 7. A surviving bug might change nothing anyone could observe. Ask the model before calling it a miss.
  if (opts.judge && provider.name !== "file") {
    for (const r of results.filter((x) => x.status === "missed")) {
      const file = byPath.get(r.file)!;
      const context = listing(
        { path: file.path, isNew: file.isNew, ranges: [{ start: r.line ?? 1, end: (r.line ?? 1) + r.original.split("\n").length - 1 }] },
        contents.get(r.file)!,
      );
      try {
        const res = await provider.generate({
          system: JUDGE_SYSTEM,
          prompt: judgePrompt(r, context),
          schema: JudgeSchema,
          schemaName: "judge",
          maxTokens: 2000,
        });
        usage = addUsage(usage, res.usage);
        if (res.data.verdict === "equivalent") {
          r.status = "equivalent";
          r.reason = res.data.why;
        }
      } catch (err) {
        log(`  Couldn't double-check #${r.id}: ${(err as Error).message}`);
      }
    }
  }

  return {
    base,
    model: provider.model,
    provider: provider.name,
    results,
    usage,
    durationMs: Date.now() - started,
    cached,
    testCommand: testCommandShown,
  };
}

export type { ChangedFile };
