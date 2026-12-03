// Question prompter: Electron main-process host for the question engine inside the OpenWhispr fork.
//
// Wiring (see integration/openwhispr/README.md):
//   main.js         -> initQuestionPrompter({ databaseManager, environmentManager, debugLogger })
//   ipcHandlers.js  -> tap.emitSegment(payload) / tap.emitSpeaker(identification)
//   SettingsPage    -> <QuestionPrompterSettings />
//
// The engine is plain TypeScript with no Electron imports; this file is the only Electron glue.

const path = require("path");
const fs = require("fs");
const { app, BrowserWindow, ipcMain, globalShortcut, safeStorage, screen, clipboard } = require("electron");
const tap = require("./tap");
const {
  QuestionEngine,
  OpenWhisprAdapter,
  getTemplate,
  newSession,
  carriedOverQuestions,
} = require("@just-the-ba/engine");
const { SqliteStore, AesGcmCipher } = require("@just-the-ba/engine/node");

const KEY_NAME = "QUESTION_PROMPTER_ANTHROPIC_API_KEY";
const SETTINGS_FILE = "question-prompter.json";
const CIPHER_KEY_FILE = "question-prompter.key";

const DEFAULT_SETTINGS = {
  enabled: true,
  owner: "local",
  defaultTemplate: "technical",
  models: { fast: "claude-haiku-5-5", slow: "claude-sonnet-5-5", brief: "claude-opus-5-5" },
  retentionDays: 90,
  // Audio is streamed and discarded unless a session opts in.
  keepAudioByDefault: false,
  // Record raw segment payloads as JSON lines for the replay harness. Off by default.
  recordSegments: false,
  // Clients whose sessions must stay on-device (needs phase 4 local models; until then the
  // engine uses the offline heuristic models for these clients).
  localOnlyClients: [],
  exportDir: null,
  idleEndMinutes: 3,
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

let ctx = null;

function userFile(name) {
  return path.join(app.getPath("userData"), name);
}

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(userFile(SETTINGS_FILE), "utf8"));
    return { ...DEFAULT_SETTINGS, ...raw, models: { ...DEFAULT_SETTINGS.models, ...raw.models }, hotkeys: { ...DEFAULT_SETTINGS.hotkeys, ...raw.hotkeys } };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(s) {
  fs.writeFileSync(userFile(SETTINGS_FILE), JSON.stringify(s, null, 2), { mode: 0o600 });
}

/** A 32-byte key for data at rest, sealed by safeStorage (the macOS Keychain). */
function loadCipher() {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("safeStorage unavailable: refusing to store transcripts unencrypted");
  const file = userFile(CIPHER_KEY_FILE);
  let key;
  if (fs.existsSync(file)) {
    key = safeStorage.decryptString(fs.readFileSync(file));
  } else {
    key = AesGcmCipher.generateKey();
    fs.writeFileSync(file, safeStorage.encryptString(key), { mode: 0o600 });
  }
  return new AesGcmCipher(key);
}

function rawDb(databaseManager) {
  // OpenWhispr's DatabaseManager holds a better-sqlite3 handle on `.db`.
  if (!databaseManager || !databaseManager.db) throw new Error("OpenWhispr database not ready");
  return databaseManager.db;
}

async function getApiKey(environmentManager) {
  try {
    const k = environmentManager && (await environmentManager._getKey(KEY_NAME));
    if (k) return k;
  } catch {
    // fall through
  }
  return process.env.ANTHROPIC_API_KEY || undefined;
}

function buildModels(settings, apiKey, localOnly) {
  if (localOnly || !apiKey) return {}; // engine falls back to the offline models
  const Anthropic = require("@anthropic-ai/sdk").default;
  const { AnthropicExtractor, AnthropicQuestioner, AnthropicBriefWriter } = require("@just-the-ba/engine/anthropic");
  const client = new Anthropic({ apiKey });
  return {
    extractor: new AnthropicExtractor({ client, model: settings.models.fast }),
    questioner: new AnthropicQuestioner({ client, model: settings.models.slow }),
    briefWriter: new AnthropicBriefWriter({ client, model: settings.models.brief }),
  };
}

// ---------------- windows ----------------

function createPanelWindow(hash) {
  const display = screen.getPrimaryDisplay().workArea;
  const width = hash === "brief" ? 820 : 380;
  const height = hash === "brief" ? Math.min(900, display.height) : Math.min(720, display.height);
  const win = new BrowserWindow({
    width,
    height,
    x: display.x + display.width - width - 16,
    y: display.y + 16,
    minWidth: 300,
    show: false,
    frame: hash === "brief",
    resizable: true,
    alwaysOnTop: hash !== "brief",
    skipTaskbar: hash !== "brief",
    title: hash === "brief" ? "Discovery brief" : "Ask next",
    backgroundColor: "#17171a",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (hash !== "brief") {
    win.setAlwaysOnTop(true, "floating");
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // Hidden from screen shares. Behaviour varies by macOS version: test on yours before trusting it.
    win.setContentProtection(true);
  }
  win.loadFile(path.join(__dirname, "renderer", "dist", "index.html"), { hash });
  win.once("ready-to-show", () => win.showInactive());
  return win;
}

// ---------------- sessions ----------------

async function startSession(opts = {}) {
  if (!ctx || ctx.session) return ctx && ctx.session;
  const settings = loadSettings();
  if (!settings.enabled) return null;
  const store = ctx.store;
  const client = opts.client || null;
  const localOnly = !!client && settings.localOnlyClients.some((c) => c.toLowerCase() === client.toLowerCase());
  const session = newSession({
    title: opts.title || `Meeting ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
    templateId: opts.templateId || settings.defaultTemplate,
    calendarEventId: opts.calendarEventId,
    scheduledEnd: opts.scheduledEnd,
    client: client || undefined,
    owner: settings.owner,
    mode: localOnly ? "local" : "cloud",
    meetingMode: opts.meetingMode || "call",
    keepAudio: opts.keepAudio ?? settings.keepAudioByDefault,
    consent: opts.consent,
  });
  const memory = client ? await carriedOverQuestions(store, client, session.id) : { open: [], asked: [] };
  const apiKey = await getApiKey(ctx.environmentManager);
  const engine = new QuestionEngine({
    session,
    template: getTemplate(session.templateId),
    store,
    models: buildModels(settings, apiKey, localOnly),
    prep: opts.prep || [],
    carriedOver: memory.open,
    priorHistory: memory.asked,
    log: (msg, err) => ctx.log.warn(msg, { error: err && err.message }, "questionPrompter"),
  });
  if (opts.prep && opts.prep.length) await engine.prepare();
  const adapter = new OpenWhisprAdapter({ sessionStart: session.startedAt });
  const win = createPanelWindow("panel");
  const push = (state) => {
    if (!win.isDestroyed()) win.webContents.send("qp:state", state);
  };
  const unsubscribe = engine.subscribe(push);
  let recorder = null;
  if (settings.recordSegments) {
    const dir = userFile("question-prompter-recordings");
    fs.mkdirSync(dir, { recursive: true });
    recorder = fs.createWriteStream(path.join(dir, `${session.id}.jsonl`), { flags: "a", mode: 0o600 });
  }
  ctx.session = { session, engine, adapter, win, unsubscribe, recorder, settings, lastSegmentAt: Date.now() };
  registerHotkeys(settings);
  armIdleEnd();
  return session;
}

async function endSession() {
  const s = ctx && ctx.session;
  if (!s) return null;
  ctx.session = null;
  unregisterHotkeys();
  clearTimeout(ctx.idleTimer);
  await s.engine.end();
  s.unsubscribe();
  if (s.recorder) s.recorder.end();
  if (!s.win.isDestroyed()) s.win.close();
  const brief = await s.engine.generateBrief();
  exportBrief(s.session, brief, s.settings);
  showBrief(brief);
  return brief;
}

function exportBrief(session, brief, settings) {
  const dir = settings.exportDir || path.join(app.getPath("documents"), "Question Prompter");
  fs.mkdirSync(dir, { recursive: true });
  const safe = session.title.replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "meeting";
  const date = new Date(session.startedAt).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(dir, `${date} ${safe}.md`), `${brief.markdown}\n---\n\n## Draft follow-up email\n\n${brief.followUpEmail}`, { mode: 0o600 });
}

function showBrief(brief) {
  const win = createPanelWindow("brief");
  ctx.pendingBrief = brief;
  win.on("closed", () => {
    ctx.pendingBrief = null;
  });
}

function armIdleEnd() {
  clearTimeout(ctx.idleTimer);
  const s = ctx.session;
  if (!s) return;
  const ms = s.settings.idleEndMinutes * 60_000;
  ctx.idleTimer = setTimeout(() => {
    if (ctx.session && Date.now() - ctx.session.lastSegmentAt >= ms) endSession().catch((e) => ctx.log.error("endSession failed", { error: e.message }, "questionPrompter"));
    else armIdleEnd();
  }, ms);
}

// ---------------- hotkeys ----------------

function registerHotkeys(settings) {
  const h = settings.hotkeys;
  const act = (a) => () => ctx.session && ctx.session.engine.action(a);
  const map = {
    [h.next]: act({ type: "next" }),
    [h.dismiss]: act({ type: "dismiss" }),
    [h.dig_deeper]: act({ type: "dig_deeper" }),
    [h.pin]: act({ type: "pin" }),
    [h.mark_moment]: act({ type: "mark_moment" }),
    [h.pause]: () => {
      const s = ctx.session;
      if (s) s.engine.action({ type: s.engine.isPaused ? "resume" : "pause" });
    },
  };
  for (const [accel, fn] of Object.entries(map)) {
    if (!accel) continue;
    try {
      if (!globalShortcut.register(accel, fn)) ctx.log.warn("hotkey in use", { accel }, "questionPrompter");
    } catch (e) {
      ctx.log.warn("hotkey failed", { accel, error: e.message }, "questionPrompter");
    }
  }
  ctx.registered = Object.keys(map).filter(Boolean);
}

function unregisterHotkeys() {
  for (const a of ctx.registered || []) globalShortcut.unregister(a);
  ctx.registered = [];
}

// ---------------- init ----------------

function initQuestionPrompter({ databaseManager, environmentManager, debugLogger }) {
  if (ctx) return ctx;
  const log = debugLogger || { warn: console.warn, error: console.error, debug: () => {} };
  const settings = loadSettings();
  // Open the encrypted store on first use, not at startup. Unsealing the key reads the macOS
  // Keychain synchronously, which can show a permission prompt; at startup that blocks the
  // main process before OpenWhispr has opened any window.
  let store = null;
  const getStore = () => {
    if (!store) {
      store = new SqliteStore(rawDb(databaseManager), loadCipher());
      // Retention: delete sessions older than the period you set.
      store.purgeBefore(Date.now() - loadSettings().retentionDays * 86_400_000).catch(() => {});
    }
    return store;
  };
  ctx = {
    get store() {
      return getStore();
    },
    environmentManager,
    log,
    session: null,
    registered: [],
    idleTimer: null,
    pendingBrief: null,
  };

  tap.bus.on("segment", (payload) => {
    const s = ctx.session;
    if (!s) {
      // A meeting started without a prompter session: start one with the defaults.
      if (payload && payload.type === "final" && payload.text) startSession().then(() => feed(payload)).catch(() => {});
      return;
    }
    feed(payload);
  });
  tap.bus.on("speaker", (e) => ctx.session && ctx.session.adapter.onSpeakerIdentified(e));

  function feed(payload) {
    const s = ctx.session;
    if (!s) return;
    if (s.recorder) s.recorder.write(`${JSON.stringify({ at: Date.now(), payload })}\n`);
    const event = s.adapter.toEvent(payload);
    if (!event) return;
    s.lastSegmentAt = Date.now();
    s.engine.ingest(event);
  }

  ipcMain.on("qp:ready", (e) => {
    if (ctx.session) e.sender.send("qp:state", ctx.session.engine.getState());
  });
  ipcMain.on("qp:action", (_e, action) => {
    if (ctx.session && action && typeof action.type === "string") ctx.session.engine.action(action);
  });
  ipcMain.on("qp:brief-ready", (e) => {
    if (ctx.pendingBrief) e.sender.send("qp:brief", ctx.pendingBrief);
  });
  ipcMain.handle("qp:start-session", (_e, opts) => startSession(opts || {}));
  ipcMain.handle("qp:end-session", () => endSession());
  ipcMain.handle("qp:get-settings", () => loadSettings());
  ipcMain.handle("qp:set-settings", (_e, patch) => {
    const next = { ...loadSettings(), ...patch };
    saveSettings(next);
    return next;
  });
  ipcMain.handle("qp:set-api-key", async (_e, key) => environmentManager._saveKey(KEY_NAME, key));
  ipcMain.handle("qp:delete-session", (_e, sessionId) => getStore().deleteSession(sessionId));
  ipcMain.handle("qp:list-sessions", () => getStore().sessions());
  ipcMain.handle("qp:copy", (_e, text) => clipboard.writeText(String(text)));

  const startKey = settings.hotkeys.start;
  if (startKey) {
    try {
      globalShortcut.register(startKey, () => (ctx.session ? endSession() : startSession()).catch(() => {}));
    } catch {
      // ignore
    }
  }
  app.on("will-quit", () => {
    if (ctx && ctx.session) ctx.session.engine.end().catch(() => {});
  });
  return ctx;
}

module.exports = { initQuestionPrompter, startSession, endSession, DEFAULT_SETTINGS };
