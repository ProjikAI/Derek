// Model providers: which model runs each role, their keys, and building the engine's models.
import Anthropic from "@anthropic-ai/sdk";
import { isLocalUrl, preset, PROVIDER_PRESETS, type EngineModels, type ProviderKind } from "@just-the-ba/engine";
import {
  AnthropicLlm,
  listAnthropicModels,
  listOpenAICompatibleModels,
  LlmBriefWriter,
  LlmExtractor,
  LlmQuestioner,
  LlmRequirements,
  OpenAICompatibleLlm,
  type LlmClient,
} from "@just-the-ba/engine/anthropic";
import { z } from "zod";
import { getProviderKey, loadSettings, providerKeyState, saveSettings, type KeyState, type ModelRef, type ProviderConfig, type Role, type Settings } from "./settings.js";

export const ROLES: Role[] = ["fast", "slow", "brief"];

export function providerUrl(p: ProviderConfig): string {
  return p.baseUrl.trim() || preset(p.kind).baseUrl;
}

/** Runs on this computer, so a local-only client's meeting may use it. */
export function isLocalProvider(p: ProviderConfig): boolean {
  return p.kind !== "anthropic" && (preset(p.kind).local || isLocalUrl(providerUrl(p)));
}

function findProvider(s: Settings, id: string): ProviderConfig | undefined {
  return s.ai.providers.find((p) => p.id === id);
}

/** Why a role cannot run, or undefined if it can. Never reads a key (no Keychain prompt). */
function roleProblem(s: Settings, ref: ModelRef): string | undefined {
  const p = findProvider(s, ref.provider);
  if (!p) return "Choose a provider";
  if (!ref.model.trim()) return "Choose a model";
  if (p.kind !== "anthropic" && !providerUrl(p)) return `Set ${p.name}'s server address`;
  if (providerKeyState(p) === "none") return `Add a key for ${p.name}`;
  return undefined;
}

function client(p: ProviderConfig, model: string, key: string | undefined, anthropicClients: Map<string, Anthropic>): LlmClient {
  if (p.kind === "anthropic") {
    let c = anthropicClients.get(p.id);
    if (!c) anthropicClients.set(p.id, (c = new Anthropic({ apiKey: key })));
    return new AnthropicLlm({ client: c, model });
  }
  return new OpenAICompatibleLlm({
    baseUrl: providerUrl(p),
    model,
    apiKey: key,
    provider: p.kind === "custom" ? p.name.toLowerCase().replace(/\s+/g, "-") : p.kind,
    headers: p.kind === "openrouter" ? { "X-Title": "Derek" } : undefined,
  });
}

/**
 * The engine's models for a meeting. A role that cannot run (no key, no model) is left out, and
 * the engine uses its offline rules for it. For a local-only client, only providers on this
 * computer are used.
 */
export function buildModels(s: Settings, localOnly: boolean): { models: Partial<EngineModels>; used: Record<Role, string> } {
  const anthropicClients = new Map<string, Anthropic>();
  const keys = new Map<string, string | undefined>();
  const llms: Partial<Record<Role, LlmClient>> = {};
  const used = { fast: "offline rules", slow: "offline rules", brief: "offline rules" } as Record<Role, string>;
  for (const role of ROLES) {
    const ref = s.ai.roles[role];
    const p = findProvider(s, ref.provider);
    if (!p || roleProblem(s, ref)) continue;
    if (localOnly && !isLocalProvider(p)) continue;
    if (!keys.has(p.id)) keys.set(p.id, getProviderKey(p));
    const key = keys.get(p.id);
    if (preset(p.kind).needsKey && !key) continue;
    llms[role] = client(p, ref.model.trim(), key, anthropicClients);
    used[role] = llms[role]!.name;
  }
  return {
    models: {
      ...(llms.fast ? { extractor: new LlmExtractor(llms.fast) } : {}),
      ...(llms.slow ? { questioner: new LlmQuestioner(llms.slow), requirements: new LlmRequirements(llms.slow) } : {}),
      ...(llms.brief ? { briefWriter: new LlmBriefWriter(llms.brief) } : {}),
    },
    used,
  };
}

// ---------------------------------------------------------------- status for the UI

export interface ProviderStatus extends ProviderConfig {
  label: string;
  url: string;
  keyState: KeyState;
  needsKey: boolean;
  local: boolean;
  keyUrl?: string;
  defaults?: { fast: string; slow: string; brief: string };
}

export interface AiStatus {
  providers: ProviderStatus[];
  roles: Record<Role, ModelRef & { problem?: string; providerName?: string; local: boolean }>;
  /** Every role can run. */
  ready: boolean;
  /** No role can run: the meeting would use the offline rules throughout. */
  none: boolean;
  summary: string;
  presets: { kind: ProviderKind; label: string; local: boolean }[];
}

export function aiStatus(s: Settings = loadSettings()): AiStatus {
  const providers: ProviderStatus[] = s.ai.providers.map((p) => {
    const pre = preset(p.kind);
    return { ...p, label: pre.label, url: providerUrl(p), keyState: providerKeyState(p), needsKey: pre.needsKey, local: isLocalProvider(p), keyUrl: pre.keyUrl, defaults: pre.defaults };
  });
  const roles = {} as AiStatus["roles"];
  for (const r of ROLES) {
    const ref = s.ai.roles[r];
    const p = findProvider(s, ref.provider);
    roles[r] = { ...ref, problem: roleProblem(s, ref), providerName: p?.name, local: !!p && isLocalProvider(p) };
  }
  const ok = ROLES.filter((r) => !roles[r].problem);
  const names = [...new Set(ok.map((r) => roles[r].providerName!))];
  const summary = !ok.length ? "No AI model set up (offline rules)" : `${names.join(" + ")}${ok.length < ROLES.length ? " (some roles use offline rules)" : ""}`;
  return {
    providers,
    roles,
    ready: ok.length === ROLES.length,
    none: ok.length === 0,
    summary,
    presets: PROVIDER_PRESETS.map((p) => ({ kind: p.kind, label: p.label, local: p.local })),
  };
}

// ---------------------------------------------------------------- changes from the UI

export function addProvider(kind: ProviderKind): ProviderStatus {
  const s = loadSettings();
  const pre = preset(kind);
  let id: string = kind;
  for (let n = 2; s.ai.providers.some((p) => p.id === id); n++) id = `${kind}-${n}`;
  const name = s.ai.providers.some((p) => p.kind === kind) ? `${pre.label} ${id.split("-").pop()}` : pre.label;
  const p: ProviderConfig = { id, kind, name, baseUrl: "" };
  const providers = [...s.ai.providers, p];
  // A first provider with known models takes over any role whose provider is missing a key.
  const roles = { ...s.ai.roles };
  if (pre.defaults) {
    for (const r of ROLES) if (roleProblem(s, roles[r])) roles[r] = { provider: id, model: pre.defaults[r] };
  }
  saveSettings({ ai: { providers, roles } });
  return aiStatus().providers.find((x) => x.id === id)!;
}

export function updateProvider(id: string, patch: { name?: string; baseUrl?: string }): void {
  const s = loadSettings();
  const providers = s.ai.providers.map((p) =>
    p.id === id
      ? { ...p, ...(patch.name !== undefined ? { name: patch.name.trim() || p.name } : {}), ...(patch.baseUrl !== undefined ? { baseUrl: cleanUrl(patch.baseUrl) } : {}) }
      : p,
  );
  saveSettings({ ai: { providers, roles: s.ai.roles } });
}

function cleanUrl(url: string): string {
  const u = url.trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) throw new Error("The server address must start with http:// or https://");
  return u;
}

export function removeProvider(id: string): void {
  const s = loadSettings();
  const using = ROLES.filter((r) => s.ai.roles[r].provider === id);
  if (using.length) throw new Error(`Choose another provider for ${using.map(roleName).join(", ")} first.`);
  saveSettings({ ai: { providers: s.ai.providers.filter((p) => p.id !== id), roles: s.ai.roles } });
}

export function setRole(role: Role, ref: ModelRef): void {
  if (!ROLES.includes(role)) throw new Error("Unknown role");
  const s = loadSettings();
  saveSettings({ ai: { providers: s.ai.providers, roles: { ...s.ai.roles, [role]: { provider: ref.provider, model: ref.model.trim() } } } });
}

export function roleName(r: Role): string {
  return r === "fast" ? "live notes" : r === "slow" ? "questions" : "the brief";
}

/** The models a provider offers, for the model pickers. */
export async function listModels(id: string): Promise<string[]> {
  const s = loadSettings();
  const p = findProvider(s, id);
  if (!p) throw new Error("Unknown provider");
  const key = getProviderKey(p);
  if (preset(p.kind).needsKey && !key) throw new Error(`Add a key for ${p.name} first.`);
  if (p.kind === "anthropic") return listAnthropicModels(new Anthropic({ apiKey: key }));
  const url = providerUrl(p);
  if (!url) throw new Error(`Set ${p.name}'s server address first.`);
  try {
    return await listOpenAICompatibleModels(url, key);
  } catch (err) {
    if (isLocalProvider(p) && /fetch failed|ECONNREFUSED/i.test(String(err))) {
      throw new Error(`Nothing is answering at ${url}. Is ${p.kind === "ollama" ? "Ollama" : p.kind === "lmstudio" ? "LM Studio's server" : "the server"} running?`);
    }
    throw err;
  }
}

/** One small real request on a role's model, to check the key, model and structured output. */
export async function testRole(role: Role): Promise<{ ok: true; ms: number; model: string } | { ok: false; error: string }> {
  const s = loadSettings();
  const ref = s.ai.roles[role];
  const problem = roleProblem(s, ref);
  if (problem) return { ok: false, error: problem };
  const p = findProvider(s, ref.provider)!;
  const llm = client(p, ref.model, getProviderKey(p), new Map());
  const t0 = Date.now();
  try {
    const out = await llm.structured({
      system: "You check that a connection works.",
      user: 'Reply with {"ok": true, "word": "ready"}.',
      schema: z.object({ ok: z.boolean(), word: z.string() }),
      schemaName: "check",
      maxTokens: 200,
      effort: "low",
      timeoutMs: 60_000,
    });
    if (!out) return { ok: false, error: "The model declined to answer." };
    return { ok: true, ms: Date.now() - t0, model: llm.name };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: /fetch failed|ECONNREFUSED/i.test(msg) ? `Nothing is answering at ${providerUrl(p)}.` : msg };
  }
}
