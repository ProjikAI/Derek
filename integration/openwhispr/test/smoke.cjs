// Smoke test for the fork glue (src/questionPrompter/main.js) with a fake `electron` module.
// Run: node integration/openwhispr/test/smoke.cjs   (after `npm run build`)
const Module = require("module");
const os = require("os");
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const { EventEmitter } = require("events");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qp-smoke-"));
let keychainCalls = 0;
const sent = [];
const windows = [];
const shortcuts = new Map();
const ipc = new EventEmitter();
const handlers = new Map();

class FakeWindow extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = opts;
    this.destroyed = false;
    this.flags = {};
    this.webContents = { send: (ch, data) => sent.push({ ch, data, win: this }) };
    windows.push(this);
  }
  setAlwaysOnTop(v, level) { this.flags.top = [v, level]; }
  setVisibleOnAllWorkspaces(v) { this.flags.allSpaces = v; }
  setContentProtection(v) { this.flags.protected = v; }
  loadFile(file, opts) { this.loaded = { file, opts }; }
  once() {}
  isDestroyed() { return this.destroyed; }
  close() { this.destroyed = true; this.emit("closed"); }
}

const fakeElectron = {
  app: { getPath: () => tmp, on: () => {} },
  BrowserWindow: FakeWindow,
  ipcMain: {
    on: (ch, fn) => ipc.on(ch, fn),
    handle: (ch, fn) => handlers.set(ch, fn),
  },
  globalShortcut: { register: (a, fn) => (shortcuts.set(a, fn), true), unregister: (a) => shortcuts.delete(a) },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s) => (keychainCalls++, Buffer.from(`enc:${s}`)),
    decryptString: (b) => (keychainCalls++, b.toString().slice(4)),
  },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
  clipboard: { writeText: () => {} },
};
const origLoad = Module._load;
Module._load = function (req, ...rest) {
  if (req === "electron") return fakeElectron;
  return origLoad.call(this, req, ...rest);
};

// Minimal better-sqlite3 stand-in covering SqliteStore's statements.
const rows = new Map();
const db = {
  exec() {},
  prepare(sql) {
    return {
      run: (...p) => {
        if (sql.startsWith("INSERT")) rows.set(`${p[0]}:${p[1]}`, { kind: p[0], id: p[1], session_id: p[2], updated_at: p[4], data: p[5] });
        if (sql.startsWith("DELETE")) for (const [k, r] of rows) if (r.session_id === p[0]) rows.delete(k);
      },
      all: (...p) => {
        const all = [...rows.values()];
        if (sql.includes("kind = ? AND session_id = ?")) return all.filter((r) => r.kind === p[0] && r.session_id === p[1]);
        if (sql.includes("kind = 'session'")) return all.filter((r) => r.kind === "session");
        return [];
      },
      get: (...p) => rows.get(`${p[0]}:${p[1]}`),
    };
  },
};

(async () => {
  delete process.env.ANTHROPIC_API_KEY; // offline models: no network in the smoke test
  const qp = require("../src/questionPrompter/main.js");
  const tap = require("../src/questionPrompter/tap.js");
  const settingsFile = path.join(tmp, "question-prompter.json");
  fs.writeFileSync(settingsFile, JSON.stringify({ exportDir: path.join(tmp, "briefs") }));
  qp.initQuestionPrompter({ databaseManager: { db }, environmentManager: { _getKey: async () => null }, debugLogger: { warn() {}, error: console.error, debug() {} } });
  assert.strictEqual(keychainCalls, 0, "startup must not touch the Keychain (it can block on a prompt)");

  const t0 = Date.now();
  const say = (source, text, dt) => {
    tap.emitSegment({ text: text.split(" ").slice(0, 2).join(" "), source, type: "partial" });
    tap.emitSegment({ text, source, type: "final", timestamp: t0 + dt });
  };
  say("system", "We want to build an AI agent for onboarding and we need it soon.", 1000);
  await new Promise((r) => setTimeout(r, 1500)); // turn gap closes the turn, loops run
  const panel = windows[0];
  assert(panel, "panel window created");
  assert.deepStrictEqual(panel.flags.protected, true, "content protection on");
  assert.deepStrictEqual(panel.flags.top, [true, "floating"], "always on top");
  assert(shortcuts.has("Control+Alt+N"), "hotkeys registered");
  const states = sent.filter((s) => s.ch === "qp:state").map((s) => s.data);
  const last = states[states.length - 1];
  assert(last && last.current, "a question is on screen");
  console.log("question shown:", last.current.text, `("${last.current.quote}")`);

  shortcuts.get("Control+Alt+P")(); // pin via hotkey
  await new Promise((r) => setTimeout(r, 50));
  const afterPin = sent.filter((s) => s.ch === "qp:state").map((s) => s.data).pop();
  assert.strictEqual(afterPin.pinned.length, 1, "pinned by hotkey");

  const brief = await handlers.get("qp:end-session")();
  assert(brief && brief.markdown.includes("# Discovery brief"), "brief written");
  const exported = fs.readdirSync(path.join(tmp, "briefs"));
  assert.strictEqual(exported.length, 1, "brief exported as Markdown");
  assert(!shortcuts.has("Control+Alt+N"), "hotkeys released after the session");
  const stored = [...rows.values()];
  assert(stored.length > 3 && stored.every((r) => r.data.startsWith("v1:")), "records stored encrypted");
  const sessions = await handlers.get("qp:list-sessions")();
  assert.strictEqual(sessions.length, 1, "session listed");
  console.log(`OK: ${stored.length} encrypted records, brief exported to ${exported[0]}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
