import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DiscoveryMap } from "../src/map.js";
import { listOpenAICompatibleModels, OpenAICompatibleLlm, parseJson } from "../src/llm.js";
import { LlmExtractor } from "../src/prompts.js";
import { isLocalUrl, preset } from "../src/providers.js";
import { getTemplate } from "../src/templates.js";

type Call = { url: string; headers: Record<string, string>; body: Record<string, unknown> };

/** A fake chat-completions server: returns each queued reply in turn. */
function server(replies: { status?: number; body: unknown }[]) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : {} });
    const r = replies.shift() ?? { status: 500, body: "no more replies" };
    const text = typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    return new Response(text, { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const answer = (content: string) => ({ body: { choices: [{ message: { content }, finish_reason: "stop" }] } });
const Schema = z.object({ items: z.array(z.object({ n: z.number() })) });
const req = { system: "sys", context: "ctx", user: "hi", schema: Schema, schemaName: "items", maxTokens: 100, effort: "low" as const, timeoutMs: 5000 };

describe("OpenAI-compatible models", () => {
  it("asks for strict JSON-schema output and parses the reply", async () => {
    const { f, calls } = server([answer('{"items":[{"n":1}]}')]);
    const llm = new OpenAICompatibleLlm({ baseUrl: "https://api.groq.com/openai/v1/", model: "m1", apiKey: "k", provider: "groq", fetch: f });
    expect(await llm.structured(req)).toEqual({ items: [{ n: 1 }] });
    expect(llm.name).toBe("groq:m1");
    const c = calls[0]!;
    expect(c.url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(c.headers.authorization).toBe("Bearer k");
    expect(c.body.max_tokens).toBe(100);
    expect(c.body.messages).toEqual([
      { role: "system", content: "sys\n\nctx" },
      { role: "user", content: "hi" },
    ]);
    const rf = c.body.response_format as { type: string; json_schema: { name: string; strict: boolean; schema: Record<string, unknown> } };
    expect(rf.type).toBe("json_schema");
    expect(rf.json_schema.strict).toBe(true);
    expect(rf.json_schema.schema.$schema).toBeUndefined();
    expect(rf.json_schema.schema.additionalProperties).toBe(false);
  });

  it("uses max_completion_tokens on OpenAI itself", async () => {
    const { f, calls } = server([answer('{"items":[]}')]);
    await new OpenAICompatibleLlm({ baseUrl: "https://api.openai.com/v1", model: "m", apiKey: "k", fetch: f }).structured(req);
    expect(calls[0]!.body.max_completion_tokens).toBe(100);
    expect(calls[0]!.body.max_tokens).toBeUndefined();
  });

  it("steps down to JSON mode, then plain prompting, for servers without structured output, and remembers", async () => {
    const { f, calls } = server([
      { status: 400, body: { error: { message: "response_format json_schema is not supported" } } },
      { status: 400, body: { error: { message: "json_object not supported for this model" } } },
      answer('Sure! ```json\n{"items":[{"n":2}]}\n```'),
      answer('{"items":[]}'),
    ]);
    const llm = new OpenAICompatibleLlm({ baseUrl: "http://localhost:11434/v1", model: "llama", fetch: f });
    expect(await llm.structured(req)).toEqual({ items: [{ n: 2 }] });
    expect(calls.map((c) => (c.body.response_format as { type?: string } | undefined)?.type)).toEqual(["json_schema", "json_object", undefined]);
    expect(String((calls[2]!.body.messages as { content: string }[])[0]!.content)).toContain("matching this JSON schema");
    expect(calls[0]!.headers.authorization).toBeUndefined();
    await llm.structured(req);
    expect((calls[3]!.body.response_format as unknown) ?? "none").toBe("none");
  });

  it("reports HTTP errors with the provider's message and never the key", async () => {
    const { f } = server([{ status: 401, body: { error: { message: "Invalid API key" } } }]);
    const llm = new OpenAICompatibleLlm({ baseUrl: "https://api.x.ai/v1", model: "g", apiKey: "secret-key", provider: "xai", fetch: f });
    const err = await llm.structured(req).catch((e: Error) => e);
    expect(String(err)).toContain("xai:g: HTTP 401 - Invalid API key");
    expect(String(err)).not.toContain("secret-key");
  });

  it("retries server errors but not client errors", async () => {
    const { f, calls } = server([{ status: 503, body: "busy" }, answer('{"items":[]}')]);
    const llm = new OpenAICompatibleLlm({ baseUrl: "https://x/v1", model: "m", fetch: f });
    expect(await llm.structured({ ...req, retries: 1 })).toEqual({ items: [] });
    expect(calls).toHaveLength(2);
    const s2 = server([{ status: 404, body: "no such model" }, answer('{"items":[]}')]);
    await expect(new OpenAICompatibleLlm({ baseUrl: "https://x/v1", model: "m", fetch: s2.f }).structured({ ...req, retries: 1 })).rejects.toThrow(/404/);
    expect(s2.calls).toHaveLength(1);
  });

  it("treats a refusal as no answer", async () => {
    const { f } = server([{ body: { choices: [{ message: { content: null, refusal: "I can't help with that" } }] } }]);
    expect(await new OpenAICompatibleLlm({ baseUrl: "https://x/v1", model: "m", fetch: f }).structured(req)).toBeUndefined();
  });

  it("rejects JSON in the wrong shape", () => {
    expect(() => parseJson('{"items":[{"n":"one"}]}', Schema)).toThrow(/wrong shape/);
    expect(() => parseJson("no json here", Schema)).toThrow(/not JSON/);
  });

  it("drives the engine's extractor like any other model", async () => {
    const { f, calls } = server([
      answer(JSON.stringify({ slot_updates: [{ slot: "problem/pain", status: "answered", summary: "Month end takes 9 days", confidence: 0.9 }], gap_signals: [] })),
    ]);
    const x = new LlmExtractor(new OpenAICompatibleLlm({ baseUrl: "https://x/v1", model: "m", fetch: f }));
    const template = getTemplate("technical");
    const r = await x.extract({
      template,
      map: new DiscoveryMap(template, "s", "o"),
      turn: { speaker: "them", channel: "system", isMe: false, text: "Month end takes nine days.", segments: [3], start: 0, end: 1, endedAt: 1 },
      context: [],
      participants: [],
    });
    expect(r.slotUpdates).toEqual([{ dimensionId: "problem", slotKey: "pain", status: "answered", summary: "Month end takes 9 days", confidence: 0.9 }]);
    expect(String((calls[0]!.body.messages as { content: string }[])[0]!.content)).toContain("Engagement template: Technical engagement");
  });

  it("lists a server's models", async () => {
    const { f, calls } = server([{ body: { data: [{ id: "b" }, { id: "a" }, { id: "models/gemini-x" }] } }]);
    expect(await listOpenAICompatibleModels("https://x/v1/", "k", f)).toEqual(["a", "b", "gemini-x"]);
    expect(calls[0]!.url).toBe("https://x/v1/models");
  });

  it("knows which servers are local", () => {
    expect(isLocalUrl("http://localhost:11434/v1")).toBe(true);
    expect(isLocalUrl("http://127.0.0.1:1234/v1")).toBe(true);
    expect(isLocalUrl("https://api.openai.com/v1")).toBe(false);
    expect(isLocalUrl("not a url")).toBe(false);
    expect(preset("ollama").local).toBe(true);
    expect(preset("anthropic").defaults?.slow).toBeTruthy();
  });
});
