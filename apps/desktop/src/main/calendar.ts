// Derek's calendar: reads your meetings from subscription links and (on a Mac) the Calendar
// app, fills in a new meeting from one, and pops up shortly before a meeting or when a call
// starts.

import { app, BrowserWindow, net, powerMonitor, screen } from "electron";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { CallStartDetector, callAppName, parseWindowsMicRegistry, type MicUse } from "../calendar/calls.js";
import { findJoinUrl, parseIcs, plainText } from "../calendar/ics.js";
import {
  clientDomains,
  dedupe,
  dueReminders,
  guessMyEmails,
  makeMe,
  meetingForCall,
  clientNeedsCheck,
  prefill,
  summary,
  upcoming,
  type Me,
} from "../calendar/match.js";
import type { CalendarEvent, CallApp, EventSummary, MeetingPrefill, Person } from "../calendar/types.js";
import { clearCalendarLink, getCalendarLink, loadSettings, saveSettings, setCalendarLink, type Settings } from "./settings.js";

const isMac = process.platform === "darwin";
const isWin = process.platform === "win32";
const CHECK_EVERY_MS = 5 * 60_000;
/** How far ahead (and behind) Derek reads: enough for today and tomorrow. */
const AHEAD_MS = 48 * 3_600_000;
const BEHIND_MS = 12 * 3_600_000;

export interface SourceStatus {
  id: string;
  name: string;
  kind: "link" | "mac";
  /** When it was last read successfully. */
  checkedAt?: number;
  meetings?: number;
  error?: string;
}

export interface CalendarStatus {
  sources: SourceStatus[];
  mac: { available: boolean; access?: "granted" | "denied" | "not-determined" };
  detection: { available: boolean; reason?: string };
  upcoming: EventSummary[];
  /** The addresses Derek is using as yours, and whether it guessed them. */
  me: { emails: string[]; guessed: boolean };
}

/** What the pop-up shows. */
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

export interface CalendarDeps {
  log: (msg: string, extra?: unknown) => void;
  isLive: () => boolean;
  /** Start a meeting filled in from the calendar (or a blank one, for a call with no meeting). */
  startMeeting: (p?: MeetingPrefill) => Promise<void>;
  /** Show the main window with the new-meeting form filled in. */
  showDetails: (p?: MeetingPrefill) => void;
  /** Something the main window shows has changed. */
  changed: () => void;
  promptWindow: () => BrowserWindow;
}

let deps: CalendarDeps | undefined;
let events: CalendarEvent[] = [];
const byId = new Map<string, CalendarEvent>();
const sourceState = new Map<string, SourceStatus>();
const calendarNames = new Map<string, string | undefined>();
let macAccess: CalendarStatus["mac"]["access"];
let checkTimer: ReturnType<typeof setInterval> | undefined;
let tickTimer: ReturnType<typeof setInterval> | undefined;
let checking: Promise<void> | undefined;

// The pop-up
let prompt: { win: BrowserWindow; info: PromptInfo; shownAt: number } | undefined;
const reminded = new Set<string>();
const dismissed = new Set<string>();

// Call detection
const detector = new CallStartDetector();
let micHelper: ChildProcess | undefined;
let micTimer: ReturnType<typeof setInterval> | undefined;
let micRestarts = 0;
let detection: CalendarStatus["detection"] = { available: false };

// ---------------------------------------------------------------- start and stop

export function initCalendar(d: CalendarDeps): void {
  deps = d;
  const s = loadSettings().calendar;
  if (s.feeds.length || s.useMac) {
    // A few seconds after launch, so the app's window is up first.
    setTimeout(() => void refreshCalendars(), 3000);
  }
  checkTimer = setInterval(() => {
    const c = loadSettings().calendar;
    if (c.feeds.length || c.useMac) void refreshCalendars();
  }, CHECK_EVERY_MS);
  tickTimer = setInterval(tick, 15_000);
  powerMonitor.on("resume", () => {
    // Back from sleep: the calendar may have changed, and the call watcher may have stalled.
    setTimeout(() => {
      void refreshCalendars();
      restartCallWatch();
    }, 5000);
  });
  restartCallWatch();
}

export function stopCalendar(): void {
  if (checkTimer) clearInterval(checkTimer);
  if (tickTimer) clearInterval(tickTimer);
  stopCallWatch();
  closePrompt();
}

// ---------------------------------------------------------------- reading calendars

function me(s: Settings["calendar"] = loadSettings().calendar): Me {
  return makeMe(s.myEmails.length ? s.myEmails : guessMyEmails([...calendarNames.values()], events));
}

/**
 * Client names Derek already knows. Local-only clients are included, so a guess lands on the
 * exact name in that list (and the meeting stays local) rather than a near miss.
 */
function known(s: Settings["calendar"] = loadSettings().calendar) {
  const localOnly = loadSettings().localOnlyClients;
  return { domains: s.clientDomains, clients: [...new Set([...localOnly, ...Object.values(s.clientDomains)])] };
}

/** Read every calendar now. Calls made while one is running share it. */
export function refreshCalendars(): Promise<void> {
  if (!checking) {
    checking = readAll().finally(() => {
      checking = undefined;
    });
  }
  return checking;
}

async function readAll(): Promise<void> {
  const s = loadSettings().calendar;
  const now = Date.now();
  const from = now - BEHIND_MS;
  const to = now + AHEAD_MS;
  const all: CalendarEvent[] = [];
  const keep = new Set<string>();

  await Promise.all(
    s.feeds.map(async (feed) => {
      keep.add(feed.id);
      const st: SourceStatus = { ...sourceState.get(feed.id), id: feed.id, name: feed.name, kind: "link" };
      try {
        const url = getCalendarLink(feed.id);
        if (!url) throw new Error("The link is missing. Remove this calendar and add it again.");
        const cal = parseIcs(await fetchCalendar(url), { source: feed.id, from, to });
        calendarNames.set(feed.id, cal.name);
        all.push(...cal.events);
        Object.assign(st, { checkedAt: Date.now(), meetings: cal.events.length, error: undefined });
      } catch (err) {
        st.error = err instanceof Error ? err.message : String(err);
        // Keep what we had from this calendar until it can be read again.
        all.push(...events.filter((e) => e.source === feed.id));
        deps?.log("calendar check failed", { calendar: feed.name, error: st.error });
      }
      sourceState.set(feed.id, st);
    }),
  );

  if (isMac && s.useMac) {
    keep.add("mac");
    const st: SourceStatus = { ...sourceState.get("mac"), id: "mac", name: "This Mac's Calendar", kind: "mac" };
    try {
      const r = await macEvents(from, to);
      macAccess = r.access;
      if (r.access !== "granted") throw new Error("Derek isn't allowed to read your calendars. Allow him in System Settings → Privacy & Security → Calendars.");
      all.push(...r.events);
      Object.assign(st, { checkedAt: Date.now(), meetings: r.events.length, error: undefined });
    } catch (err) {
      st.error = err instanceof Error ? err.message : String(err);
      all.push(...events.filter((e) => e.source === "mac"));
      deps?.log("Mac calendar check failed", st.error);
    }
    sourceState.set("mac", st);
  }

  for (const id of [...sourceState.keys()]) if (!keep.has(id)) sourceState.delete(id);
  for (const id of [...calendarNames.keys()]) if (!keep.has(id)) calendarNames.delete(id);
  events = dedupe(all);
  byId.clear();
  for (const e of events) byId.set(e.id, e);
  deps?.changed();
  tick();
}

function httpsUrl(raw: string): string {
  const url = raw.trim().replace(/^webcals?:\/\//i, "https://");
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("That doesn't look like a calendar link. It should start with https:// or webcal://");
  }
  // The link is private, so never over plain http, except to this computer itself.
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new Error("A calendar link starts with https:// or webcal://");
  return u.toString();
}

async function fetchCalendar(raw: string): Promise<string> {
  const res = await net.fetch(httpsUrl(raw), { signal: AbortSignal.timeout(30_000), headers: { accept: "text/calendar, */*" } });
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    throw new Error(`The calendar refused the link (${res.status}). It may have been reset: copy a new link and add the calendar again.`);
  }
  if (!res.ok) throw new Error(`The calendar didn't answer properly (${res.status}). Derek will try again in a few minutes.`);
  const text = await res.text();
  if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 2000))) {
    throw new Error("That link opens a web page, not a calendar. Use the iCal (.ics) or webcal link instead.");
  }
  return text;
}

// ---------------------------------------------------------------- calendar subscription links

export async function addCalendarFeed(name: string, link: string): Promise<CalendarStatus> {
  const url = httpsUrl(link);
  // Check it works before saving it.
  const cal = parseIcs(await fetchCalendar(url), { source: "test", from: Date.now(), to: Date.now() + 1 });
  const id = randomUUID().slice(0, 8);
  const label = name.trim() || cal.name || hostLabel(url);
  setCalendarLink(id, link.trim());
  const s = loadSettings().calendar;
  saveSettings({ calendar: { ...s, feeds: [...s.feeds, { id, name: label }] } });
  deps?.log("calendar added", { name: label });
  await refreshCalendars();
  return calendarStatus();
}

function hostLabel(url: string): string {
  const host = new URL(url).hostname;
  if (/google\.com$/.test(host)) return "Google Calendar";
  if (/outlook\.(office365|live)\.com$|office\.com$/.test(host)) return "Outlook";
  if (/icloud\.com$/.test(host)) return "iCloud";
  return host;
}

export async function removeCalendarFeed(id: string): Promise<CalendarStatus> {
  const s = loadSettings().calendar;
  saveSettings({ calendar: { ...s, feeds: s.feeds.filter((f) => f.id !== id) } });
  clearCalendarLink(id);
  events = events.filter((e) => e.source !== id);
  await refreshCalendars();
  return calendarStatus();
}

// ---------------------------------------------------------------- the Mac's Calendar app

function helperPath(): string | undefined {
  if (!isMac) return undefined;
  const p = app.isPackaged
    ? path.join(process.resourcesPath, "helper", "derek-helper")
    : path.join(app.getAppPath(), "vendor", "helper", "darwin", "derek-helper");
  return existsSync(p) ? p : undefined;
}

function runHelper(args: string[], timeout: number): Promise<unknown> {
  const bin = helperPath();
  if (!bin) return Promise.reject(new Error("The Calendar helper is missing from this copy of Derek. Download Derek again."));
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, maxBuffer: 50_000_000 }, (err, stdout) => {
      if (err) return reject(new Error(`The Calendar helper failed: ${err.message}`));
      try {
        resolve(JSON.parse(stdout.trim().split("\n").pop() || "{}"));
      } catch {
        reject(new Error("The Calendar helper gave an answer Derek couldn't read."));
      }
    });
  });
}

interface HelperEvent {
  uid: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  cancelled: boolean;
  location?: string;
  notes?: string;
  url?: string;
  organizer?: Person;
  attendees?: Person[];
}

async function macEvents(from: number, to: number): Promise<{ access: NonNullable<typeof macAccess>; events: CalendarEvent[] }> {
  const r = (await runHelper(["events", String(from), String(to)], 30_000)) as { access?: typeof macAccess; events?: HelperEvent[] };
  const access = r.access ?? "denied";
  const lower = (p?: Person) => p && { ...p, email: p.email?.toLowerCase() };
  const list = (r.events ?? []).map((e): CalendarEvent => {
    const description = plainText(e.notes);
    const join = findJoinUrl([e.url, e.location, description]);
    return {
      id: `mac:${e.uid}:${e.start}`,
      uid: e.uid,
      source: "mac",
      title: e.title || "Untitled meeting",
      start: e.start,
      end: e.end,
      allDay: e.allDay,
      location: e.location,
      description,
      organizer: lower(e.organizer),
      attendees: (e.attendees ?? []).map((p) => lower(p)!),
      joinUrl: join?.url,
      app: join?.app as CallApp | undefined,
      cancelled: e.cancelled,
    };
  });
  return { access, events: list };
}

/** Turn reading the Mac's Calendar on or off. Turning it on asks macOS for access. */
export async function setMacCalendar(on: boolean): Promise<CalendarStatus> {
  if (on) {
    const r = (await runHelper(["calendar-access"], 300_000)) as { access?: typeof macAccess };
    macAccess = r.access ?? "denied";
    deps?.log("Mac calendar access", macAccess);
  }
  const s = loadSettings().calendar;
  saveSettings({ calendar: { ...s, useMac: on } });
  if (!on) events = events.filter((e) => e.source !== "mac");
  await refreshCalendars();
  return calendarStatus();
}

// ---------------------------------------------------------------- what the main window sees

export function calendarStatus(): CalendarStatus {
  const s = loadSettings().calendar;
  const m = me(s);
  const k = known(s);
  const sources = [...s.feeds.map((f) => sourceState.get(f.id) ?? { id: f.id, name: f.name, kind: "link" as const })];
  if (isMac && s.useMac) sources.push(sourceState.get("mac") ?? { id: "mac", name: "This Mac's Calendar", kind: "mac" });
  return {
    sources,
    mac: { available: !!helperPath(), access: macAccess },
    detection,
    upcoming: upcoming(events, Date.now(), m, 6).map((e) => summary(e, m, k)),
    me: { emails: [...m.emails], guessed: !s.myEmails.length },
  };
}

export function prefillFor(eventId: string): MeetingPrefill | undefined {
  const ev = byId.get(eventId);
  return ev && prefill(ev, me(), known());
}

/**
 * After a meeting from the calendar starts with a client name, remember which email domains
 * that client uses, so the next meeting with them is named the same way.
 */
/** Forget one learned email domain, keeping the rest as they are now. */
export function forgetClientDomain(domain: string): void {
  const s = loadSettings().calendar;
  const { [domain]: _gone, ...rest } = s.clientDomains;
  saveSettings({ calendar: { ...s, clientDomains: rest } });
}

export function learnClient(eventId: string | undefined, client: string | undefined): void {
  const ev = eventId && byId.get(eventId);
  const name = client?.trim();
  if (!ev || !name) return;
  const s = loadSettings().calendar;
  const domains = clientDomains(ev, me(s));
  if (!domains.length || domains.every((d) => s.clientDomains[d] === name)) return;
  const map = { ...s.clientDomains };
  for (const d of domains) map[d] = name;
  saveSettings({ calendar: { ...s, clientDomains: map } });
}

// ---------------------------------------------------------------- reminders and the pop-up

function tick(): void {
  const s = loadSettings().calendar;
  const now = Date.now();
  if (prompt) {
    const i = prompt.info;
    // Close a pop-up that's no longer useful.
    const stale =
      deps?.isLive() ||
      (i.eventId !== undefined && !byId.has(i.eventId)) ||
      (i.start !== undefined && now > i.start + 15 * 60_000) ||
      (!i.eventId && i.kind === "call" && !detector.inCall && now - prompt.shownAt > 30_000) ||
      now - prompt.shownAt > 30 * 60_000;
    if (stale) closePrompt();
  }
  if (deps?.isLive()) return;
  const m = me(s);
  for (const ev of dueReminders(events, now, m, s.remindMinutes, reminded)) {
    reminded.add(ev.id);
    if (dismissed.has(ev.id) || prompt?.info.eventId === ev.id) continue;
    showPrompt(promptFor(ev, "reminder", m));
  }
}

function promptFor(ev: CalendarEvent, kind: PromptInfo["kind"], m: Me, appName?: string): PromptInfo {
  const sm = summary(ev, m, known());
  const appLabel = appName ?? (ev.app === "meet" ? "Google Meet" : ev.app === "teams" ? "Teams" : ev.app === "zoom" ? "Zoom" : ev.app === "webex" ? "Webex" : undefined);
  const p = prefill(ev, m, known());
  return { kind, eventId: ev.id, title: ev.title, start: ev.start, client: sm.client, app: appLabel, people: sm.people, checkFirst: needsCheck(p) };
}

function onCallStarted(appName: string): void {
  const s = loadSettings().calendar;
  if (!s.popOnCall || deps?.isLive()) return;
  const m = me(s);
  const ev = meetingForCall(events, Date.now(), m);
  deps?.log("call started", { app: appName, meeting: !!ev });
  if (ev) {
    if (dismissed.has(ev.id)) return;
    showPrompt(promptFor(ev, "call", m, appName));
  } else if (s.popUnscheduled) {
    showPrompt({ kind: "call", title: `Call in ${appName}`, app: appName, people: [] });
  }
}

function showPrompt(info: PromptInfo): void {
  if (!deps) return;
  if (prompt && !prompt.win.isDestroyed()) {
    prompt.info = info;
    prompt.shownAt = Date.now();
    prompt.win.webContents.send("jtba:prompt", info);
    prompt.win.showInactive();
    return;
  }
  const win = deps.promptWindow();
  prompt = { win, info, shownAt: Date.now() };
  win.on("closed", () => {
    if (prompt?.win === win) prompt = undefined;
  });
}

/** The pop-up window asks for what to show when it loads. */
export function currentPrompt(): PromptInfo | undefined {
  return prompt?.info;
}

export function closePrompt(): void {
  const w = prompt?.win;
  prompt = undefined;
  if (w && !w.isDestroyed()) w.close();
}

export async function promptAction(action: "start" | "details" | "dismiss"): Promise<void> {
  const info = prompt?.info;
  if (!info || !deps) return;
  const p = info.eventId ? prefillFor(info.eventId) : undefined;
  if (info.eventId) dismissed.add(info.eventId);
  closePrompt();
  // The meeting has gone from the calendar since the pop-up appeared: never start a blank one
  // in its place. Open the form instead, so you can choose.
  if (info.eventId && !p) {
    if (action !== "dismiss") deps.showDetails(undefined);
    return;
  }
  // With local-only clients, a guessed client name could miss one of them and send a private
  // meeting to the cloud: open the form so you can check the name first.
  if (action === "start" && p && needsCheck(p)) {
    deps.showDetails(p);
    return;
  }
  if (action === "start") await deps.startMeeting(p);
  else if (action === "details") deps.showDetails(p);
}

/** Whether Start Derek should open the form first: the client is a guess and you have local-only clients. */
function needsCheck(p: MeetingPrefill): boolean {
  return clientNeedsCheck(p, loadSettings().localOnlyClients);
}

/** Where the pop-up goes: the top right, like the panel, so it's near where the panel will be. */
export function promptBounds(): Electron.Rectangle {
  const area = screen.getPrimaryDisplay().workArea;
  const width = 360;
  const height = 190;
  return { x: area.x + area.width - width - 16, y: area.y + 16, width, height };
}

// ---------------------------------------------------------------- noticing calls

/** (Re)start watching for calls, or stop, to match the settings. */
export function restartCallWatch(): void {
  stopCallWatch();
  if (!loadSettings().calendar.popOnCall) {
    detection = { available: isMac ? !!helperPath() : isWin };
    deps?.changed();
    return;
  }
  if (isWin) startWindowsWatch();
  else if (isMac) startMacWatch();
  else detection = { available: false, reason: "Derek notices calls on a Mac or Windows PC only." };
  deps?.changed();
}

function stopCallWatch(): void {
  if (micTimer) clearInterval(micTimer);
  micTimer = undefined;
  const h = micHelper;
  micHelper = undefined;
  h?.kill();
}

function sample(uses: MicUse[]): void {
  const started = detector.update(uses);
  if (started) onCallStarted(started);
}

const MIC_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone";

function startWindowsWatch(): void {
  detection = { available: true };
  let busy = false;
  micTimer = setInterval(() => {
    if (busy) return;
    busy = true;
    execFile("reg", ["query", MIC_KEY, "/s"], { windowsHide: true, timeout: 10_000, maxBuffer: 5_000_000 }, (err, stdout) => {
      busy = false;
      if (err) return;
      sample(parseWindowsMicRegistry(stdout, process.execPath));
    });
  }, 3000);
}

function startMacWatch(): void {
  const bin = helperPath();
  if (!bin) {
    detection = { available: false, reason: "The helper that notices calls is missing from this copy of Derek. Download Derek again." };
    return;
  }
  detection = { available: true };
  const child = spawn(bin, ["mic"], { stdio: ["ignore", "pipe", "ignore"] });
  micHelper = child;
  let buf = "";
  let current: MicUse[] = [];
  child.stdout?.on("data", (chunk: Buffer) => {
    buf += chunk.toString("utf8");
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      try {
        const apps = (JSON.parse(line) as { apps?: string[] }).apps ?? [];
        current = apps.map((id) => ({ id, app: callAppName(id) }));
      } catch {
        // ignore a partial line
      }
    }
  });
  // The helper reports changes; sample the latest every 1.5 s so a call needs two samples.
  micTimer = setInterval(() => sample(current), 1500);
  child.on("exit", (code) => {
    if (micHelper !== child) return;
    micHelper = undefined;
    deps?.log("call watcher stopped", { code });
    if (micRestarts++ < 5) setTimeout(() => restartCallWatch(), 30_000);
    else detection = { available: false, reason: "The helper that notices calls keeps stopping. See the log." };
  });
}
