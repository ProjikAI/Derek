// Model providers Derek can use. No SDK or network code here, so the UI can import it.

export type ProviderKind =
  | "anthropic"
  | "openai"
  | "google"
  | "openrouter"
  | "groq"
  | "mistral"
  | "deepseek"
  | "xai"
  | "together"
  | "fireworks"
  | "ollama"
  | "lmstudio"
  | "custom";

export interface ProviderPreset {
  kind: ProviderKind;
  label: string;
  /** OpenAI-compatible base URL (ends before /chat/completions). Empty for Anthropic and custom. */
  baseUrl: string;
  /** Needs an API key. Local servers do not. */
  needsKey: boolean;
  /** Runs on this computer: transcripts never leave it. */
  local: boolean;
  /** Environment variable read when no key is saved. */
  envKey?: string;
  /** Where to get a key, shown in settings. */
  keyUrl?: string;
  /** Suggested models per role. Only for providers whose ids are stable; others list from the API. */
  defaults?: { fast: string; slow: string; brief: string };
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    kind: "anthropic",
    label: "Anthropic (Claude)",
    baseUrl: "",
    needsKey: true,
    local: false,
    envKey: "ANTHROPIC_API_KEY",
    keyUrl: "https://console.anthropic.com/settings/keys",
    defaults: { fast: "claude-haiku-5-5", slow: "claude-sonnet-5-5", brief: "claude-opus-5-5" },
  },
  { kind: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", needsKey: true, local: false, envKey: "OPENAI_API_KEY", keyUrl: "https://platform.openai.com/api-keys" },
  {
    kind: "google",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    needsKey: true,
    local: false,
    envKey: "GEMINI_API_KEY",
    keyUrl: "https://aistudio.google.com/apikey",
  },
  { kind: "openrouter", label: "OpenRouter (many providers)", baseUrl: "https://openrouter.ai/api/v1", needsKey: true, local: false, envKey: "OPENROUTER_API_KEY", keyUrl: "https://openrouter.ai/keys" },
  { kind: "groq", label: "Groq", baseUrl: "https://api.groq.com/openai/v1", needsKey: true, local: false, envKey: "GROQ_API_KEY", keyUrl: "https://console.groq.com/keys" },
  { kind: "mistral", label: "Mistral", baseUrl: "https://api.mistral.ai/v1", needsKey: true, local: false, envKey: "MISTRAL_API_KEY", keyUrl: "https://console.mistral.ai/api-keys" },
  { kind: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", needsKey: true, local: false, envKey: "DEEPSEEK_API_KEY", keyUrl: "https://platform.deepseek.com/api_keys" },
  { kind: "xai", label: "xAI (Grok)", baseUrl: "https://api.x.ai/v1", needsKey: true, local: false, envKey: "XAI_API_KEY", keyUrl: "https://console.x.ai" },
  { kind: "together", label: "Together AI", baseUrl: "https://api.together.xyz/v1", needsKey: true, local: false, envKey: "TOGETHER_API_KEY", keyUrl: "https://api.together.ai/settings/api-keys" },
  { kind: "fireworks", label: "Fireworks AI", baseUrl: "https://api.fireworks.ai/inference/v1", needsKey: true, local: false, envKey: "FIREWORKS_API_KEY", keyUrl: "https://fireworks.ai/account/api-keys" },
  { kind: "ollama", label: "Ollama (on this Mac)", baseUrl: "http://localhost:11434/v1", needsKey: false, local: true },
  { kind: "lmstudio", label: "LM Studio (on this Mac)", baseUrl: "http://localhost:1234/v1", needsKey: false, local: true },
  { kind: "custom", label: "Other OpenAI-compatible server", baseUrl: "", needsKey: false, local: false },
];

export function preset(kind: ProviderKind): ProviderPreset {
  return PROVIDER_PRESETS.find((p) => p.kind === kind) ?? PROVIDER_PRESETS[PROVIDER_PRESETS.length - 1]!;
}

/** A base URL on this computer: requests never leave it. */
export function isLocalUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]" || h.endsWith(".localhost");
  } catch {
    return false;
  }
}

