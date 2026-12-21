import { readFile } from "node:fs/promises";
import { MutantPlanSchema } from "../types.js";
import { anthropicProvider, DEFAULT_ANTHROPIC_MODEL } from "./anthropic.js";
import { openAICompatibleProvider } from "./openai.js";
import type { z } from "zod";
import type { Usage } from "../types.js";
import type { Provider, StructuredRequest } from "./provider.js";

/** OpenAI's cheapest current text model (checked against their pricing page, 2026-12-21). */
export const DEFAULT_OPENAI_MODEL = "gpt-6-luna";

export type ProviderName = "anthropic" | "openai" | "ollama" | "file";

export interface ProviderOptions {
  provider?: ProviderName;
  model?: string;
  baseUrl?: string;
  /** For the "file" provider: a JSON file holding `{ "mutants": [...] }`. */
  mutantsFile?: string;
}

export function pickProviderName(opts: ProviderOptions, env = process.env): ProviderName {
  if (opts.provider) return opts.provider;
  if (opts.mutantsFile) return "file";
  if (!env.ANTHROPIC_API_KEY && env.OPENAI_API_KEY) return "openai";
  return "anthropic";
}

export function createProvider(opts: ProviderOptions, env = process.env): Provider {
  const name = pickProviderName(opts, env);
  switch (name) {
    case "anthropic":
      return anthropicProvider(opts.model ?? DEFAULT_ANTHROPIC_MODEL);
    case "openai":
      if (!env.OPENAI_API_KEY && !opts.baseUrl) throw new Error("Set OPENAI_API_KEY to use --provider openai.");
      return openAICompatibleProvider({
        name: "openai",
        baseUrl: opts.baseUrl ?? env.OPENAI_BASE_URL ?? "https://api.openai.com/v1",
        apiKey: env.OPENAI_API_KEY,
        model: opts.model ?? DEFAULT_OPENAI_MODEL,
      });
    case "ollama":
      if (!opts.model) throw new Error("Pass a model you've pulled with --model, for example --model qwen2.5-coder.");
      return openAICompatibleProvider({
        name: "ollama",
        baseUrl: opts.baseUrl ?? env.OLLAMA_BASE_URL ?? "http://localhost:11434/v1",
        model: opts.model,
      });
    case "file":
      if (!opts.mutantsFile) throw new Error("--provider file needs --mutants <file.json>.");
      return fileProvider(opts.mutantsFile);
  }
}

/**
 * Reads a prepared plan from disk instead of calling a model. Used for demos,
 * tests, and replaying a plan. It never judges mutants equivalent.
 */
function fileProvider(file: string): Provider {
  return {
    name: "file",
    model: "file",
    async generate<T extends z.ZodType>(req: StructuredRequest<T>): Promise<{ data: z.infer<T>; usage: Usage }> {
      const usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
      if (req.schemaName === "judge") {
        return { data: req.schema.parse({ verdict: "different", why: "not judged" }), usage };
      }
      const plan = MutantPlanSchema.parse(JSON.parse(await readFile(file, "utf8")));
      return { data: req.schema.parse(plan), usage };
    },
  };
}
