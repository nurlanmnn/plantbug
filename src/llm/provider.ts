import { z } from "zod";
import type { Usage } from "../types.js";

export interface StructuredRequest<T extends z.ZodType> {
  system: string;
  prompt: string;
  schema: T;
  schemaName: string;
  maxTokens: number;
}

export interface Provider {
  name: string;
  model: string;
  generate<T extends z.ZodType>(req: StructuredRequest<T>): Promise<{ data: z.infer<T>; usage: Usage }>;
}

/** USD per million tokens, input and output. Unknown models report tokens without a cost. */
const PRICES: Record<string, [number, number]> = {
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-sonnet-5-5": [2, 10],
  "claude-opus-5-5": [4, 20],
  "claude-haiku-4-5": [1, 5],
  "gpt-6-luna": [0.1, 0.5],
  "gpt-6.1-terra": [1, 5],
  "gpt-6.2-sol": [2, 10],
};

export function costOf(model: string, inputTokens: number, outputTokens: number): number | undefined {
  const p = PRICES[model];
  if (!p) return undefined;
  return (inputTokens * p[0] + outputTokens * p[1]) / 1_000_000;
}

export function addUsage(a: Usage, b: Usage): Usage {
  const cost = a.costUsd === undefined && b.costUsd === undefined ? undefined : (a.costUsd ?? 0) + (b.costUsd ?? 0);
  return { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens, costUsd: cost };
}

export const JudgeSchema = z.object({
  verdict: z.enum(["equivalent", "different"]),
  why: z.string().describe("One short sentence."),
});
