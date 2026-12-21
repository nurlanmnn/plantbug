import { z } from "zod";

/** A contiguous run of changed lines in the new version of a file (1-based, inclusive). */
export interface LineRange {
  start: number;
  end: number;
}

export interface ChangedFile {
  /** Path relative to the repo root, in the new version. */
  path: string;
  /** Lines added or modified in the new version. Empty for pure deletions. */
  ranges: LineRange[];
  isNew: boolean;
}

export const MutantSchema = z.object({
  file: z.string().describe("Path of the file to change, relative to the repo root, exactly as shown."),
  original: z
    .string()
    .describe(
      "Exact code to replace, copied character for character from the file (no line numbers). Must sit inside the changed lines and appear only once in the file.",
    ),
  mutated: z.string().describe("The replacement code: the same snippet with the bug planted."),
  title: z.string().describe("A short name for the bug, under 8 words, e.g. 'auth check skipped'."),
  story: z
    .string()
    .describe("One sentence on what would go wrong in production if this bug shipped, starting with 'In production,'."),
  kind: z
    .enum(["requirement", "logic", "boundary", "error-handling", "security"])
    .describe("'requirement' when it breaks something the PR description promised."),
  risk: z.number().int().min(1).max(5).describe("How bad this bug would be if it shipped: 1 = cosmetic, 5 = data loss or security hole."),
});

export const MutantPlanSchema = z.object({
  mutants: z.array(MutantSchema),
});

export type MutantSpec = z.infer<typeof MutantSchema>;
export type MutantPlan = z.infer<typeof MutantPlanSchema>;

export type MutantStatus =
  | "caught" // a test failed
  | "missed" // all tests passed
  | "timeout" // tests ran past the time limit (counted as caught)
  | "invalid" // couldn't apply, outside the diff, or doesn't parse
  | "equivalent"; // changes nothing observable

export interface MutantResult extends MutantSpec {
  id: number;
  status: MutantStatus;
  /** 1-based line where `original` starts, when it could be located. */
  line?: number;
  reason?: string;
  testsRun?: string[];
  durationMs?: number;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUsd?: number;
}

export interface RunReport {
  base: string;
  model: string;
  provider: string;
  results: MutantResult[];
  usage: Usage;
  durationMs: number;
  cached: boolean;
  testCommand: string;
}
