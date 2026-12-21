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
