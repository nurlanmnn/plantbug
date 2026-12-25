import { parse } from "@babel/parser";
import { exec } from "./exec.js";
import { inRanges } from "./git.js";
import { languageOf } from "./testmap.js";
import type { LineRange } from "./types.js";

export interface Located {
  index: number;
  /** 1-based first and last line covered by the original snippet. */
  startLine: number;
  endLine: number;
}

/**
 * Find the snippet in the file. Models sometimes get indentation or trailing
 * whitespace slightly wrong, so fall back to a whitespace-tolerant match.
 */
export function locate(source: string, original: string): { found?: Located; snippet?: string; reason?: string } {
  if (!original.trim()) return { reason: "empty snippet" };
  let snippet = original;
  let index = source.indexOf(snippet);
  if (index === -1) {
    snippet = original.trim();
    index = source.indexOf(snippet);
  }
  if (index === -1) {
    const pattern = original
      .trim()
      .split(/\s+/)
      .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("\\s+");
    const re = new RegExp(pattern, "g");
    const matches = [...source.matchAll(re)];
    if (matches.length === 1) {
      snippet = matches[0][0];
      index = matches[0].index ?? -1;
    } else if (matches.length > 1) {
      return { reason: "snippet appears more than once" };
    }
  }
  if (index === -1) return { reason: "snippet not found in file" };
  if (source.indexOf(snippet, index + 1) !== -1) return { reason: "snippet appears more than once" };
  const startLine = source.slice(0, index).split("\n").length;
  const endLine = startLine + snippet.split("\n").length - 1;
  return { found: { index, startLine, endLine }, snippet };
}

export function touchesRanges(loc: Located, ranges: LineRange[]): boolean {
  for (let l = loc.startLine; l <= loc.endLine; l++) if (inRanges(l, ranges)) return true;
  return false;
}

/** Keep the indentation of the original when the model trimmed it. */
export function applyMutation(source: string, loc: Located, snippet: string, mutated: string): string {
  return source.slice(0, loc.index) + mutated + source.slice(loc.index + snippet.length);
}

/**
 * Whether an edit only touched comments or formatting. Compares the syntax trees of
 * the whole file, so spaces inside a string count as a change and text inside a
 * comment doesn't. Code that doesn't parse is never a no-op; syntaxError reports it.
 */
export async function isNoOp(before: string, after: string, file: string, cwd: string, python = "python3"): Promise<boolean> {
  if (before === after) return true;
  const lang = languageOf(file);
  if (lang === "ts") {
    try {
      return treeOf(file, before) === treeOf(file, after);
    } catch {
      return false;
    }
  }
  if (lang === "py") {
    const script = "import ast,json,sys; a,b=json.load(sys.stdin.buffer); print(ast.dump(ast.parse(a))==ast.dump(ast.parse(b)))";
    const r = await exec(python, ["-c", script], { cwd, input: JSON.stringify([before, after]), timeoutMs: 20_000 });
    return r.code === 0 && r.stdout.trim() === "True";
  }
  return false;
}

/** Syntax tree fields that hold positions, comments and source spelling rather than meaning. */
const NOT_MEANING = new Set(["start", "end", "loc", "extra", "comments", "leadingComments", "innerComments", "trailingComments"]);

function treeOf(file: string, source: string): string {
  return JSON.stringify(parseJs(file, source), function (this: { type?: string }, key, value) {
    if (NOT_MEANING.has(key)) return undefined;
    // JSX drops the indentation around line breaks in text.
    if (key === "value" && this.type === "JSXText") return value.replace(/[ \t]*\r?\n\s*/g, "\n");
    return value;
  });
}

function parseJs(file: string, source: string) {
  const isTs = /\.[cm]?tsx?$/.test(file);
  const jsx = /x$/.test(file) || !isTs;
  return parse(source, {
    sourceType: "unambiguous",
    errorRecovery: false,
    plugins: [...(isTs ? (["typescript"] as const) : []), ...(jsx ? (["jsx"] as const) : []), "decorators"],
  });
}

/**
 * Check that the mutated file still parses. A mutant that breaks the build
 * would make every test fail, and that must never count as a catch.
 */
export async function syntaxError(file: string, source: string, cwd: string, python = "python3"): Promise<string | undefined> {
  const lang = languageOf(file);
  if (lang === "ts") {
    try {
      parseJs(file, source);
    } catch (err) {
      return (err as Error).message;
    }
    return undefined;
  }
  if (lang === "py") {
    const r = await exec(python, ["-c", "import ast,sys; ast.parse(sys.stdin.read())"], { cwd, input: source, timeoutMs: 20_000 });
    if (r.code !== 0) return r.stderr.trim().split("\n").pop() ?? "syntax error";
  }
  return undefined;
}
