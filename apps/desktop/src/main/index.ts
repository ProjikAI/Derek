// Derek: Electron main process.
//
// Pipeline: capture window (mic + the call's system audio, 16 kHz) -> IPC -> LiveTranscriber
// (segments speech, sends each utterance to a local whisper-server) -> QuestionEngine ->
// ask-next panel. After the meeting, the engine writes the brief and follow-up email.

import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  screen,
  session as electronSession,
  shell,
  systemPreferences,
} from "electron";
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync, type WriteStream } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import {
  QuestionEngine,
  carriedOverQuestions,
  priorContext,
  getTemplate,
  newSession,
  type Brief,
  type Channel,
  type PanelAction,
  type PanelState,
  type PrepItem,
  type Session,
  type ProviderKind,
  type TranscriptEvent,
} from "@just-the-ba/engine";
import { FileStore } from "@just-the-ba/engine/node";
import { LiveTranscriber, type TranscriberStats } from "../audio/transcriber.js";
import {
  clearProviderKey,
  exportDir,
  loadCipher,
  loadSettings,
  migrateFromOldName,
  saveSettings,
  setProviderKey,
  userFile,
  type ModelRef,
  type Role,
  type Settings,
} from "./settings.js";
import { addProvider, aiStatus, buildModels, listModels, removeProvider, setRole, testRole, updateProvider, type AiStatus } from "./ai.js";
import { allTemplates, deleteTemplate, saveTemplate, templateList } from "./templates.js";
import { CONTEXT_EXTENSIONS, readContextFile, tidy, type ContextDoc } from "./context.js";
import { downloadModel, findWhisperServer, isGgmlModel, modelPath, WHISPER_MODELS, WhisperServer, type WhisperModelId } from "./whisper.js";
import {
  addCalendarFeed,
  calendarStatus,
  closePrompt,
  currentPrompt,
  forgetClientDomain,
  initCalendar,
  learnClient,
  prefillFor,
  promptAction,
  promptBounds,
  refreshCalendars,
  removeCalendarFeed,
  restartCallWatch,
  setMacCalendar,
  stopCalendar,
} from "./calendar.js";
import type { MeetingPrefill } from "../calendar/types.js";

const isMac = process.platform === "darwin";
const RENDERER = path.join(__dirname, "renderer", "index.html");
const PRELOAD = path.join(__dirname, "preload.cjs");

// Test hooks (see test/e2e). Fake mic from a WAV file, and a recording played as the call.
if (process.env.JTBA_FAKE_MIC_WAV) {
  app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
  app.commandLine.appendSwitch("use-fake-device-for-media-stream");
  app.commandLine.appendSwitch("use-file-for-fake-audio-capture", process.env.JTBA_FAKE_MIC_WAV);
}
if (process.env.JTBA_USER_DATA) app.setPath("userData", process.env.JTBA_USER_DATA);
else migrateFromOldName();

// ---------------------------------------------------------------- logging

function log(msg: string, extra?: unknown): void {
  const line = `${new Date().toISOString()} ${msg}${extra === undefined ? "" : ` ${fmt(extra)}`}`;
  console.log(line);
  try {
    mkdirSync(userFile("logs"), { recursive: true });
    const f = userFile("logs", "main.log");
    if (existsSync(f) && statSync(f).size > 5_000_000) writeFileSync(f, "");
    appendFileSync(f, `${line}\n`);
  } catch {
    // logging must never break the app
  }
}

function fmt(x: unknown): string {
  if (x instanceof Error) return x.message;
  try {
    return JSON.stringify(x);
  } catch {
    return String(x);
  }
}

// ---------------------------------------------------------------- state

type CaptureState = "off" | "starting" | "on" | string; // any other string is an error message

interface LiveSession {
  session: Session;
  engine: QuestionEngine;
  transcriber: LiveTranscriber;
  panel: BrowserWindow;
  capture: BrowserWindow;
  unsubscribe: () => void;
  recorder?: WriteStream;
  settings: Settings;
  lastSpeechAt: number;
  idleTimer?: ReturnType<typeof setInterval>;
  simulate?: string;
}

let control: BrowserWindow | undefined;
let live: LiveSession | undefined;
let ending: Promise<Brief | undefined> | undefined;
let whisper: WhisperServer | undefined;
let whisperKey = "";
let whisperState: { state: "missing-binary" | "missing-model" | "stopped" | "starting" | "ready" | "error"; error?: string } = { state: "stopped" };
let download: { id: WhisperModelId; received: number; total: number; abort: AbortController } | undefined;
let downloadError: string | undefined;
const capture: Record<Channel, CaptureState> = { mic: "off", system: "off" };
let store: FileStore | undefined;
let pendingBrief: Brief | undefined;
let registeredHotkeys: string[] = [];
let quitting = false;

function getStore(): FileStore {
  if (!store) {
    store = new FileStore(userFile("sessions"), loadCipher());
    const days = loadSettings().retentionDays;
    store.purgeBefore(Date.now() - days * 86_400_000).catch((e) => log("retention purge failed", e));
  }
  return store;
}

// ---------------------------------------------------------------- whisper

function whisperConfig(s: Settings): { binary?: string; model: string; modelId: WhisperModelId } {
  const modelId = s.whisper.model in WHISPER_MODELS ? s.whisper.model : "base.en";
  const model = process.env.JTBA_WHISPER_MODEL || modelPath(userFile("models"), modelId);
  const binary = findWhisperServer(process.env.JTBA_WHISPER_BIN || s.whisper.binary || undefined, { bundled: bundledWhisperDirs() });
  return { binary, model, modelId };
}

/** The whisper-server shipped inside the app, or fetched or built into vendor/ when developing. */
function bundledWhisperDirs(): string[] {
  return app.isPackaged
    ? [path.join(process.resourcesPath, "whisper")]
    : [path.join(app.getAppPath(), "vendor", "whisper", `${process.platform}-${process.arch}`)];
}

function missingWhisperMessage(): string {
  if (isMac) return "Speech to text is missing from this copy of Derek. Download Derek again, or in Terminal run: brew install whisper-cpp";
  if (process.platform === "win32") return "Speech to text is missing from this copy of Derek. Reinstall Derek, or choose whisper-server.exe under Setup.";
  return "whisper-server is not installed. Install whisper.cpp, or choose whisper-server under Setup.";
}

/** Start (or restart, after a settings change) the local whisper-server. */
async function ensureWhisper(): Promise<WhisperServer> {
  const s = loadSettings();
  const cfg = whisperConfig(s);
  if (!cfg.binary) {
    whisperState = { state: "missing-binary" };
    pushStatus();
    throw new Error(missingWhisperMessage());
  }
  if (!isGgmlModel(cfg.model)) {
    whisperState = { state: "missing-model" };
    pushStatus();
    throw new Error("The Whisper model is not downloaded yet. Download it under Setup.");
  }
  const key = `${cfg.binary}|${cfg.model}|${s.whisper.language}`;
  if (whisper && whisperKey === key && whisper.running) return whisper;
  whisper?.stop();
  whisperKey = key;
  whisper = new WhisperServer({
    binary: cfg.binary,
    model: cfg.model,
    language: s.whisper.language,
    log: (line) => {
      if (/error|fail|warn/i.test(line)) log(`[whisper] ${line}`);
    },
  });
  whisperState = { state: "starting" };
  pushStatus();
  try {
    await whisper.start();
    whisperState = { state: "ready" };
    log("whisper-server ready", { binary: cfg.binary, model: path.basename(cfg.model) });
  } catch (err) {
    whisperState = { state: "error", error: err instanceof Error ? err.message : String(err) };
    log("whisper-server failed", err);
    throw err;
  } finally {
    pushStatus();
  }
  return whisper;
}

function refreshWhisperState(): void {
  if (whisperState.state === "ready" && whisper?.running) return;
  if (whisperState.state === "starting") return;
  const cfg = whisperConfig(loadSettings());
  if (!cfg.binary) whisperState = { state: "missing-binary" };
  else if (!isGgmlModel(cfg.model)) whisperState = { state: "missing-model" };
  else if (whisperState.state !== "error") whisperState = { state: "stopped" };
}

// ---------------------------------------------------------------- status for the control window

export interface AppStatus {
  platform: string;
  whisper: typeof whisperState & { binary?: string; model: string; modelId: WhisperModelId; modelPresent: boolean };
  download?: { id: WhisperModelId; received: number; total: number };
  downloadError?: string;
  ai: AiStatus;
  capture: Record<Channel, CaptureState>;
  session?: { id: string; title: string; startedAt: number; paused: boolean; simulate?: string };
  ending: boolean;
  stats?: TranscriberStats;
  exportDir: string;
}

function status(): AppStatus {
  refreshWhisperState();
  const s = loadSettings();
  const cfg = whisperConfig(s);
  return {
    platform: process.platform,
    whisper: { ...whisperState, binary: cfg.binary, model: cfg.model, modelId: cfg.modelId, modelPresent: isGgmlModel(cfg.model) },
    download: download && { id: download.id, received: download.received, total: download.total },
    downloadError,
    ai: aiStatus(s),
    capture: { ...capture },
    session: live && {
      id: live.session.id,
      title: live.session.title,
      startedAt: live.session.startedAt,
      paused: live.engine.isPaused,
      simulate: live.simulate && path.basename(live.simulate),
    },
    ending: !!ending,
    stats: live?.transcriber.stats,
    exportDir: exportDir(s),
  };
}

let statusQueued = false;
function pushStatus(): void {
  if (statusQueued) return;
  statusQueued = true;
  setTimeout(() => {
    statusQueued = false;
    if (control && !control.isDestroyed()) control.webContents.send("jtba:status", status());
  }, 50);
}

// ---------------------------------------------------------------- windows

function baseWebPreferences(): Electron.WebPreferences {
  return { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true };
}

function createControlWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 560,
    height: 820,
    minWidth: 460,
    minHeight: 520,
    title: "Derek",
    show: false,
    backgroundColor: "#17171a",
    webPreferences: baseWebPreferences(),
  });
  void win.loadFile(RENDERER, { hash: "control" });
  win.once("ready-to-show", () => win.show());
  win.on("close", (e) => {
    // On a Mac, closing the window keeps the app (and any meeting) running.
    if (isMac && !quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  return win;
}

function createPanelWindow(): BrowserWindow {
  const area = screen.getPrimaryDisplay().workArea;
  const width = 390;
  const height = Math.min(740, area.height - 32);
  const win = new BrowserWindow({
    width,
    height,
    x: area.x + area.width - width - 16,
    y: area.y + 16,
    minWidth: 300,
    minHeight: 260,
    frame: false,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    title: "Ask next",
    backgroundColor: "#17171a",
    webPreferences: baseWebPreferences(),
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Kept out of screen shares and recordings. Test it on your own share before relying on it.
  win.setContentProtection(true);
  void win.loadFile(RENDERER, { hash: "panel" });
  win.once("ready-to-show", () => win.showInactive());
  return win;
}

function createBriefWindow(): BrowserWindow {
  const area = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    width: 860,
    height: Math.min(940, area.height - 40),
    title: "Discovery brief",
    show: false,
    backgroundColor: "#17171a",
    webPreferences: baseWebPreferences(),
  });
  void win.loadFile(RENDERER, { hash: "brief" });
  win.once("ready-to-show", () => win.show());
  return win;
}

/** The small pop-up shown before a meeting or when a call starts. It doesn't take focus from the call. */
function createPromptWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...promptBounds(),
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: true,
    show: false,
    title: "Derek",
    backgroundColor: "#17171a",
    webPreferences: baseWebPreferences(),
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Like the panel, kept out of screen shares.
  win.setContentProtection(true);
  void win.loadFile(RENDERER, { hash: "prompt" });
  win.once("ready-to-show", () => win.showInactive());
  return win;
}

function showControl(): BrowserWindow {
  if (!control || control.isDestroyed()) control = createControlWindow();
  else {
    control.show();
    control.focus();
  }
  return control;
}

function sendToControl(channel: string, value: unknown): void {
  const win = showControl();
  if (win.webContents.isLoading()) win.webContents.once("did-finish-load", () => win.webContents.send(channel, value));
  else win.webContents.send(channel, value);
}

let calendarQueued = false;
function pushCalendar(): void {
  if (calendarQueued) return;
  calendarQueued = true;
  setTimeout(() => {
    calendarQueued = false;
    if (control && !control.isDestroyed()) control.webContents.send("jtba:calendar", calendarStatus());
  }, 100);
}

function startFromCalendar(p?: MeetingPrefill): Promise<void> {
  return startSession({
    title: p?.title,
    client: p?.client,
    context: p?.doc ? [p.doc] : undefined,
    calendarEventId: p?.eventId,
  }).then(
    () => undefined,
    (err) => {
      showControl();
      showError("Could not start the meeting", err);
    },
  );
}

function createCaptureWindow(): BrowserWindow {
  const win = new BrowserWindow({
    show: false,
    width: 300,
    height: 200,
    webPreferences: { ...baseWebPreferences(), backgroundThrottling: false },
  });
  void win.loadFile(RENDERER, { hash: "capture" });
  return win;
}

// ---------------------------------------------------------------- models for the engine

// ---------------------------------------------------------------- sessions

export interface StartOptions {
  title?: string;
  client?: string;
  templateId?: string;
  /** Play this audio file as the other side of the call instead of capturing it. */
  simulate?: string;
  /** Documents and notes to read before the call. */
  context?: ContextDoc[];
  /** Pick up what earlier meetings with this client established. Default true. */
  usePrevious?: boolean;
  /** The calendar meeting this was started from, so Derek learns which client it was. */
  calendarEventId?: string;
}

async function startSession(opts: StartOptions = {}): Promise<{ id: string }> {
  if (live) return { id: live.session.id };
  if (ending) await ending;
  const settings = loadSettings();
  const server = await ensureWhisper();

  if (isMac) {
    const mic = systemPreferences.getMediaAccessStatus("microphone");
    if (mic !== "granted") {
      const ok = await systemPreferences.askForMediaAccess("microphone");
      if (!ok) throw new Error("Microphone access is off. Turn it on in System Settings → Privacy & Security → Microphone.");
    }
  } else if (process.platform === "win32" && systemPreferences.getMediaAccessStatus("microphone") === "denied") {
    throw new Error("Microphone access is off. Turn it on in Settings → Privacy & security → Microphone, including \"Let desktop apps access your microphone\".");
  }

  const client = opts.client?.trim() || undefined;
  closePrompt();
  try {
    learnClient(opts.calendarEventId, client);
  } catch (err) {
    log("could not remember the client's email domain", err);
  }
  const localOnly = !!client && settings.localOnlyClients.some((c) => sameClient(c, client));
  const session = newSession({
    title: opts.title?.trim() || `Meeting ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
    templateId: opts.templateId || settings.defaultTemplate,
    client,
    owner: settings.owner,
    mode: localOnly ? "local" : "cloud",
    meetingMode: "call",
    keepAudio: false,
  });
  const st = getStore();
  const memory = client ? await carriedOverQuestions(st, client, session.id) : { open: [], asked: [] };
  const prior = client && opts.usePrevious !== false ? await priorContext(st, client, session.id) : undefined;
  const prep: PrepItem[] = [
    ...(opts.context ?? [])
      .map((d) => ({ name: String(d.name || "Notes").slice(0, 200), text: tidy(String(d.text ?? "")).slice(0, 200_000) }))
      .filter((d) => d.text)
      .map((d) => ({ id: randomUUID(), sessionId: session.id, owner: session.owner, kind: "document" as const, name: d.name, text: d.text })),
    ...(prior?.briefs ?? []).map((b) => ({
      id: randomUUID(),
      sessionId: session.id,
      owner: session.owner,
      kind: "earlier_meeting" as const,
      name: b.name,
      text: b.text,
    })),
  ];
  const built = buildModels(settings, localOnly);
  const engine = new QuestionEngine({
    session,
    template: getTemplate(session.templateId, templateList()),
    store: st,
    models: built.models,
    carriedOver: memory.open,
    priorHistory: memory.asked,
    priorFacts: prior?.facts,
    prep,
    log: (msg, extra) => log(`[engine] ${msg}`, extra),
  });
  // Read attached documents in the background: the meeting starts at once, and facts fill in
  // over the first few seconds.
  if (prep.some((p) => p.kind === "document")) {
    void engine.prepare().catch((err) => log("reading the attached documents failed", err));
  }

  let recorder: WriteStream | undefined;
  if (settings.recordSegments) {
    mkdirSync(userFile("recordings"), { recursive: true });
    recorder = createWriteStream(userFile("recordings", `${session.id}.jsonl`), { flags: "a", mode: 0o600 });
  }

  const transcriber = new LiveTranscriber({
    transcribe: (samples) => server.transcribe(samples),
    sessionNow: () => Date.now() - session.startedAt,
    emit: (e) => onTranscript(e),
    log: (msg, err) => log(`[transcriber] ${msg}`, err),
  });

  const panel = createPanelWindow();
  const captureWin = createCaptureWindow();
  live = {
    session,
    engine,
    transcriber,
    panel,
    capture: captureWin,
    unsubscribe: () => {},
    recorder,
    settings,
    lastSpeechAt: Date.now(),
    simulate: opts.simulate,
  };
  live.unsubscribe = engine.subscribe((state: PanelState) => {
    if (!panel.isDestroyed()) panel.webContents.send("jtba:state", state);
  });
  capture.mic = "starting";
  capture.system = "starting";
  registerHotkeys(settings);
  live.idleTimer = setInterval(() => {
    if (!live) return;
    pushStatus();
    if (Date.now() - live.lastSpeechAt > live.settings.idleEndMinutes * 60_000) {
      log("no speech for a while: ending the meeting");
      void endSession();
    }
  }, 1000);
  panel.on("closed", () => {
    if (live && live.panel === panel && !ending) void endSession();
  });
  log("meeting started", {
    id: session.id,
    template: session.templateId,
    models: built.used,
    documents: prep.filter((p) => p.kind === "document").length,
    earlierMeetings: prior?.meetings.length ?? 0,
    knownFacts: prior?.facts.length ?? 0,
  });
  pushStatus();
  return { id: session.id };
}

/** Client names match ignoring case, spaces and punctuation: "ACME Corp." is "Acme Corp". */
function sameClient(a: string, b: string): boolean {
  const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return squash(a) === squash(b);
}

function onTranscript(e: TranscriptEvent): void {
  const s = live;
  if (!s) return;
  if (e.kind === "final" && e.text) s.lastSpeechAt = Date.now();
  if (s.recorder && e.kind !== "partial" && (e.text || e.kind === "retract")) {
    // Same shape as OpenWhispr segment recordings, so `npm run replay` reads these files.
    const t0 = s.session.startedAt;
    s.recorder.write(
      `${JSON.stringify({
        at: Date.now(),
        payload: { text: e.text, source: e.channel, type: e.kind, timestamp: t0 + (e.start ?? Date.now() - t0), endTimestamp: e.end === undefined ? undefined : t0 + e.end },
      })}\n`,
    );
  }
  s.engine.ingest(e);
}

async function endSession(): Promise<Brief | undefined> {
  if (ending) return ending;
  const s = live;
  if (!s) return undefined;
  ending = (async () => {
    unregisterHotkeys();
    if (s.idleTimer) clearInterval(s.idleTimer);
    if (!s.capture.isDestroyed()) s.capture.close();
    capture.mic = "off";
    capture.system = "off";
    pushStatus();
    await s.transcriber.close();
    live = undefined;
    await s.engine.end();
    s.unsubscribe();
    s.recorder?.end();
    if (!s.panel.isDestroyed()) s.panel.close();
    log("meeting ended; writing brief", { id: s.session.id });
    const brief = await s.engine.generateBrief();
    const file = exportBrief(s.session, brief, s.settings);
    log("brief written", { file });
    pendingBrief = brief;
    if (!quitting) createBriefWindow();
    return brief;
  })();
  try {
    return await ending;
  } catch (err) {
    log("ending the meeting failed", err);
    throw err;
  } finally {
    ending = undefined;
    live = undefined;
    pushStatus();
  }
}

function exportBrief(session: Session, brief: Brief, settings: Settings): string {
  const dir = exportDir(settings);
  mkdirSync(dir, { recursive: true });
  const safe = session.title.replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "meeting";
  const d = new Date(session.startedAt);
  const stamp = `${d.toISOString().slice(0, 10)} ${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
  const file = path.join(dir, `${stamp} ${safe}.md`);
  writeFileSync(file, `${brief.markdown}\n\n---\n\n## Draft follow-up email\n\n${brief.followUpEmail}\n`, { mode: 0o600 });
  return file;
}

function applyAction(a: PanelAction): void {
  const s = live;
  if (!s || !a || typeof a.type !== "string") return;
  s.engine.action(a);
  if (a.type === "pause" || a.type === "resume") {
    // Paused means nothing is transcribed at all, not just ignored.
    if (s.engine.isPaused) void s.transcriber.flush();
    if (!s.capture.isDestroyed()) s.capture.webContents.send("jtba:capture-paused", s.engine.isPaused);
    pushStatus();
  }
}

// ---------------------------------------------------------------- hotkeys

function registerHotkeys(s: Settings): void {
  unregisterHotkeys();
  const h = s.hotkeys;
  const map: Record<string, () => void> = {
    [h.next]: () => applyAction({ type: "next" }),
    [h.dismiss]: () => applyAction({ type: "dismiss" }),
    [h.dig_deeper]: () => applyAction({ type: "dig_deeper" }),
    [h.pin]: () => applyAction({ type: "pin" }),
    [h.mark_moment]: () => applyAction({ type: "mark_moment" }),
    [h.pause]: () => live && applyAction({ type: live.engine.isPaused ? "resume" : "pause" }),
  };
  for (const [accel, fn] of Object.entries(map)) {
    if (!accel) continue;
    try {
      if (globalShortcut.register(accel, fn)) registeredHotkeys.push(accel);
      else log("hotkey already in use", { accel });
    } catch (e) {
      log("hotkey failed", { accel, error: fmt(e) });
    }
  }
}

function unregisterHotkeys(): void {
  for (const a of registeredHotkeys) globalShortcut.unregister(a);
  registeredHotkeys = [];
}

function registerStartHotkey(): void {
  const accel = loadSettings().hotkeys.start;
  if (!accel) return;
  try {
    globalShortcut.register(accel, () => {
      if (live) void endSession();
      else startSession().catch((e) => showError("Could not start the meeting", e));
    });
  } catch (e) {
    log("start hotkey failed", e);
  }
}

function showError(title: string, err: unknown): void {
  log(title, err);
  if (control && !control.isDestroyed()) control.webContents.send("jtba:error", `${title}: ${err instanceof Error ? err.message : String(err)}`);
}

// ---------------------------------------------------------------- IPC

function registerIpc(): void {
  // Panel and brief windows
  ipcMain.on("jtba:ready", (e) => {
    if (live) e.sender.send("jtba:state", live.engine.getState());
  });
  ipcMain.on("jtba:action", (_e, a: PanelAction) => applyAction(a));
  ipcMain.on("jtba:brief-ready", (e) => {
    if (pendingBrief) e.sender.send("jtba:brief", pendingBrief);
  });
  ipcMain.handle("jtba:copy", (_e, text: string) => clipboard.writeText(String(text)));

  // Capture window
  ipcMain.handle("jtba:capture-config", () => {
    const sim = live?.simulate;
    return {
      simulate: sim ? new Uint8Array(readFileSync(sim)) : undefined,
      simulateName: sim ? path.basename(sim) : undefined,
      paused: live?.engine.isPaused ?? false,
    };
  });
  ipcMain.on("jtba:audio", (_e, channel: Channel, samples: Float32Array) => {
    if (!live || live.engine.isPaused) return;
    if (channel !== "mic" && channel !== "system") return;
    live.transcriber.push(channel, samples instanceof Float32Array ? samples : new Float32Array(samples));
  });
  ipcMain.on("jtba:capture-status", (_e, channel: Channel, state: string) => {
    if (channel !== "mic" && channel !== "system") return;
    capture[channel] = state;
    if (state !== "on") log(`capture ${channel}: ${state}`);
    pushStatus();
  });
  ipcMain.on("jtba:simulation-ended", () => {
    log("simulated call audio finished");
    if (process.env.JTBA_E2E_OUT) e2eFinish();
  });

  // Control window
  ipcMain.handle("jtba:status", () => status());
  ipcMain.handle("jtba:templates", () => allTemplates());
  ipcMain.handle("jtba:save-template", (_e, t: unknown) => saveTemplate(t));
  ipcMain.handle("jtba:delete-template", (_e, id: string) => {
    deleteTemplate(id);
    // A deleted template can't stay the default.
    const s = loadSettings();
    if (!allTemplates().some((t) => t.id === s.defaultTemplate)) saveSettings({ defaultTemplate: "technical" });
  });
  ipcMain.handle("jtba:get-settings", () => loadSettings());
  ipcMain.handle("jtba:set-settings", (_e, patch: Partial<Settings>) => {
    const before = loadSettings().calendar;
    if (patch.calendar) {
      // The window sends only the preferences it changed. Which calendars are read, and the
      // learned clients, change only through their own calls, so a stale window can't undo them.
      const { feeds: _f, useMac: _m, clientDomains: _d, ...prefs } = patch.calendar as Partial<Settings["calendar"]>;
      patch = { ...patch, calendar: { ...before, ...prefs } };
    }
    const next = saveSettings(patch);
    if (patch.calendar && patch.calendar.popOnCall !== undefined && patch.calendar.popOnCall !== before.popOnCall) restartCallWatch();
    if (patch.calendar && (patch.calendar.myEmails || patch.calendar.remindMinutes !== undefined)) pushCalendar();
    pushStatus();
    return next;
  });

  // Calendar
  ipcMain.handle("jtba:calendar", () => calendarStatus());
  ipcMain.handle("jtba:add-calendar", (_e, name: string, link: string) => addCalendarFeed(String(name ?? ""), String(link ?? "")));
  ipcMain.handle("jtba:remove-calendar", (_e, id: string) => removeCalendarFeed(String(id)));
  ipcMain.handle("jtba:refresh-calendar", async () => {
    await refreshCalendars();
    return calendarStatus();
  });
  ipcMain.handle("jtba:set-mac-calendar", (_e, on: boolean) => setMacCalendar(!!on));
  ipcMain.handle("jtba:calendar-prefill", (_e, id: string) => prefillFor(String(id)));
  ipcMain.handle("jtba:forget-client-domain", (_e, domain: string) => {
    forgetClientDomain(String(domain));
    pushCalendar();
    return loadSettings();
  });
  ipcMain.handle("jtba:prompt-ready", () => currentPrompt());
  ipcMain.handle("jtba:prompt-action", (_e, action: "start" | "details" | "dismiss") => {
    if (action === "start" || action === "details" || action === "dismiss") return promptAction(action);
  });
  // Model providers. Each change pushes the new status to the window.
  const aiChange = <A extends unknown[], R>(fn: (...a: A) => R) => async (_e: unknown, ...a: A) => {
    const r = await fn(...a);
    pushStatus();
    return r;
  };
  ipcMain.handle("jtba:add-provider", aiChange((kind: ProviderKind) => addProvider(kind)));
  ipcMain.handle("jtba:update-provider", aiChange((id: string, patch: { name?: string; baseUrl?: string }) => updateProvider(id, patch)));
  ipcMain.handle("jtba:remove-provider", aiChange((id: string) => {
    removeProvider(id);
    clearProviderKey(id);
  }));
  ipcMain.handle("jtba:set-provider-key", aiChange((id: string, key: string) => setProviderKey(id, key)));
  ipcMain.handle("jtba:clear-provider-key", aiChange((id: string) => clearProviderKey(id)));
  ipcMain.handle("jtba:set-role", aiChange((role: Role, ref: ModelRef) => setRole(role, ref)));
  ipcMain.handle("jtba:list-models", (_e, id: string) => listModels(id));
  ipcMain.handle("jtba:test-role", (_e, role: Role) => testRole(role));
  ipcMain.handle("jtba:download-model", async (_e, id: WhisperModelId) => {
    if (download) return;
    if (!(id in WHISPER_MODELS)) throw new Error("Unknown model");
    const abort = new AbortController();
    download = { id, received: 0, total: WHISPER_MODELS[id].sizeMb * 1_000_000, abort };
    downloadError = undefined;
    pushStatus();
    try {
      await downloadModel(userFile("models"), id, (received, total) => {
        if (download) Object.assign(download, { received, total: total || download.total });
        pushStatus();
      }, abort.signal);
      saveSettings({ whisper: { ...loadSettings().whisper, model: id } });
      whisperState = { state: "stopped" };
      log("model downloaded", { id });
    } catch (err) {
      downloadError = abort.signal.aborted ? undefined : err instanceof Error ? err.message : String(err);
      if (downloadError) log("model download failed", err);
    } finally {
      download = undefined;
      pushStatus();
    }
  });
  ipcMain.handle("jtba:cancel-download", () => download?.abort.abort());
  ipcMain.handle("jtba:choose-whisper-server", async () => {
    const r = await dialog.showOpenDialog({
      title: "Choose whisper-server",
      properties: ["openFile", "showHiddenFiles"],
      ...(process.platform === "win32" ? { filters: [{ name: "Programs", extensions: ["exe"] }] } : {}),
    });
    if (r.canceled || !r.filePaths[0]) return loadSettings();
    const next = saveSettings({ whisper: { ...loadSettings().whisper, binary: r.filePaths[0] } });
    whisperState = { state: "stopped" };
    pushStatus();
    return next;
  });
  ipcMain.handle("jtba:test-whisper", async () => {
    await ensureWhisper();
    return true;
  });
  ipcMain.handle("jtba:start", (_e, opts: StartOptions) => startSession(opts));
  ipcMain.handle("jtba:choose-recording", async () => {
    const r = await dialog.showOpenDialog({
      title: "Choose a recording to play as the other side of the call",
      properties: ["openFile"],
      filters: [{ name: "Audio", extensions: ["wav", "mp3", "m4a", "aac", "ogg", "flac", "webm"] }],
    });
    return r.canceled ? undefined : r.filePaths[0];
  });
  ipcMain.handle("jtba:client-history", async (_e, client: string) => {
    if (!client?.trim()) return undefined;
    const c = await priorContext(getStore(), client);
    if (!c.meetings.length) return undefined;
    return { meetings: c.meetings, facts: c.facts.length, briefs: c.briefs.length };
  });
  ipcMain.handle("jtba:choose-context", async () => {
    const r = await dialog.showOpenDialog({
      title: "Attach documents for Derek to read before the meeting",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Documents", extensions: CONTEXT_EXTENSIONS },
        { name: "All files", extensions: ["*"] },
      ],
    });
    if (r.canceled) return [];
    const out: (ContextDoc | { name: string; error: string })[] = [];
    for (const f of r.filePaths) {
      try {
        out.push(await readContextFile(f));
      } catch (err) {
        log("could not read context file", err);
        out.push({ name: path.basename(f), error: err instanceof Error ? err.message : String(err) });
      }
    }
    return out;
  });
  ipcMain.handle("jtba:end", async () => {
    await endSession();
  });
  ipcMain.handle("jtba:sessions", async () => getStore().sessions());
  ipcMain.handle("jtba:delete-session", (_e, id: string) => getStore().deleteSession(id));
  ipcMain.handle("jtba:open-briefs", () => {
    const dir = exportDir(loadSettings());
    mkdirSync(dir, { recursive: true });
    return shell.openPath(dir);
  });
  ipcMain.handle("jtba:open-log", () => shell.openPath(userFile("logs", "main.log")));
  ipcMain.handle("jtba:open-privacy", (_e, which: "microphone" | "screen" | "calendars") => {
    if (process.platform === "win32") return which === "microphone" ? shell.openExternal("ms-settings:privacy-microphone") : undefined;
    if (!isMac) return;
    const pane = which === "microphone" ? "Privacy_Microphone" : which === "calendars" ? "Privacy_Calendars" : "Privacy_ScreenCapture";
    return shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${pane}`);
  });
}

// ---------------------------------------------------------------- end-to-end test hook

let e2eDone = false;
function e2eFinish(): void {
  if (e2eDone) return;
  e2eDone = true;
  // Let the last utterances through Whisper and the engine, then end and report.
  setTimeout(async () => {
    const s = live;
    const stateBeforeEnd = s?.engine.getState();
    const brief = await endSession().catch((e) => ({ error: fmt(e) }));
    const segments = s?.engine.getSegments() ?? [];
    const suggestions = s?.engine.getSuggestions() ?? [];
    const stats = s?.transcriber.stats;
    const state = stateBeforeEnd;
    const map = s?.engine.getMap() ?? [];
    writeFileSync(
      process.env.JTBA_E2E_OUT!,
      JSON.stringify({ capture, segments, suggestions, stats, state, brief, map }, null, 2),
    );
    quitting = true;
    app.quit();
  }, Number(process.env.JTBA_E2E_TAIL_MS ?? 6000));
}

// ---------------------------------------------------------------- app lifecycle

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (control) {
      control.show();
      control.focus();
    }
  });

  app.whenReady().then(async () => {
    // System audio for the call: the screen-share API with "loopback" audio. On macOS 14.2+
    // Electron uses Core Audio taps; the video track is dropped straight away.
    electronSession.defaultSession.setDisplayMediaRequestHandler(
      (_req, callback) => {
        desktopCapturer
          .getSources({ types: ["screen"] })
          .then((sources) => {
            const src = sources[0];
            if (!src) return callback({});
            callback({ video: src, audio: "loopback" });
          })
          .catch((err) => {
            log("system audio source failed", err);
            callback({});
          });
      },
      { useSystemPicker: false },
    );
    electronSession.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === "media" || permission === "clipboard-sanitized-write"));

    // From source, the Dock would show Electron's icon; the packaged app has Derek's already.
    const icon = path.join(__dirname, "icon.png");
    if (isMac && app.dock && existsSync(icon)) app.dock.setIcon(icon);

    registerIpc();
    control = createControlWindow();
    registerStartHotkey();
    if (!process.env.JTBA_E2E_OUT) {
      initCalendar({
        log,
        isLive: () => !!live || !!ending,
        startMeeting: startFromCalendar,
        showDetails: (p) => sendToControl("jtba:prefill", p ?? null),
        changed: pushCalendar,
        promptWindow: createPromptWindow,
      });
    }
    log("app ready", { version: app.getVersion(), platform: process.platform, electron: process.versions.electron });

    if (process.env.JTBA_E2E_OUT) {
      try {
        const ctxFile = process.env.JTBA_E2E_CONTEXT;
        await startSession({
          title: process.env.JTBA_E2E_TITLE || "E2E",
          simulate: process.env.JTBA_SIMULATE_CALL || undefined,
          templateId: process.env.JTBA_TEMPLATE,
          client: process.env.JTBA_E2E_CLIENT,
          context: ctxFile ? [await readContextFile(ctxFile)] : undefined,
        });
        const shots = process.env.JTBA_E2E_SCREENSHOTS;
        if (shots) {
          setTimeout(async () => {
            mkdirSync(shots, { recursive: true });
            for (const [name, win] of [["control", control], ["panel", live?.panel]] as const) {
              if (win && !win.isDestroyed()) writeFileSync(path.join(shots, `${name}.png`), (await win.webContents.capturePage()).toPNG());
            }
          }, Number(process.env.JTBA_E2E_SCREENSHOT_AT_MS ?? 60_000));
        }
      } catch (err) {
        writeFileSync(process.env.JTBA_E2E_OUT, JSON.stringify({ error: fmt(err) }));
        quitting = true;
        app.quit();
      }
    }
  });

  app.on("activate", () => {
    if (control && !control.isDestroyed()) control.show();
    else control = createControlWindow();
  });

  app.on("before-quit", (e) => {
    if (quitting) return;
    quitting = true;
    if (live) {
      // Finish the meeting properly so the brief is written.
      e.preventDefault();
      endSession()
        .catch(() => undefined)
        .finally(() => app.quit());
    }
  });

  app.on("will-quit", () => {
    stopCalendar();
    globalShortcut.unregisterAll();
    whisper?.stop();
    store?.flush();
  });

  app.on("window-all-closed", () => {
    if (!isMac) app.quit();
  });
}
