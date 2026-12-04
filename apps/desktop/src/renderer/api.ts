import type { Brief, PanelAction, PanelState, Template } from "@just-the-ba/engine";

export interface TemplateEntry extends Template {
  source: "built-in" | "edited" | "custom";
}

export type Channel = "mic" | "system";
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
  apiKey: "saved" | "env" | "none";
  capture: Record<Channel, CaptureState>;
  session?: { id: string; title: string; startedAt: number; paused: boolean; simulate?: string };
  ending: boolean;
  stats?: TranscriberStats;
  exportDir: string;
}

export interface Settings {
  owner: string;
  defaultTemplate: string;
  models: { fast: string; slow: string; brief: string };
  whisper: { model: WhisperModelId; binary: string; language: string };
  retentionDays: number;
  localOnlyClients: string[];
  recordSegments: boolean;
  exportDir: string;
  idleEndMinutes: number;
  hotkeys: Record<string, string>;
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
  setSettings(patch: Partial<Settings>): Promise<Settings>;
  setApiKey(key: string): Promise<void>;
  clearApiKey(): Promise<void>;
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
  }): Promise<{ id: string }>;
  chooseContext(): Promise<(ContextDoc | { name: string; error: string })[]>;
  clientHistory(client: string): Promise<ClientHistory | undefined>;
  chooseRecording(): Promise<string | undefined>;
  end(): Promise<void>;
  sessions(): Promise<SessionRow[]>;
  deleteSession(id: string): Promise<void>;
  openBriefs(): Promise<string>;
  openLog(): Promise<string>;
  openPrivacy(which: "microphone" | "screen"): Promise<void>;
}

declare global {
  interface Window {
    jtba: JtbaApi;
  }
}

export const api = (): JtbaApi => window.jtba;
