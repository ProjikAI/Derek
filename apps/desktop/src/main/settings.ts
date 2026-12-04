import { app, safeStorage } from "electron";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AesGcmCipher } from "@just-the-ba/engine/node";
import type { WhisperModelId } from "./whisper.js";

export interface Settings {
  owner: string;
  defaultTemplate: string;
  models: { fast: string; slow: string; brief: string };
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
}

export const DEFAULT_SETTINGS: Settings = {
  owner: "local",
  defaultTemplate: "technical",
  models: { fast: "claude-haiku-5-5", slow: "claude-sonnet-5-5", brief: "claude-opus-5-5" },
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
};

export function userFile(...parts: string[]): string {
  return path.join(app.getPath("userData"), ...parts);
}

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(readFileSync(userFile("settings.json"), "utf8")) as Partial<Settings>;
    return {
      ...DEFAULT_SETTINGS,
      ...raw,
      models: { ...DEFAULT_SETTINGS.models, ...raw.models },
      whisper: { ...DEFAULT_SETTINGS.whisper, ...raw.whisper },
      hotkeys: { ...DEFAULT_SETTINGS.hotkeys, ...raw.hotkeys },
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
    models: { ...cur.models, ...patch.models },
    whisper: { ...cur.whisper, ...patch.whisper },
    hotkeys: { ...cur.hotkeys, ...patch.hotkeys },
  };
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
