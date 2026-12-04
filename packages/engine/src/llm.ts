import { z } from "zod";

/**
 * A provider-neutral request for one structured (JSON) answer. Every model the engine uses
 * goes through this, so any provider with a chat API can back any role.
 */
export interface StructuredRequest<T> {
  /** Fixed instructions for this kind of call. */
  system: string;
  /** Per-meeting material that stays the same between calls (template, prep): cached where supported. */
  context?: string;
  user: string;
  schema: z.ZodType<T>;
  /** Short identifier for the schema, e.g. "extraction". */
  schemaName: string;
  maxTokens: number;
  /** How hard the model should think, where the provider supports it. */
  effort: "low" | "medium" | "high";
  timeoutMs: number;
  retries?: number;
  signal?: AbortSignal;
}

export interface LlmClient {
  /** "provider:model", for logs and the model-error notice. */
  readonly name: string;
  /** The parsed answer, or undefined when the model declined to answer. Throws on errors. */
  structured<T>(req: StructuredRequest<T>): Promise<T | undefined>;
}

// ---------------------------------------------------------------- OpenAI-compatible chat API

export interface OpenAICompatibleOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  /** Label for the provider in names and errors, e.g. "groq". */
  provider?: string;
  /** Extra headers (e.g. OpenRouter's attribution headers). */
  headers?: Record<string, string>;
  fetch?: typeof fetch;
}

type ResponseFormatMode = "json_schema" | "json_object" | "none";

/**
 * Any server that speaks the OpenAI chat-completions API: OpenAI, Gemini, OpenRouter, Groq,
 * Mistral, DeepSeek, xAI, Together, Fireworks, Ollama, LM Studio, vLLM and others.
 * Asks for strict JSON-schema output, and steps down to plain JSON mode (with the schema in the
 * prompt) for servers that do not support it.
 */
export class OpenAICompatibleLlm implements LlmClient {
  readonly name: string;
  private readonly url: string;
  private readonly fetchFn: typeof fetch;
  /** Learned per client: once a server rejects json_schema, stop sending it. */
  private mode: ResponseFormatMode = "json_schema";

  constructor(private readonly opts: OpenAICompatibleOptions) {
    this.url = `${opts.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    this.fetchFn = opts.fetch ?? fetch;
    this.name = `${opts.provider ?? "openai-compatible"}:${opts.model}`;
  }

  async structured<T>(req: StructuredRequest<T>): Promise<T | undefined> {
    const schema = jsonSchema(req.schema);
    let lastErr: unknown;
    for (let attempt = 0; attempt <= (req.retries ?? 0); attempt++) {
      try {
        return await this.once(req, schema);
      } catch (err) {
        lastErr = err;
        if (req.signal?.aborted || (err instanceof HttpError && err.status < 500 && err.status !== 429)) break;
      }
    }
    throw lastErr;
  }

  private async once<T>(req: StructuredRequest<T>, schema: Record<string, unknown>): Promise<T | undefined> {
    const system = [req.system, req.context].filter(Boolean).join("\n\n");
    const body = (mode: ResponseFormatMode) => {
      const sys =
        mode === "json_schema"
          ? system
          : `${system}\n\nReply with one JSON object only, no other text, matching this JSON schema:\n${JSON.stringify(schema)}`;
      const tokens = /api\.openai\.com/.test(this.url) ? { max_completion_tokens: req.maxTokens } : { max_tokens: req.maxTokens };
      return {
        model: this.opts.model,
        messages: [
          { role: "system", content: sys },
          { role: "user", content: req.user },
        ],
        ...tokens,
        ...(mode === "json_schema"
          ? { response_format: { type: "json_schema", json_schema: { name: req.schemaName, schema, strict: true } } }
          : mode === "json_object"
            ? { response_format: { type: "json_object" } }
            : {}),
      };
    };

    let res = await this.post(body(this.mode), req);
    // Step down for servers without structured output.
    while (!res.ok && res.status === 400 && this.mode !== "none") {
      const text = await res.text();
      if (!/response_format|json_schema|json_object|structured|schema|not supported|unsupported/i.test(text)) throw new HttpError(res.status, text, this.name);
      this.mode = this.mode === "json_schema" ? "json_object" : "none";
      res = await this.post(body(this.mode), req);
    }
    if (!res.ok) throw new HttpError(res.status, await res.text(), this.name);

    const data = (await res.json()) as {
      choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[];
    };
    const choice = data.choices?.[0];
    if (choice?.message?.refusal) return undefined;
    const content = choice?.message?.content;
    if (!content) {
      if (choice?.finish_reason === "content_filter") return undefined;
      throw new Error(`${this.name} returned no content (finish_reason: ${choice?.finish_reason ?? "none"})`);
    }
    return parseJson(content, req.schema, this.name);
  }

  private post(body: unknown, req: StructuredRequest<unknown>): Promise<Response> {
    const signals = [AbortSignal.timeout(req.timeoutMs), ...(req.signal ? [req.signal] : [])];
    return this.fetchFn(this.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}),
        ...this.opts.headers,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.any(signals),
    });
  }
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    body: string,
    who: string,
  ) {
    super(`${who}: HTTP ${status}${body ? ` - ${summariseError(body)}` : ""}`);
  }
}

function summariseError(body: string): string {
  try {
    const j = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
    const msg = typeof j.error === "string" ? j.error : (j.error?.message ?? j.message);
    if (msg) return msg.slice(0, 300);
  } catch {
    // not JSON
  }
  return body.replace(/\s+/g, " ").slice(0, 300);
}

/** The JSON schema a provider is given for a Zod schema. */
export function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema, { target: "draft-7" }) as Record<string, unknown>;
  return rest;
}

/** Parse a model's JSON reply, tolerating code fences and text around the object. */
export function parseJson<T>(content: string, schema: z.ZodType<T>, who = "model"): T {
  let text = content.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) text = fence[1]!.trim();
  if (!text.startsWith("{")) {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) text = text.slice(start, end + 1);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`${who} returned text that is not JSON`);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new Error(`${who} returned JSON in the wrong shape: ${parsed.error.issues[0]?.message ?? "invalid"}`);
  return parsed.data;
}

/** The models an OpenAI-compatible server offers (GET /models). */
export async function listOpenAICompatibleModels(baseUrl: string, apiKey?: string, f: typeof fetch = fetch): Promise<string[]> {
  const res = await f(`${baseUrl.replace(/\/+$/, "")}/models`, {
    headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new HttpError(res.status, await res.text(), "models");
  const data = (await res.json()) as { data?: { id?: string; name?: string }[]; models?: { name?: string; id?: string }[] };
  const items = data.data ?? data.models ?? [];
  return [...new Set(items.map((m) => (m.id ?? m.name ?? "").replace(/^models\//, "")).filter(Boolean))].sort();
}
