import type { MutantResult, RunReport } from "./types.js";

export interface Summary {
  planted: number;
  caught: number;
  missed: MutantResult[];
  invalid: number;
  equivalent: number;
  /** Percent of valid bugs the tests caught, or undefined when none ran. */
  score?: number;
}

export function summarize(report: RunReport): Summary {
  const r = report.results;
  const caught = r.filter((m) => m.status === "caught" || m.status === "timeout").length;
  const missed = r
    .filter((m) => m.status === "missed")
    .sort((a, b) => b.risk - a.risk || (a.kind === "requirement" ? -1 : 0) - (b.kind === "requirement" ? -1 : 0) || a.id - b.id);
  const planted = caught + missed.length;
  return {
    planted,
    caught,
    missed,
    invalid: r.filter((m) => m.status === "invalid").length,
    equivalent: r.filter((m) => m.status === "equivalent").length,
    score: planted > 0 ? Math.round((caught / planted) * 100) : undefined,
  };
}

function diffLines(m: MutantResult): string {
  const minus = m.original.replace(/\n$/, "").split("\n").map((l) => `- ${l}`);
  const plus = m.mutated.replace(/\n$/, "").split("\n").map((l) => `+ ${l}`);
  return [...minus, ...plus].join("\n");
}

function money(usd: number | undefined): string {
  if (usd === undefined) return "cost unknown";
  if (usd === 0) return "$0";
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

function seconds(ms: number): string {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

const c = {
  bold: (s: string, on: boolean) => (on ? `\x1b[1m${s}\x1b[22m` : s),
  dim: (s: string, on: boolean) => (on ? `\x1b[2m${s}\x1b[22m` : s),
  red: (s: string, on: boolean) => (on ? `\x1b[31m${s}\x1b[39m` : s),
  green: (s: string, on: boolean) => (on ? `\x1b[32m${s}\x1b[39m` : s),
};

/** The terminal report. Leads with the bugs the tests missed, at most `limit` of them. */
export function renderText(report: RunReport, opts: { limit: number; color: boolean }): string {
  const s = summarize(report);
  const col = opts.color;
  const out: string[] = [];
  if (report.results.length === 0) {
    return "plantbug: nothing to check. No changed source files, or no bugs could be planted.";
  }
  if (s.planted === 0) {
    out.push(c.bold("plantbug: none of the planted bugs could be run.", col));
  } else {
    const head = `plantbug: your tests caught ${s.caught} of ${s.planted} planted bugs`;
    out.push(c.bold(s.missed.length === 0 ? c.green(head, col) : head, col));
  }
  const shown = s.missed.slice(0, opts.limit);
  for (const [i, m] of shown.entries()) {
    out.push("");
    out.push(c.bold(c.red(`Missed ${i + 1}: ${m.title}`, col), col) + c.dim(`  ${m.file}${m.line ? `:${m.line}` : ""}`, col));
    out.push(diffLines(m));
    out.push(`${m.story}${m.kind === "requirement" ? c.dim("  [breaks a stated requirement]", col) : ""}`);
  }
  if (s.missed.length > shown.length) {
    out.push("");
    out.push(c.dim(`${s.missed.length - shown.length} more missed. Run with --all to see them.`, col));
  }
  const notes = [
    `${s.caught} caught`,
    `${s.missed.length} missed`,
    s.equivalent ? `${s.equivalent} changed nothing` : "",
    s.invalid ? `${s.invalid} couldn't be planted` : "",
    seconds(report.durationMs),
    report.cached ? "plan from cache" : money(report.usage.costUsd),
  ].filter(Boolean);
  out.push("");
  out.push(c.dim(notes.join(" · "), col));
  return out.join("\n");
}

/** Details of every bug, for --verbose. */
export function renderDetails(report: RunReport): string {
  return report.results
    .map((m) => `#${m.id} [${m.status}] ${m.title} (${m.file}${m.line ? `:${m.line}` : ""})${m.reason ? ` - ${m.reason}` : ""}`)
    .join("\n");
}

export const COMMENT_MARKER = "<!-- plantbug-comment -->";

function fence(m: MutantResult): string {
  // Use a fence longer than any backtick run inside the code.
  const longest = Math.max(2, ...[...`${m.original}\n${m.mutated}`.matchAll(/`+/g)].map((x) => x[0].length));
  const f = "`".repeat(longest + 1);
  return `${f}diff\n${diffLines(m)}\n${f}`;
}

function escapeMd(s: string): string {
  return s.replace(/[<>]/g, (ch) => (ch === "<" ? "&lt;" : "&gt;"));
}

function missedBlock(m: MutantResult, n: number, link?: (m: MutantResult) => string | undefined): string {
  const where = `${m.file}${m.line ? `:${m.line}` : ""}`;
  const href = link?.(m);
  const loc = href ? `[${where}](${href})` : `\`${where}\``;
  const req = m.kind === "requirement" ? " · _breaks a stated requirement_" : "";
  return `**Missed ${n}: ${escapeMd(m.title)}** (${loc})\n${fence(m)}\n${escapeMd(m.story)}${req}`;
}

/** The PR comment. Leads with the missed bugs; the score and details come after. */
export function renderMarkdown(
  report: RunReport,
  opts: { limit: number; link?: (m: MutantResult) => string | undefined; fixHint?: boolean },
): string {
  const s = summarize(report);
  const out: string[] = [COMMENT_MARKER];
  if (s.planted === 0) {
    out.push("### 🪲 plantbug: no bugs could be planted in this change");
    out.push("");
    out.push(
      report.results.length === 0
        ? "No changed TypeScript, JavaScript or Python source files were found."
        : "None of the planned bugs could be applied to the changed lines.",
    );
  } else if (s.missed.length === 0) {
    out.push(`### 🪲 plantbug: your tests caught all ${s.planted} planted bugs`);
  } else {
    out.push(`### 🪲 plantbug: your tests caught ${s.caught} of ${s.planted} planted bugs`);
    const shown = s.missed.slice(0, opts.limit);
    shown.forEach((m, i) => {
      out.push("");
      out.push(missedBlock(m, i + 1, opts.link));
    });
    const rest = s.missed.slice(shown.length);
    if (rest.length > 0) {
      out.push("");
      out.push(`<details><summary>${rest.length} more missed</summary>\n`);
      rest.forEach((m, i) => {
        out.push(missedBlock(m, shown.length + i + 1, opts.link));
        out.push("");
      });
      out.push("</details>");
    }
  }
  const caughtList = report.results.filter((m) => m.status === "caught" || m.status === "timeout");
  const skipped = report.results.filter((m) => m.status === "invalid" || m.status === "equivalent");
  if (caughtList.length + skipped.length > 0) {
    out.push("");
    out.push("<details><summary>Details</summary>\n");
    for (const m of caughtList) out.push(`- ✅ caught: ${escapeMd(m.title)} (\`${m.file}${m.line ? `:${m.line}` : ""}\`)`);
    for (const m of skipped) {
      const why = m.status === "equivalent" ? "changes nothing" : `skipped: ${m.reason ?? "invalid"}`;
      out.push(`- ⚪ ${escapeMd(m.title)} (${escapeMd(why)})`);
    }
    if (report.testCommand) out.push(`\nTests run: \`${report.testCommand}\``);
    out.push("\n</details>");
  }
  const prompt = opts.fixHint ? fixPrompt(report) : undefined;
  if (prompt) {
    out.push("");
    out.push("<details><summary>🤖 Prompt to hand these to your coding agent</summary>\n");
    out.push("````text");
    out.push(prompt);
    out.push("````");
    out.push("\n</details>");
  }
  const footer = [
    `${s.planted} bugs planted`,
    seconds(report.durationMs),
    report.cached ? "plan from cache" : money(report.usage.costUsd),
    report.model,
  ];
  out.push("");
  out.push(`<sub>${footer.join(" · ")} · [plantbug](https://github.com/nurlanmnn/plantbug)</sub>`);
  return out.join("\n");
}

/**
 * Instructions for a coding agent to close the gaps. The rules are what make
 * the loop safe: a test that copies the implementation, or a change to the
 * source, doesn't count.
 */
export function fixPrompt(report: RunReport, opts: { rerun?: string } = {}): string | undefined {
  const { missed } = summarize(report);
  if (missed.length === 0) return undefined;
  const rerun = opts.rerun ?? `npx plantbug check --diff ${report.base}`;
  const bugs = missed.map(
    (m, i) =>
      `${i + 1}. ${m.title} (${m.file}${m.line ? `:${m.line}` : ""})\n   If this code:\n${indent(m.original)}\n   were changed to:\n${indent(m.mutated)}\n   no test would fail. ${m.story}`,
  );
  return [
    `plantbug planted bugs in this change and the tests missed ${missed.length} of them. Add or strengthen tests so each of these bugs would make a test fail.`,
    "",
    ...bugs,
    "",
    "Rules:",
    "- Do not change any source file. Only add or edit tests.",
    "- Each new assertion must pass on the current code and fail if the bug above were planted.",
    "- Test the behavior the change is meant to have, not a copy of the implementation.",
    "- If a bug is not worth a test (for example the behavior is intentionally unspecified), say why instead of writing one.",
    `- When done, run \`${rerun}\` and confirm these bugs are now caught.`,
  ].join("\n");
}

function indent(code: string): string {
  return code
    .replace(/\n$/, "")
    .split("\n")
    .map((l) => `       ${l}`)
    .join("\n");
}
