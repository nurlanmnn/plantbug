import { z } from "zod";
import { costOf, type Provider, type StructuredRequest } from "./provider.js";

export interface OpenAICompatibleOptions {
  name: string;
  baseUrl: string;
  apiKey?: string;
  model: string;
}

/**
 * Any OpenAI-compatible chat completions endpoint: OpenAI itself, Ollama
 * (http://localhost:11434/v1), LM Studio, vLLM, OpenRouter and so on.
 */
export function openAICompatibleProvider(opts: OpenAICompatibleOptions): Provider {
  return {
    name: opts.name,
    model: opts.model,
    async generate<T extends z.ZodType>(req: StructuredRequest<T>) {
      const { $schema: _ignored, ...schema } = z.toJSONSchema(req.schema) as Record<string, unknown>;
      const body = {
        model: opts.model,
        // OpenAI's own API wants max_completion_tokens; compatible servers (Ollama etc.) take max_tokens.
        ...(opts.name === "openai" ? { max_completion_tokens: req.maxTokens * 2 } : { max_tokens: req.maxTokens }),
        messages: [
          { role: "system", content: `${req.system}\n\nReply with JSON only, matching the given schema.` },
          { role: "user", content: req.prompt },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: req.schemaName, schema, strict: true },
        },
      };
      const res = await fetch(`${opts.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}),
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        throw new Error(`${opts.name} request failed: ${res.status} ${(await res.text()).slice(0, 500)}`);
      }
      const json = (await res.json()) as {
        choices?: { finish_reason?: string; message?: { content?: string; refusal?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const message = json.choices?.[0]?.message;
      if (json.choices?.[0]?.finish_reason === "length") {
        throw new Error("The model's answer was cut off. Try fewer bugs with --count.");
      }
      if (message?.refusal) throw new Error(`The model declined the request: ${message.refusal}`);
      const text = message?.content ?? "";
      const data = req.schema.parse(JSON.parse(extractJson(text))) as z.infer<T>;
      const inputTokens = json.usage?.prompt_tokens ?? 0;
      const outputTokens = json.usage?.completion_tokens ?? 0;
      return { data, usage: { inputTokens, outputTokens, costUsd: costOf(opts.model, inputTokens, outputTokens) } };
    },
  };
}

/** Local models sometimes wrap JSON in a code fence. */
function extractJson(text: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  return (fenced ? fenced[1] : text).trim();
}
