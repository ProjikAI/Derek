import { app, safeStorage } from "electron";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AesGcmCipher } from "@just-the-ba/engine/node";
import { preset, type ProviderKind } from "@just-the-ba/engine";
import type { WhisperModelId } from "./whisper.js";

/** A configured model provider. Its key, if any, is sealed in the Keychain, never stored here. */
export interface ProviderConfig {
  id: string;
  kind: ProviderKind;
  name: string;
  /** For OpenAI-compatible providers. Empty means the preset's URL. */
  baseUrl: string;
}

export interface ModelRef {
  provider: string;
  model: string;
}

export type Role = "fast" | "slow" | "brief";

/** A calendar subscription link. The link itself is private, so it's sealed in the Keychain. */
export interface CalendarFeed {
  id: string;
  name: string;
}

export interface CalendarSettings {
  feeds: CalendarFeed[];
  /** Read the Mac's Calendar app (and the accounts added to it). */
  useMac: boolean;
  /** Pop up this many minutes before a meeting starts; 0 for never. */
  remindMinutes: number;
  /** Pop up when a call app starts using the microphone. */
  popOnCall: boolean;
  /** ...even when there's no meeting in the calendar. */
  popUnscheduled: boolean;
  /** Your addresses; empty means Derek guesses them from the calendars. */
  myEmails: string[];
  /** Email domain → client name, learned from the meetings you start from the calendar. */
  clientDomains: Record<string, string>;
}

export interface Settings {
  owner: string;
  defaultTemplate: string;
  /** @deprecated Claude model ids from before providers; migrated into `ai`. */
  models?: { fast: string; slow: string; brief: string };
  ai: {
    providers: ProviderConfig[];
    /** fast: live notes on every turn; slow: questions (and reading requirements); brief: after the meeting. */
    roles: Record<Role, ModelRef>;
    /** Set once the default providers have been added, so removing one later sticks. */
    seededDefaults?: boolean;
  };
  whisper: {
    model: WhisperModelId;
    /** Path to whisper-server; empty means search Homebrew and PATH. */
    binary: string;
    language: string;
  };
  retentionDays: number;
  /** Clients whose meetings never go to cloud models (the offline rules are used instead). */
  localOnlyClients: string[];
  /** Save live transcript events so the replay harness can re-run the meeting. */
  recordSegments: boolean;
  exportDir: string;
  idleEndMinutes: number;
  hotkeys: Record<"start" | "next" | "dismiss" | "dig_deeper" | "pin" | "mark_moment" | "pause", string>;
  calendar: CalendarSettings;
}

export const DEFAULT_SETTINGS: Settings = {
  owner: "local",
  defaultTemplate: "technical",
  ai: {
    // Listed from the start so they're easy to find; each needs its key before a job can use it.
    providers: [
      { id: "anthropic", kind: "anthropic", name: "Anthropic (Claude)", baseUrl: "" },
      { id: "openai", kind: "openai", name: "OpenAI", baseUrl: "" },
      { id: "openrouter", kind: "openrouter", name: "OpenRouter (many providers)", baseUrl: "" },
    ],
    roles: {
      fast: { provider: "anthropic", model: preset("anthropic").defaults!.fast },
      slow: { provider: "anthropic", model: preset("anthropic").defaults!.slow },
      brief: { provider: "anthropic", model: preset("anthropic").defaults!.brief },
    },
  },
  whisper: { model: "base.en", binary: "", language: "en" },
  retentionDays: 90,
  localOnlyClients: [],
  recordSegments: false,
  exportDir: "",
  idleEndMinutes: 5,
  hotkeys: {
    start: "Control+Alt+S",
    next: "Control+Alt+N",
    dismiss: "Control+Alt+D",
    dig_deeper: "Control+Alt+G",
    pin: "Control+Alt+P",
    mark_moment: "Control+Alt+M",
    pause: "Control+Alt+Space",
  },
  calendar: {
    feeds: [],
    useMac: false,
    remindMinutes: 1,
    popOnCall: true,
    popUnscheduled: false,
    myEmails: [],
    clientDomains: {},
  },
};

/** Settings from before providers held three Claude model ids: keep them, on Anthropic. */
function migrateAi(raw: Partial<Settings>): Settings["ai"] {
  const ai = structuredClone(DEFAULT_SETTINGS.ai);
  ai.seededDefaults = true;
  if (raw.ai?.providers?.length) {
    ai.providers = raw.ai.providers;
    // Settings saved before OpenAI and OpenRouter were listed by default: add them once.
    if (!raw.ai.seededDefaults) {
      for (const d of DEFAULT_SETTINGS.ai.providers) if (!ai.providers.some((p) => p.id === d.id)) ai.providers.push(d);
    }
  }
  if (raw.ai?.roles) Object.assign(ai.roles, raw.ai.roles);
  else if (raw.models) {
    for (const r of ["fast", "slow", "brief"] as const) if (raw.models[r]) ai.roles[r] = { provider: "anthropic", model: raw.models[r] };
  }
  return ai;
}

export function userFile(...parts: string[]): string {
  return path.join(app.getPath("userData"), ...parts);
}

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(readFileSync(userFile("settings.json"), "utf8")) as Partial<Settings>;
    return {
      ...DEFAULT_SETTINGS,
      ...raw,
      ai: migrateAi(raw),
      whisper: { ...DEFAULT_SETTINGS.whisper, ...raw.whisper },
      hotkeys: { ...DEFAULT_SETTINGS.hotkeys, ...raw.hotkeys },
      calendar: { ...structuredClone(DEFAULT_SETTINGS.calendar), ...raw.calendar },
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const cur = loadSettings();
  const next: Settings = {
    ...cur,
    ...patch,
    ai: patch.ai ? { providers: patch.ai.providers ?? cur.ai.providers, roles: { ...cur.ai.roles, ...patch.ai.roles }, seededDefaults: true } : cur.ai,
    whisper: { ...cur.whisper, ...patch.whisper },
    hotkeys: { ...cur.hotkeys, ...patch.hotkeys },
    calendar: { ...cur.calendar, ...patch.calendar },
  };
  delete next.models;
  mkdirSync(app.getPath("userData"), { recursive: true });
  writeFileSync(userFile("settings.json"), JSON.stringify(next, null, 2), { mode: 0o600 });
  return next;
}

export function exportDir(s: Settings): string {
  return s.exportDir || path.join(app.getPath("documents"), "Derek");
}

// ---- Secrets, sealed by safeStorage (the macOS Keychain). Read lazily: the first read can
// show a Keychain prompt, so never at startup. ----

function sealed(name: string): string {
  return userFile(name);
}

function readSealed(name: string): string | undefined {
  const f = sealed(name);
  if (!existsSync(f)) return undefined;
  try {
    return safeStorage.decryptString(readFileSync(f));
  } catch {
    // Sealed under another Keychain item (e.g. before the app was renamed): unreadable, so drop it.
    rmSync(f, { force: true });
    return undefined;
  }
}

function writeSealed(name: string, value: string): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("The system keychain is unavailable, so secrets cannot be stored safely.");
  mkdirSync(app.getPath("userData"), { recursive: true });
  writeFileSync(sealed(name), safeStorage.encryptString(value), { mode: 0o600 });
}

/** The sealed key file for a provider. Anthropic keeps the file name it had before providers. */
function keyFile(providerId: string): string {
  return providerId === "anthropic" ? "anthropic.key" : `key-${providerId.replace(/[^\w-]/g, "_")}.sealed`;
}

export type KeyState = "saved" | "env" | "none" | "not-needed";

export function providerKeyState(p: ProviderConfig): KeyState {
  const pre = preset(p.kind);
  if (existsSync(sealed(keyFile(p.id)))) return "saved";
  if (pre.envKey && process.env[pre.envKey]) return "env";
  return pre.needsKey ? "none" : "not-needed";
}

/** The provider's key: sealed in the Keychain, else its environment variable. Reading may prompt. */
export function getProviderKey(p: ProviderConfig): string | undefined {
  try {
    const k = readSealed(keyFile(p.id));
    if (k) return k;
  } catch {
    // fall through to the environment
  }
  const env = preset(p.kind).envKey;
  return (env && process.env[env]) || undefined;
}

export function setProviderKey(providerId: string, key: string): void {
  const k = key.trim();
  if (!k) throw new Error("Empty key");
  writeSealed(keyFile(providerId), k);
}

export function clearProviderKey(providerId: string): void {
  rmSync(sealed(keyFile(providerId)), { force: true });
}

/** Calendar subscription links are private (anyone with one can read the calendar), so they're sealed. */
function calendarFile(feedId: string): string {
  return `calendar-${feedId.replace(/[^\w-]/g, "_")}.sealed`;
}

// Automated tests on a machine with no keychain keep links in memory only (see test/e2e).
const testLinks = process.env.JTBA_TEST_MEMORY_SECRETS ? new Map<string, string>() : undefined;

export function setCalendarLink(feedId: string, url: string): void {
  if (testLinks && !safeStorage.isEncryptionAvailable()) testLinks.set(feedId, url.trim());
  else writeSealed(calendarFile(feedId), url.trim());
}

/** Reading may show a Keychain prompt, so only once calendars are being checked. */
export function getCalendarLink(feedId: string): string | undefined {
  return testLinks?.get(feedId) ?? readSealed(calendarFile(feedId));
}

export function clearCalendarLink(feedId: string): void {
  testLinks?.delete(feedId);
  rmSync(sealed(calendarFile(feedId)), { force: true });
}

export function hasSavedApiKey(): boolean {
  return existsSync(sealed("anthropic.key"));
}

/**
 * The app was called "Just the BA" before it was renamed Derek. Carry over what still works
 * under the new name: settings, downloaded models and replay recordings. Keychain-sealed files
 * (the API key, the records key) and the meetings encrypted with them cannot move, because the
 * Keychain item is per app name.
 */
export function migrateFromOldName(): void {
  try {
    const appData = app.getPath("appData");
    const oldDir = path.join(appData, "Just the BA");
    const newDir = app.getPath("userData");
    if (!existsSync(oldDir) || existsSync(path.join(newDir, "settings.json")) || existsSync(path.join(newDir, "models"))) return;
    mkdirSync(newDir, { recursive: true });
    for (const name of ["settings.json", "models", "recordings"]) {
      const from = path.join(oldDir, name);
      if (existsSync(from)) renameSync(from, path.join(newDir, name));
    }
  } catch {
    // best effort
  }
}

export function getApiKey(): string | undefined {
  try {
    const k = readSealed("anthropic.key");
    if (k) return k;
  } catch {
    // fall through to the environment
  }
  return process.env.ANTHROPIC_API_KEY || undefined;
}

export function setApiKey(key: string): void {
  const k = key.trim();
  if (!k) throw new Error("Empty key");
  writeSealed("anthropic.key", k);
}

export function clearApiKey(): void {
  rmSync(sealed("anthropic.key"), { force: true });
}

/** The data-at-rest key for meeting records. */
export function loadCipher(): AesGcmCipher {
  // Automated end-to-end test on a machine with no keychain: a throwaway key held in memory.
  if (process.env.JTBA_E2E_OUT && !safeStorage.isEncryptionAvailable()) {
    return new AesGcmCipher(process.env.JTBA_E2E_RECORDS_KEY || AesGcmCipher.generateKey());
  }
  if (!safeStorage.isEncryptionAvailable()) throw new Error("The system keychain is unavailable: refusing to store transcripts unencrypted.");
  let key = readSealed("records.key");
  if (!key) {
    key = AesGcmCipher.generateKey();
    writeSealed("records.key", key);
  }
  return new AesGcmCipher(key);
}
