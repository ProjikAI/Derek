// Reads a calendar subscription (an .ics feed from Google, Outlook, iCloud and most others)
// into the meetings that fall in a time window, with repeating meetings expanded.

import ICAL from "ical.js";
import type { CalendarEvent, CallApp, Person } from "./types.js";

export interface ParsedCalendar {
  /** The calendar's own name. Google uses the owner's email address. */
  name?: string;
  events: CalendarEvent[];
}

/** Repeats looked at per meeting, so a daily meeting from years ago can't stall the app. */
const MAX_OCCURRENCES = 5000;

export function parseIcs(text: string, opts: { source: string; from: number; to: number }): ParsedCalendar {
  const root = new ICAL.Component(ICAL.parse(text));
  const cal = root.name === "vcalendar" ? root : root.getFirstSubcomponent("vcalendar") ?? root;

  // Time zones the feed defines (Outlook's use Windows names, such as "AUS Eastern Standard Time").
  for (const tz of cal.getAllSubcomponents("vtimezone")) {
    try {
      const zone = new ICAL.Timezone(tz);
      if (zone.tzid && !ICAL.TimezoneService.has(zone.tzid)) ICAL.TimezoneService.register(zone, zone.tzid);
    } catch {
      // A broken definition: those times are read by the zone's name instead (see toEpoch).
    }
  }

  // Group by UID: the main event, plus any changed occurrences (RECURRENCE-ID).
  const masters = new Map<string, ICAL.Event>();
  const exceptions: ICAL.Event[] = [];
  for (const comp of cal.getAllSubcomponents("vevent")) {
    let ev: ICAL.Event;
    try {
      ev = new ICAL.Event(comp);
    } catch {
      continue;
    }
    if (!ev.startDate) continue;
    if (ev.isRecurrenceException()) exceptions.push(ev);
    else masters.set(ev.uid || `${ev.summary}|${ev.startDate}`, ev);
  }
  // Each changed occurrence is read at its own (new) time, and the original slot it replaces is
  // skipped. That way a meeting moved into the window from outside it, or out of it, is right.
  const replaced = new Map<string, Set<number>>();
  // "This and following" changes (RANGE=THISANDFUTURE) also move every later occurrence.
  // The move is measured in clock time (09:00 to 10:00 is an hour, whatever the date), and each
  // later meeting is read by the changed meeting's clock, so a series moved across a
  // daylight-saving change, or into another time zone, keeps its new time every week.
  const ranges = new Map<string, { from: number; shift: number; clock: number; length: number; item: ICAL.Event }[]>();
  for (const ex of exceptions) {
    try {
      const at = toEpoch(ex.recurrenceId, tzidOf(ex, "recurrence-id"));
      if (!replaced.has(ex.uid)) replaced.set(ex.uid, new Set());
      replaced.get(ex.uid)!.add(at);
      const range = ex.component.getFirstProperty("recurrence-id")?.getParameter("range");
      if (typeof range === "string" && range.toUpperCase() === "THISANDFUTURE") {
        const s = toEpoch(ex.startDate, tzidOf(ex, "dtstart"));
        const e = ex.endDate ? toEpoch(ex.endDate, tzidOf(ex, "dtend") ?? tzidOf(ex, "dtstart")) : s;
        const list = ranges.get(ex.uid) ?? [];
        // Both read by the series' own clock, in case the feed wrote RECURRENCE-ID in another zone.
        const master = masters.get(ex.uid);
        const from = master && !ex.recurrenceId.isDate ? seriesClock(at, master) : ex.recurrenceId;
        const clock = wallSeconds(ex.startDate) - wallSeconds(from);
        list.push({ from: at, shift: s - at, clock, length: Math.max(0, e - s), item: ex });
        list.sort((a, b) => a.from - b.from);
        ranges.set(ex.uid, list);
      }
    } catch {
      // No usable RECURRENCE-ID: it still shows at its own time below.
    }
  }

  const out: CalendarEvent[] = [];
  const addAt = (uid: string, item: ICAL.Event, s: number, e: number, allDay: boolean) => {
    if (e <= opts.from || s >= opts.to) return;
    out.push(toEvent(item, opts.source, s, Math.max(e, s), allDay, uid));
  };
  const add = (ev: ICAL.Event, item: ICAL.Event, start: ICAL.Time, end: ICAL.Time) => {
    const s = toEpoch(start, tzidOf(item, "dtstart"));
    const e = end ? toEpoch(end, tzidOf(item, "dtend") ?? tzidOf(item, "dtstart")) : s;
    addAt(ev.uid, item, s, e, start.isDate);
  };

  for (const ex of exceptions) {
    try {
      add(ex, ex, ex.startDate, ex.endDate);
    } catch {
      // skip an unreadable change
    }
  }

  for (const ev of masters.values()) {
    try {
      if (!ev.isRecurring()) {
        add(ev, ev, ev.startDate, ev.endDate);
        continue;
      }
      const moves = ranges.get(ev.uid) ?? [];
      const reach = Math.max(0, ...moves.map((m) => Math.max(Math.abs(m.shift), Math.abs(m.clock) * 1000)));
      const it = ev.iterator();
      for (let n = 0, next = it.next(); next && n < MAX_OCCURRENCES; n++, next = it.next()) {
        // Rough bounds first (a day's margin covers any time zone, plus any series move), exact times after.
        const rough = next.toJSDate().getTime();
        if (rough > opts.to + 86_400_000 + reach) break;
        if (rough < opts.from - 2 * 86_400_000 - reach) continue;
        const slot = toEpoch(next, tzidOf(ev, "dtstart"));
        if (replaced.get(ev.uid)?.has(slot)) continue;
        // The latest "this and following" change before this slot moves it.
        const move = moves.filter((m) => m.from < slot).pop();
        if (move) {
          // An extra date (RDATE) can be written in another zone: read it by the series' clock first.
          const shifted = next.isDate ? next.clone() : seriesClock(slot, ev);
          shifted.adjust(0, 0, 0, move.clock);
          // The same clock reading, in the changed meeting's time zone.
          const t = move.item.startDate.clone();
          t.year = shifted.year;
          t.month = shifted.month;
          t.day = shifted.day;
          if (!t.isDate) {
            t.hour = shifted.hour;
            t.minute = shifted.minute;
            t.second = shifted.second;
          }
          const s = toEpoch(t, tzidOf(move.item, "dtstart"));
          addAt(ev.uid, move.item, s, s + move.length, next.isDate);
          continue;
        }
        const end = next.clone();
        end.addDuration(ev.duration);
        add(ev, ev, next, end);
      }
    } catch {
      // One unreadable meeting shouldn't hide the rest of the calendar.
    }
  }

  out.sort((a, b) => a.start - b.start);
  const name = cal.getFirstPropertyValue("x-wr-calname");
  return { name: typeof name === "string" ? name : undefined, events: out };
}

/** The clock reading of a moment in a series' own time zone (named, UTC or this computer's). */
function seriesClock(ms: number, series: ICAL.Event): ICAL.Time {
  const start = series.startDate;
  const zoneId = start.zone?.tzid;
  const utc = zoneId === "UTC" || zoneId === "Z" || start.zone === ICAL.Timezone.utcTimezone;
  const iana = utc ? undefined : ianaZone(tzidOf(series, "dtstart") ?? zoneId);
  // A zone only the feed defines (as in toEpoch): read by the feed's own rules.
  if (!utc && !iana && zoneId && zoneId !== "floating" && ICAL.TimezoneService.has(zoneId)) {
    const t = ICAL.Time.fromJSDate(new Date(ms), true).convertToZone(ICAL.TimezoneService.get(zoneId)!);
    return ICAL.Time.fromData({ year: t.year, month: t.month, day: t.day, hour: t.hour, minute: t.minute, second: t.second, isDate: false });
  }
  const d = new Date(utc ? ms : iana ? ms + zoneOffset(iana, ms) : ms - new Date(ms).getTimezoneOffset() * 60_000);
  return ICAL.Time.fromData({
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    isDate: false,
  });
}

/** A time's clock reading in seconds, ignoring its time zone. */
function wallSeconds(t: ICAL.Time): number {
  return Date.UTC(t.year, t.month - 1, t.day, t.isDate ? 0 : t.hour, t.isDate ? 0 : t.minute, t.isDate ? 0 : t.second) / 1000;
}

function tzidOf(ev: ICAL.Event, prop: string): string | undefined {
  const p = ev.component.getFirstProperty(prop);
  const tz = p?.getParameter("tzid");
  return typeof tz === "string" ? tz : undefined;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function toEvent(item: ICAL.Event, source: string, start: number, end: number, allDay: boolean, uid: string): CalendarEvent {
  const c = item.component;
  const description = plainText(str(c.getFirstPropertyValue("description")) ?? altDescription(c));
  const location = str(c.getFirstPropertyValue("location"));
  const join = findJoinUrl([
    str(c.getFirstPropertyValue("x-google-conference")),
    str(c.getFirstPropertyValue("x-microsoft-skypeteamsmeetingurl")),
    str(c.getFirstPropertyValue("x-microsoft-onlinemeetingconflink")),
    location,
    str(c.getFirstPropertyValue("url")),
    description,
  ]);
  const status = str(c.getFirstPropertyValue("status"))?.toUpperCase();
  return {
    id: `${source}:${uid}:${start}`,
    uid,
    source,
    title: str(item.summary) ?? "Untitled meeting",
    start,
    end,
    allDay,
    location,
    description,
    organizer: person(c.getFirstProperty("organizer")),
    attendees: c.getAllProperties("attendee").map(person).filter((p): p is Person => !!p),
    joinUrl: join?.url,
    app: join?.app,
    cancelled: status === "CANCELLED",
  };
}

function altDescription(c: ICAL.Component): string | undefined {
  // Outlook sometimes puts the invite only in an HTML version.
  return str(c.getFirstPropertyValue("x-alt-desc"));
}

function person(p: ICAL.Property | null): Person | undefined {
  if (!p) return undefined;
  const value = str(p.getFirstValue());
  const email = value?.replace(/^mailto:/i, "").toLowerCase();
  const name = str(p.getParameter("cn"))?.replace(/^"|"$/g, "");
  const ps = str(p.getParameter("partstat"))?.toLowerCase();
  const status = ps === "accepted" || ps === "declined" || ps === "tentative" || ps === "needs-action" ? ps : undefined;
  if (!email && !name) return undefined;
  return { name: name && name.toLowerCase() !== email ? name : undefined, email: email?.includes("@") ? email : undefined, status };
}

// ---------------------------------------------------------------- times

/**
 * The real moment of a calendar time. A named zone is converted by the computer's own time
 * zone rules, which stay current; the feed's VTIMEZONE is used only for names the computer
 * doesn't know; a time with no zone is the computer's local time.
 */
export function toEpoch(t: ICAL.Time, tzid?: string): number {
  if (t.isDate) return new Date(t.year, t.month - 1, t.day).getTime();
  const zoneId = t.zone?.tzid;
  if (zoneId === "UTC" || zoneId === "Z" || t.zone === ICAL.Timezone.utcTimezone) {
    return Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second);
  }
  const iana = ianaZone(tzid ?? zoneId);
  if (iana) return wallTimeToEpoch(t, iana);
  if (zoneId && zoneId !== "floating" && ICAL.TimezoneService.has(zoneId)) return t.toUnixTime() * 1000;
  return new Date(t.year, t.month - 1, t.day, t.hour, t.minute, t.second).getTime();
}

const validZones = new Map<string, boolean>();
function isIana(tz: string): boolean {
  let ok = validZones.get(tz);
  if (ok === undefined) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      ok = true;
    } catch {
      ok = false;
    }
    validZones.set(tz, ok);
  }
  return ok;
}

/** An IANA zone for a calendar's zone name: IANA names as they are, Windows names mapped. */
export function ianaZone(tzid: string | undefined): string | undefined {
  if (!tzid) return undefined;
  const name = tzid.replace(/^\/+/, "").replace(/^"|"$/g, "").trim();
  if (!name || name === "floating") return undefined;
  if (WINDOWS_ZONES[name]) return WINDOWS_ZONES[name];
  if (/^[A-Za-z_]+\/[A-Za-z_\-+/0-9]+$/.test(name) && isIana(name)) return name;
  // Some feeds prefix a vendor path, such as "/mozilla.org/20050126_1/Australia/Sydney".
  const tail = name.match(/([A-Za-z_]+\/[A-Za-z_\-+]+)$/)?.[1];
  return tail && isIana(tail) ? tail : undefined;
}

/** Epoch ms for a wall-clock time in an IANA zone. */
export function wallTimeToEpoch(t: { year: number; month: number; day: number; hour: number; minute: number; second: number }, tz: string): number {
  const asUtc = Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second);
  let ts = asUtc - zoneOffset(tz, asUtc);
  const again = asUtc - zoneOffset(tz, ts);
  if (again !== ts) ts = again;
  return ts;
}

const offsetFormats = new Map<string, Intl.DateTimeFormat>();
function zoneOffset(tz: string, ts: number): number {
  let f = offsetFormats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    offsetFormats.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(ts))) p[x.type] = Number(x.value);
  const n = (k: string) => p[k] ?? 0;
  const wall = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour") % 24, n("minute"), n("second"));
  return wall - Math.floor(ts / 1000) * 1000;
}

/** Windows time zone names that Outlook and Exchange put in feeds, mapped to IANA. */
const WINDOWS_ZONES: Record<string, string> = {
  "AUS Eastern Standard Time": "Australia/Sydney",
  "AUS Central Standard Time": "Australia/Darwin",
  "Cen. Australia Standard Time": "Australia/Adelaide",
  "E. Australia Standard Time": "Australia/Brisbane",
  "Tasmania Standard Time": "Australia/Hobart",
  "W. Australia Standard Time": "Australia/Perth",
  "Aus Central W. Standard Time": "Australia/Eucla",
  "Lord Howe Standard Time": "Australia/Lord_Howe",
  "New Zealand Standard Time": "Pacific/Auckland",
  "UTC": "UTC",
  "Coordinated Universal Time": "UTC",
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "W. Europe Standard Time": "Europe/Berlin",
  "Romance Standard Time": "Europe/Paris",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "E. Europe Standard Time": "Europe/Chisinau",
  "FLE Standard Time": "Europe/Kiev",
  "GTB Standard Time": "Europe/Bucharest",
  "Russian Standard Time": "Europe/Moscow",
  "Israel Standard Time": "Asia/Jerusalem",
  "South Africa Standard Time": "Africa/Johannesburg",
  "Arabian Standard Time": "Asia/Dubai",
  "Arab Standard Time": "Asia/Riyadh",
  "India Standard Time": "Asia/Kolkata",
  "Pakistan Standard Time": "Asia/Karachi",
  "Bangladesh Standard Time": "Asia/Dhaka",
  "SE Asia Standard Time": "Asia/Bangkok",
  "Singapore Standard Time": "Asia/Singapore",
  "China Standard Time": "Asia/Shanghai",
  "Taipei Standard Time": "Asia/Taipei",
  "W. Australia": "Australia/Perth",
  "Tokyo Standard Time": "Asia/Tokyo",
  "Korea Standard Time": "Asia/Seoul",
  "West Pacific Standard Time": "Pacific/Port_Moresby",
  "Fiji Standard Time": "Pacific/Fiji",
  "Hawaiian Standard Time": "Pacific/Honolulu",
  "Alaskan Standard Time": "America/Anchorage",
  "Pacific Standard Time": "America/Los_Angeles",
  "US Mountain Standard Time": "America/Phoenix",
  "Mountain Standard Time": "America/Denver",
  "Central Standard Time": "America/Chicago",
  "Canada Central Standard Time": "America/Regina",
  "Central America Standard Time": "America/Guatemala",
  "Central Standard Time (Mexico)": "America/Mexico_City",
  "Eastern Standard Time": "America/New_York",
  "US Eastern Standard Time": "America/Indianapolis",
  "Atlantic Standard Time": "America/Halifax",
  "Newfoundland Standard Time": "America/St_Johns",
  "SA Pacific Standard Time": "America/Bogota",
  "SA Eastern Standard Time": "America/Cayenne",
  "E. South America Standard Time": "America/Sao_Paulo",
  "Argentina Standard Time": "America/Buenos_Aires",
  "Pacific SA Standard Time": "America/Santiago",
};

// ---------------------------------------------------------------- invite text and join links

const JOIN_PATTERNS: [CallApp, RegExp][] = [
  ["zoom", /https:\/\/[\w.-]*zoom(?:gov)?\.(?:us|com)\/(?:j|my|w|s)\/[^\s<>"')\]]+/i],
  ["teams", /https:\/\/teams\.(?:microsoft|live)\.com\/(?:l\/meetup-join|meet)\/[^\s<>"')\]]+/i],
  ["meet", /https:\/\/meet\.google\.com\/[a-z]{3,4}-[a-z]{3,4}-[a-z]{3,4}/i],
  ["webex", /https:\/\/[\w.-]+\.webex\.com\/[^\s<>"')\]]+/i],
];

/** The first link to a video call in these texts, in order. */
export function findJoinUrl(texts: (string | undefined)[]): { url: string; app: CallApp } | undefined {
  for (const t of texts) {
    if (!t) continue;
    for (const [app, re] of JOIN_PATTERNS) {
      const m = t.match(re);
      if (m) return { url: m[0].replace(/[.,;]+$/, ""), app };
    }
  }
  return undefined;
}

/** Invite text as plain text: HTML removed, entities decoded, blank runs collapsed. */
export function plainText(s: string | undefined): string | undefined {
  if (!s) return undefined;
  let t = s;
  if (/<\/?(?:p|br|div|span|a|b|i|ul|li|html|table)\b/i.test(t)) {
    t = t
      .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h\d)\b[^>]*>/gi, "\n")
      .replace(/<li\b[^>]*>/gi, "- ")
      .replace(/<a\b[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, (_m, href: string, label: string) => (label.includes("http") ? label : `${label} ${href}`))
      .replace(/<[^>]+>/g, "");
  }
  t = t
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return t || undefined;
}

/**
 * The invite with the joining instructions taken out: call links, dial-in numbers, meeting
 * IDs and passcodes, and the boilerplate around them. What's left is usually the agenda.
 */
export function agendaText(description: string | undefined): string | undefined {
  if (!description) return undefined;
  // Google wraps its joining instructions between two "-::~:~::~" lines.
  const text0 = description.replace(/-::~[:~]+-[\s\S]*?-::~[:~]+-/g, "");
  const boiler = [
    // Call and help links; other links (a document, a ticket) are part of the agenda.
    /https?:\/\/(?:[\w-]+\.)*(?:zoom(?:gov)?\.(?:us|com)|teams\.(?:microsoft|live)\.com|meet\.google\.com|webex\.com|support\.google\.com|aka\.ms|go\.microsoft\.com|g\.co|calendar\.google\.com)\b/i,
    /\b(meeting|conference|webinar)\s*(id|number)\b/i,
    /\b(passcode|password|pin)\b\s*[:#]/i,
    /\bdial[- ]?in\b|\bdial by your location\b|\bfind your local number\b|\bjoin by phone\b|\bjoin by video system\b|\bjoin with google meet\b/i,
    /\bjoin (?:zoom )?meeting\b|\bjoin the meeting now\b|\bclick here to join\b|\bjoin on your computer\b|\bjoin: /i,
    /\bmicrosoft teams\b.*\b(meeting|need help)\b|^microsoft teams$|\bneed help\?|\bfor organi[sz]ers\b|\bmeeting options\b|\blearn more\b|\breset dial-in pin\b/i,
    /\bone tap mobile\b|\bphone conference id\b|\bsip:|\bh\.323\b|@zoomcrc\.com|\.webex\.com/i,
    /\bplease do not edit this section\b|\bdownload teams\b|\bjoin on the web\b/i,
    /\binvitation from google calendar\b|\byou are receiving this\b|\bforwarding this invitation\b|\binvitations? from google\b|\blearn more about meet\b|\bmore phone numbers\b|\bmore options\b/i,
    /^[+\d][\d\s,#*()+-]{7,}$/,
    /^[-_=─—.*:~\s]{6,}$/,
  ];
  // Any other link carrying a passcode comes out, keeping the rest of its line.
  const lines = text0
    .split("\n")
    .map((l) => l.replace(/https?:\/\/\S*[?&](?:pwd|passcode|password|pin|tk)=\S*/gi, "").replace(/[ \t]{2,}/g, " "))
    .filter((l) => !boiler.some((re) => re.test(l.trim())));
  const text = lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length >= 3 ? text : undefined;
}
