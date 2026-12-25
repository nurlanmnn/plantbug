import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { costOf, type Provider, type StructuredRequest } from "./provider.js";

export const DEFAULT_ANTHROPIC_MODEL = "claude-haiku-5-5";

const NO_KEY = `No model API key found. Set one of these and run again:
  export ANTHROPIC_API_KEY=...   (get one at https://console.anthropic.com/settings/keys)
  export OPENAI_API_KEY=...      (get one at https://platform.openai.com/api-keys)
Or use a local model with Ollama: --provider ollama --model <name>
To see plantbug work without a key: npx plantbug demo`;

export function anthropicProvider(model = DEFAULT_ANTHROPIC_MODEL, client?: Anthropic): Provider {
  // Picks up ANTHROPIC_API_KEY, or a profile from `ant auth login`.
  client ??= new Anthropic();
  return {
    name: "anthropic",
    model,
    async generate<T extends z.ZodType>(req: StructuredRequest<T>) {
      const format = zodOutputFormat(req.schema as never);
      // create + our own parse (not messages.parse), so a refusal or a cut-off
      // answer is reported as such instead of as a JSON error.
      const response = await client!.messages.create({
        model,
        max_tokens: req.maxTokens,
        system: req.system,
        messages: [{ role: "user", content: req.prompt }],
        output_config: { format },
      }).catch((err: unknown) => {
        // The SDK looks for credentials when it sends the first request.
        if (err instanceof Error && /could not resolve authentication/i.test(err.message)) throw new Error(NO_KEY);
        throw err;
      });
      if (response.stop_reason === "refusal") {
        throw new Error(`The model declined the request (${response.stop_details?.category ?? "no category"}).`);
      }
      if (response.stop_reason === "max_tokens") {
        throw new Error("The model's answer was cut off. Try fewer bugs with --count.");
      }
      const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      let data: z.infer<T>;
      try {
        data = format.parse(text) as z.infer<T>;
      } catch (err) {
        throw new Error(`The model didn't return a valid plan: ${(err as Error).message}`);
      }
      const { input_tokens, output_tokens } = response.usage;
      return {
        data,
        usage: { inputTokens: input_tokens, outputTokens: output_tokens, costUsd: costOf(model, input_tokens, output_tokens) },
      };
    },
  };
}
