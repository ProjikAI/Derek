import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { LlmClient, StructuredRequest } from "./llm.js";
import { LlmBriefWriter, LlmExtractor, LlmQuestioner, LlmRequirements } from "./prompts.js";

export * from "./llm.js";
export * from "./prompts.js";

/**
 * Claude, through the Anthropic SDK. Default models follow the spec: a small fast model for
 * extraction, a stronger one for questions, and the most capable default model for the brief.
 */
export const DEFAULT_MODELS = {
  fast: "claude-haiku-5-5",
  slow: "claude-sonnet-5-5",
  brief: "claude-opus-5-5",
} as const;

type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface AnthropicModelOptions {
  client?: Anthropic;
  model?: string;
  effort?: Effort;
  /** Per-request timeout in ms. Live loops fail fast and fall back rather than wait. */
  timeoutMs?: number;
  /**
   * Server-side refusal fallback. On by default for models that support it (Sonnet 5.5, Opus 5.5):
   * if the model declines, the API re-runs the request on a fallback model inside the same call.
   */
  refusalFallback?: boolean;
}

const FALLBACK_BETA = "server-side-fallback-2026-07-01";

function supportsServerFallback(model: string): boolean {
  return /^claude-(sonnet-5-5|opus-5-5|opus-5|fable-5-[12])$/.test(model);
}

function fallbackParams(model: string, enabled: boolean) {
  return enabled && supportsServerFallback(model) ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {};
}

export class AnthropicLlm implements LlmClient {
  readonly name: string;
  readonly model: string;
  private readonly client: Anthropic;
  private readonly fallback: boolean;
  private readonly effort?: Effort;

  constructor(opts: { client?: Anthropic; model: string; refusalFallback?: boolean; effort?: Effort }) {
    this.client = opts.client ?? new Anthropic();
    this.model = opts.model;
    this.fallback = opts.refusalFallback ?? true;
    this.effort = opts.effort;
    this.name = `anthropic:${this.model}`;
  }

  async structured<T>(req: StructuredRequest<T>): Promise<T | undefined> {
    const response = await this.client.beta.messages.parse(
      {
        model: this.model,
        max_tokens: req.maxTokens,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        output_config: { effort: this.effort ?? req.effort, format: betaZodOutputFormat(req.schema as any) },
        ...fallbackParams(this.model, this.fallback),
        system: req.context
          ? [
              { type: "text", text: req.system },
              // Template and prep stay the same all meeting: cache them.
              { type: "text", text: req.context, cache_control: { type: "ephemeral" } },
            ]
          : req.system,
        messages: [{ role: "user", content: req.user }],
      },
      { timeout: req.timeoutMs, maxRetries: req.retries ?? 0, signal: req.signal },
    );
    if (response.stop_reason === "refusal") return undefined;
    if (!response.parsed_output) throw new Error(`${this.name} returned no answer (stop_reason: ${response.stop_reason})`);
    return response.parsed_output as T;
  }
}

/** Claude models available to this key, newest first. */
export async function listAnthropicModels(client: Anthropic): Promise<string[]> {
  const ids: string[] = [];
  for await (const m of client.models.list()) ids.push(m.id);
  return ids;
}

const llm = (opts: AnthropicModelOptions, fallbackModel: string) =>
  new AnthropicLlm({ client: opts.client, model: opts.model ?? fallbackModel, refusalFallback: opts.refusalFallback, effort: opts.effort });
const role = (opts: AnthropicModelOptions) => ({ timeoutMs: opts.timeoutMs });

export class AnthropicExtractor extends LlmExtractor {
  constructor(opts: AnthropicModelOptions = {}) {
    super(llm(opts, DEFAULT_MODELS.fast), role(opts));
  }
}
export class AnthropicQuestioner extends LlmQuestioner {
  constructor(opts: AnthropicModelOptions = {}) {
    super(llm(opts, DEFAULT_MODELS.slow), role(opts));
  }
}
export class AnthropicBriefWriter extends LlmBriefWriter {
  constructor(opts: AnthropicModelOptions = {}) {
    super(llm(opts, DEFAULT_MODELS.brief), role(opts));
  }
}
export class AnthropicRequirements extends LlmRequirements {
  constructor(opts: AnthropicModelOptions = {}) {
    super(llm(opts, DEFAULT_MODELS.slow), role(opts));
  }
}

/** The engine's models on Claude, with one shared client. */
export function anthropicModels(opts: { client?: Anthropic; fast?: string; slow?: string; brief?: string } = {}) {
  const client = opts.client ?? new Anthropic();
  return {
    extractor: new AnthropicExtractor({ client, model: opts.fast }),
    questioner: new AnthropicQuestioner({ client, model: opts.slow }),
    briefWriter: new AnthropicBriefWriter({ client, model: opts.brief }),
    requirements: new AnthropicRequirements({ client, model: opts.slow }),
  };
}
