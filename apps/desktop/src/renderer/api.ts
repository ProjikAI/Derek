import type { Brief, PanelAction, PanelState, Template } from "@just-the-ba/engine";
import type { EventSummary, MeetingPrefill } from "../calendar/types.js";

export type { EventSummary, MeetingPrefill };

export interface TemplateEntry extends Template {
  source: "built-in" | "edited" | "custom";
}

export type Channel = "mic" | "system";
export type Role = "fast" | "slow" | "brief";

export interface ProviderStatus {
  id: string;
  kind: string;
  name: string;
  baseUrl: string;
  label: string;
  url: string;
  keyState: "saved" | "env" | "none" | "not-needed";
  needsKey: boolean;
  local: boolean;
  keyUrl?: string;
  defaults?: Record<Role, string>;
}

export interface AiStatus {
  providers: ProviderStatus[];
  roles: Record<Role, { provider: string; model: string; problem?: string; providerName?: string; local: boolean }>;
  ready: boolean;
  none: boolean;
  summary: string;
  presets: { kind: string; label: string; local: boolean }[];
}

export interface ContextDoc {
  name: string;
  text: string;
}

export interface ClientHistory {
  meetings: { id: string; title: string; startedAt: number; hasBrief: boolean }[];
  facts: number;
  briefs: number;
}

export type CaptureState = string; // "off" | "starting" | "on" | an error message
export type WhisperModelId = "base.en" | "small.en" | "medium.en" | "small";

export interface TranscriberStats {
  utterances: number;
  dropped: { short: number; empty: number; hallucination: number; echo: number; error: number };
  queue: number;
  lastLatencyMs?: number;
  level: Record<Channel, number>;
  speaking: Record<Channel, boolean>;
}

export interface AppStatus {
  platform: string;
  whisper: {
    state: "missing-binary" | "missing-model" | "stopped" | "starting" | "ready" | "error";
    error?: string;
    binary?: string;
    model: string;
    modelId: WhisperModelId;
    modelPresent: boolean;
  };
  download?: { id: WhisperModelId; received: number; total: number };
  downloadError?: string;
  ai: AiStatus;
  capture: Record<Channel, CaptureState>;
  session?: { id: string; title: string; startedAt: number; paused: boolean; simulate?: string };
  ending: boolean;
  stats?: TranscriberStats;
  exportDir: string;
}

export interface CalendarSettings {
  feeds: { id: string; name: string }[];
  useMac: boolean;
  remindMinutes: number;
  popOnCall: boolean;
  popUnscheduled: boolean;
  myEmails: string[];
  clientDomains: Record<string, string>;
}

export interface CalendarStatus {
  sources: { id: string; name: string; kind: "link" | "mac"; checkedAt?: number; meetings?: number; error?: string }[];
  mac: { available: boolean; access?: "granted" | "denied" | "not-determined" };
  detection: { available: boolean; reason?: string };
  upcoming: EventSummary[];
  me: { emails: string[]; guessed: boolean };
}

export interface PromptInfo {
  kind: "reminder" | "call";
  eventId?: string;
  title: string;
  start?: number;
  client?: string;
  app?: string;
  people: string[];
  /** Start Derek opens the form first, to check a guessed client name. */
  checkFirst?: boolean;
}

export interface Settings {
  owner: string;
  defaultTemplate: string;
  whisper: { model: WhisperModelId; binary: string; language: string };
  retentionDays: number;
  localOnlyClients: string[];
  recordSegments: boolean;
  exportDir: string;
  idleEndMinutes: number;
  hotkeys: Record<string, string>;
  calendar: CalendarSettings;
}

export interface SessionRow {
  id: string;
  title: string;
  client?: string;
  startedAt: number;
}

export interface JtbaApi {
  subscribe(cb: (s: PanelState) => void): () => void;
  send(a: PanelAction): void;
  onBrief(cb: (b: Brief) => void): () => void;
  copy(text: string): Promise<void>;

  captureConfig(): Promise<{ simulate?: Uint8Array; simulateName?: string; paused: boolean }>;
  audio(channel: Channel, samples: Float32Array): void;
  captureStatus(channel: Channel, state: string): void;
  simulationEnded(): void;
  onCapturePaused(cb: (paused: boolean) => void): () => void;

  status(): Promise<AppStatus>;
  onStatus(cb: (s: AppStatus) => void): () => void;
  onError(cb: (msg: string) => void): () => void;
  templates(): Promise<TemplateEntry[]>;
  saveTemplate(t: Template): Promise<TemplateEntry>;
  deleteTemplate(id: string): Promise<void>;
  getSettings(): Promise<Settings>;
  /** `calendar` may be partial: only the preferences that changed. */
  setSettings(patch: Partial<Omit<Settings, "calendar">> & { calendar?: Partial<CalendarSettings> }): Promise<Settings>;
  addProvider(kind: string): Promise<ProviderStatus>;
  updateProvider(id: string, patch: { name?: string; baseUrl?: string }): Promise<void>;
  removeProvider(id: string): Promise<void>;
  setProviderKey(id: string, key: string): Promise<void>;
  clearProviderKey(id: string): Promise<void>;
  setRole(role: Role, ref: { provider: string; model: string }): Promise<void>;
  listModels(id: string): Promise<string[]>;
  testRole(role: Role): Promise<{ ok: true; ms: number; model: string } | { ok: false; error: string }>;
  downloadModel(id: WhisperModelId): Promise<void>;
  cancelDownload(): Promise<void>;
  chooseWhisperServer(): Promise<Settings>;
  testWhisper(): Promise<boolean>;
  start(opts: {
    title?: string;
    client?: string;
    templateId?: string;
    simulate?: string;
    context?: ContextDoc[];
    usePrevious?: boolean;
    calendarEventId?: string;
  }): Promise<{ id: string }>;
  chooseContext(): Promise<(ContextDoc | { name: string; error: string })[]>;
  clientHistory(client: string): Promise<ClientHistory | undefined>;
  chooseRecording(): Promise<string | undefined>;
  end(): Promise<void>;
  sessions(): Promise<SessionRow[]>;
  deleteSession(id: string): Promise<void>;
  openBriefs(): Promise<string>;
  openLog(): Promise<string>;
  openPrivacy(which: "microphone" | "screen" | "calendars"): Promise<void>;
  calendar(): Promise<CalendarStatus>;
  onCalendar(cb: (c: CalendarStatus) => void): () => void;
  addCalendar(name: string, link: string): Promise<CalendarStatus>;
  removeCalendar(id: string): Promise<CalendarStatus>;
  refreshCalendar(): Promise<CalendarStatus>;
  setMacCalendar(on: boolean): Promise<CalendarStatus>;
  calendarPrefill(id: string): Promise<MeetingPrefill | undefined>;
  forgetClientDomain(domain: string): Promise<Settings>;
  onPrefill(cb: (p: MeetingPrefill | null) => void): () => void;

  prompt(): Promise<PromptInfo | undefined>;
  onPrompt(cb: (p: PromptInfo) => void): () => void;
  promptAction(action: "start" | "details" | "dismiss"): Promise<void>;
}

declare global {
  interface Window {
    jtba: JtbaApi;
  }
}

export const api = (): JtbaApi => window.jtba;
