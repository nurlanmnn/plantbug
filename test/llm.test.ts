import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { anthropicProvider } from "../src/llm/anthropic.js";
import { pickProviderName } from "../src/llm/index.js";
import { listing, planPrompt } from "../src/prompt.js";
import { MutantPlanSchema } from "../src/types.js";

const PLAN = {
  mutants: [
    {
      file: "src/a.ts",
      original: "x >= 50",
      mutated: "x > 50",
      title: "boundary moved",
      story: "In production, $50 orders lose the discount.",
      kind: "requirement",
      risk: 3,
    },
  ],
};

function fakeClient(capture: { body?: any }, reply: object) {
  return new Anthropic({
    apiKey: "test",
    fetch: (async (_url: string, init: RequestInit) => {
      capture.body = JSON.parse(String(init.body));
      return new Response(JSON.stringify(reply), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch,
  });
}

const message = (text: string, stop_reason = "end_turn") => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-haiku-5-5",
  content: [{ type: "text", text }],
  stop_reason,
  stop_details: null,
  usage: { input_tokens: 1000, output_tokens: 200 },
});

describe("anthropic provider", () => {
  it("asks for structured output and returns the parsed plan with its cost", async () => {
    const capture: { body?: any } = {};
    const provider = anthropicProvider("claude-haiku-5-5", fakeClient(capture, message(JSON.stringify(PLAN))));
    const res = await provider.generate({
      system: "sys",
      prompt: "plant bugs",
      schema: MutantPlanSchema,
      schemaName: "mutant_plan",
      maxTokens: 8000,
    });
    expect(res.data).toEqual(PLAN);
    expect(res.usage).toEqual({ inputTokens: 1000, outputTokens: 200, costUsd: (1000 * 0.1 + 200 * 0.5) / 1e6 });
    expect(capture.body.model).toBe("claude-haiku-5-5");
    expect(capture.body.system).toBe("sys");
    expect(capture.body.output_config.format.type).toBe("json_schema");
  });

  it("reports a refusal instead of returning nothing", async () => {
    const provider = anthropicProvider("claude-haiku-5-5", fakeClient({}, message("", "refusal")));
    await expect(
      provider.generate({ system: "", prompt: "", schema: MutantPlanSchema, schemaName: "x", maxTokens: 10 }),
    ).rejects.toThrow(/declined/);
  });
});

describe("anthropic provider without a key", () => {
  it("says which key to set and how to try the demo", async () => {
    const client = new Anthropic({ apiKey: "test" });
    client.messages.create = (() =>
      Promise.reject(new Error("Could not resolve authentication method. Expected one of apiKey..."))) as never;
    await expect(
      anthropicProvider("claude-haiku-5-5", client).generate({ system: "", prompt: "", schema: MutantPlanSchema, schemaName: "x", maxTokens: 10 }),
    ).rejects.toThrow(/ANTHROPIC_API_KEY[\s\S]*npx plantbug demo/);
  });
});

describe("pickProviderName", () => {
  it("defaults to anthropic and falls back to openai when only its key is set", () => {
    expect(pickProviderName({}, {})).toBe("anthropic");
    expect(pickProviderName({}, { OPENAI_API_KEY: "k" })).toBe("openai");
    expect(pickProviderName({}, { OPENAI_API_KEY: "k", ANTHROPIC_API_KEY: "k" })).toBe("anthropic");
    expect(pickProviderName({ mutantsFile: "m.json" }, {})).toBe("file");
  });
});

describe("prompt", () => {
  it("marks changed lines and numbers every line", () => {
    const text = listing({ path: "a.ts", isNew: false, ranges: [{ start: 2, end: 2 }] }, "one\ntwo\nthree");
    expect(text).toBe("  1 | one\n> 2 | two\n  3 | three");
  });

  it("falls back to inferring intent when there's no description", () => {
    const p = planPrompt({ description: "", diff: "+x", files: [], count: 5 });
    expect(p).toContain("Plant up to 5 bugs");
    expect(p).toContain("No description given");
  });
});

describe("openai provider", () => {
  it("sends a strict JSON schema and max_completion_tokens, and uses the cheap default model", async () => {
    const { createProvider } = await import("../src/llm/index.js");
    const calls: any[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)));
      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: JSON.stringify(PLAN) } }],
          usage: { prompt_tokens: 1000, completion_tokens: 200 },
        }),
        { status: 200 },
      );
    }) as typeof fetch;
    try {
      const provider = createProvider({ provider: "openai" }, { OPENAI_API_KEY: "k" });
      expect(provider.model).toBe("gpt-6-luna");
      const res = await provider.generate({ system: "s", prompt: "p", schema: MutantPlanSchema, schemaName: "mutant_plan", maxTokens: 8000 });
      expect(res.data).toEqual(PLAN);
      expect(res.usage.costUsd).toBeCloseTo((1000 * 0.1 + 200 * 0.5) / 1e6);
      expect(calls[0].max_completion_tokens).toBe(16000);
      expect(calls[0].response_format.json_schema.strict).toBe(true);
      expect(calls[0].response_format.json_schema.schema.$schema).toBeUndefined();
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("test environment", () => {
  it("never passes model keys or GitHub tokens to the code under test", async () => {
    const { sandboxEnv } = await import("../src/runner.js");
    const env = sandboxEnv("/x", { ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o", GITHUB_TOKEN: "g", PATH: "/bin" });
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.PATH).toBe("/bin");
  });
});
