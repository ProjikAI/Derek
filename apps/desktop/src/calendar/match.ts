// Deciding which calendar events are meetings, which one a call belongs to, who the client is,
// and what Derek is told about the meeting. No I/O here, so it can all be tested.

import { agendaText } from "./ics.js";
import type { CalendarEvent, EventSummary, MeetingPrefill, Person } from "./types.js";

export interface Me {
  /** Your email addresses, lower case. */
  emails: Set<string>;
  /** Your organisation's email domains: people there aren't the client. */
  domains: Set<string>;
}

/** Personal email providers: an address there says nothing about which company someone is from. */
const FREE_MAIL = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "ymail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "gmx.com",
  "bigpond.com",
  "bigpond.net.au",
  "optusnet.com.au",
  "fastmail.com",
  "hey.com",
  "zoho.com",
]);

/** Addresses that are rooms, groups or calendars, not people. */
const NOT_A_PERSON = /resource\.calendar\.google\.com$|group\.calendar\.google\.com$|^(?:noreply|no-reply|calendar|room|rooms)@/i;

export function domainOf(email: string | undefined): string | undefined {
  const d = email?.split("@")[1]?.trim().toLowerCase();
  return d || undefined;
}

export function makeMe(emails: Iterable<string>): Me {
  const list = [...emails].map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@"));
  return {
    emails: new Set(list),
    domains: new Set(list.map(domainOf).filter((d): d is string => !!d && !FREE_MAIL.has(d))),
  };
}

function isMe(p: Person, me: Me): boolean {
  return !!p.isMe || (!!p.email && me.emails.has(p.email));
}

/** Other people in the meeting: not you, not rooms. */
export function others(ev: CalendarEvent, me: Me): Person[] {
  const seen = new Set<string>();
  const out: Person[] = [];
  for (const p of [ev.organizer, ...ev.attendees]) {
    if (!p || isMe(p, me)) continue;
    if (p.email && NOT_A_PERSON.test(p.email)) continue;
    const key = p.email ?? p.name ?? "";
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

/** Whether you said no to it. */
export function declined(ev: CalendarEvent, me: Me): boolean {
  return ev.attendees.some((p) => isMe(p, me) && p.status === "declined");
}

/**
 * Whether an event looks like a meeting Derek could help with: a timed event with someone else
 * in it or a call link, that isn't cancelled or declined, and is shorter than a working day.
 */
export function isMeeting(ev: CalendarEvent, me: Me): boolean {
  if (ev.allDay || ev.cancelled || declined(ev, me)) return false;
  if (ev.end - ev.start > 8 * 3_600_000) return false;
  return !!ev.joinUrl || others(ev, me).length > 0;
}

/** The same meeting can be in two calendars (say, Google and the Mac's Calendar): keep one. */
export function dedupe(events: CalendarEvent[]): CalendarEvent[] {
  // Calendars give the same meeting different ids, so match on title and start time, unless
  // the two copies disagree on something that would be the same (the call link or organiser).
  const seen = new Map<string, CalendarEvent[]>();
  for (const ev of events) {
    const key = `${ev.title.trim().toLowerCase()}|${ev.start}`;
    const list = seen.get(key) ?? [];
    const i = list.findIndex((p) => sameMeeting(p, ev));
    if (i < 0) list.push(ev);
    else if (detail(ev) > detail(list[i]!)) list[i] = ev;
    seen.set(key, list);
  }
  return [...seen.values()].flat().sort((a, b) => a.start - b.start);
}

function sameMeeting(a: CalendarEvent, b: CalendarEvent): boolean {
  // The same calendar id from two sources is the same meeting, even if the links differ a little.
  if (a.uid && a.uid === b.uid) return true;
  if (a.source === b.source && a.uid !== b.uid) return false;
  if (a.joinUrl && b.joinUrl && a.joinUrl !== b.joinUrl) return false;
  const oa = a.organizer?.email;
  const ob = b.organizer?.email;
  return !(oa && ob && oa !== ob);
}

function detail(ev: CalendarEvent): number {
  return (ev.joinUrl ? 2 : 0) + ev.attendees.length + (ev.description ? 1 : 0);
}

/** Meetings that haven't finished yet, soonest first. */
export function upcoming(events: CalendarEvent[], now: number, me: Me, limit = 5): CalendarEvent[] {
  return events.filter((ev) => ev.end > now && isMeeting(ev, me)).slice(0, limit);
}

/**
 * The meeting a call that's just started belongs to: one that starts within 15 minutes or is
 * under way. A meeting with a call link wins, then the one whose start is closest.
 */
export function meetingForCall(events: CalendarEvent[], now: number, me: Me): CalendarEvent | undefined {
  const candidates = events.filter((ev) => isMeeting(ev, me) && ev.start - 15 * 60_000 <= now && now < ev.end - 60_000);
  candidates.sort((a, b) => Number(!!b.joinUrl) - Number(!!a.joinUrl) || Math.abs(a.start - now) - Math.abs(b.start - now));
  return candidates[0];
}

/** Meetings to remind you of now: starting within `minutesBefore`, and not more than 5 minutes ago. */
export function dueReminders(events: CalendarEvent[], now: number, me: Me, minutesBefore: number, shown: Set<string>): CalendarEvent[] {
  if (minutesBefore <= 0) return [];
  return events.filter(
    (ev) => !shown.has(ev.id) && isMeeting(ev, me) && ev.start - minutesBefore * 60_000 <= now && now < ev.start + 5 * 60_000,
  );
}

// ---------------------------------------------------------------- the client

/** The other side's company email domains, most common first. */
export function clientDomains(ev: CalendarEvent, me: Me): string[] {
  const count = new Map<string, number>();
  for (const p of others(ev, me)) {
    const d = domainOf(p.email);
    if (!d || FREE_MAIL.has(d) || me.domains.has(d)) continue;
    count.set(d, (count.get(d) ?? 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([d]) => d);
}

/** Second-level labels that come before a country code, as in "acme.com.au". */
const SECOND_LEVEL = new Set(["com", "co", "net", "org", "gov", "edu", "ac", "asn", "id"]);

/** "acme-corp.com.au" → "acme-corp"; "mail.globex.co.uk" → "globex". */
export function orgLabel(domain: string): string {
  const parts = domain.toLowerCase().split(".").filter(Boolean);
  const at = (i: number) => parts[i] ?? "";
  if (parts.length <= 1) return at(0) || domain;
  const n = parts.length;
  return n >= 3 && at(n - 1).length === 2 && SECOND_LEVEL.has(at(n - 2)) ? at(n - 3) : at(n - 2);
}

function titleCase(label: string): string {
  return label
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Who the client is, from the other people's email domains:
 * 1. a domain you've used for a client before;
 * 2. a client you've met before whose name matches the domain ("Acme Corp" for acme-corp.com);
 * 3. otherwise the domain as a name ("Acme Corp").
 * No guess when everyone else is from your organisation or uses personal email.
 */
export function guessClient(ev: CalendarEvent, me: Me, known: { domains: Record<string, string>; clients: string[] }): string | undefined {
  return pickClient(ev, me, known).client;
}

/**
 * The client, and whether Derek is sure of it: only a name you used before for one of these
 * email domains counts as sure. Anything worked out from a domain's name is a guess.
 */
export function pickClient(ev: CalendarEvent, me: Me, known: { domains: Record<string, string>; clients: string[] }): { client?: string; sure: boolean } {
  const domains = clientDomains(ev, me);
  for (const d of domains) if (known.domains[d]) return { client: known.domains[d], sure: true };
  return { client: guessFromName(domains, known), sure: false };
}

function guessFromName(domains: string[], known: { clients: string[] }): string | undefined {
  for (const d of domains) {
    const label = squash(orgLabel(d));
    // "Acme Corp" for acme-corp.com, or "Acme" for acme-corp.com when that's the name you use.
    // An exact match anywhere beats a shorter or longer form.
    const match =
      known.clients.find((c) => squash(c) === label) ??
      known.clients.find((c) => {
        const k = squash(c);
        return (label.length >= 4 && k.startsWith(label)) || (k.length >= 4 && label.startsWith(k));
      });
    if (match) return match;
  }
  return domains[0] ? titleCase(orgLabel(domains[0])) : undefined;
}

/**
 * Your own addresses, guessed when you haven't set them: Google names a calendar's feed after
 * its owner's address, and an address on most of your meetings is almost certainly yours.
 */
export function guessMyEmails(calendarNames: (string | undefined)[], events: CalendarEvent[]): string[] {
  const out = new Set<string>();
  for (const n of calendarNames) if (n && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(n.trim())) out.add(n.trim().toLowerCase());
  for (const ev of events) for (const p of ev.attendees) if (p.isMe && p.email) out.add(p.email);
  if (out.size) return [...out];
  const withPeople = events.filter((e) => e.attendees.length > 0);
  if (withPeople.length < 3) return [];
  const count = new Map<string, number>();
  for (const ev of withPeople) {
    for (const p of new Set([ev.organizer?.email, ...ev.attendees.map((a) => a.email)])) if (p) count.set(p, (count.get(p) ?? 0) + 1);
  }
  const [top] = [...count.entries()].sort((a, b) => b[1] - a[1]);
  return top && top[1] >= withPeople.length * 0.8 ? [top[0]] : [];
}

// ---------------------------------------------------------------- what Derek is told

function personLine(p: Person): string {
  const d = domainOf(p.email);
  if (p.name && d) return `${p.name} (${d})`;
  return p.name ?? p.email ?? "";
}

/** The invite as a short document: when, who, and the agenda without the joining instructions. */
export function inviteDoc(ev: CalendarEvent, me: Me): { name: string; text: string } {
  const when = new Date(ev.start).toLocaleString([], { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
  const people = others(ev, me).map(personLine).filter(Boolean);
  const agenda = agendaText(ev.description);
  const lines = [`Meeting: ${ev.title}`, `When: ${when}`];
  if (people.length) lines.push(`With: ${people.join(", ")}`);
  if (agenda) lines.push("", "From the invite:", agenda);
  return { name: "Calendar invite", text: lines.join("\n") };
}

export function prefill(ev: CalendarEvent, me: Me, known: { domains: Record<string, string>; clients: string[] }): MeetingPrefill {
  const { client, sure } = pickClient(ev, me, known);
  return { eventId: ev.id, title: ev.title, client, clientSure: sure, doc: inviteDoc(ev, me) };
}

/**
 * Whether to check the client before starting: with local-only clients, a guessed name could miss
 * one of them and send a private meeting to the cloud. A sure name, or one already on the
 * local-only list, needs no check.
 */
export function clientNeedsCheck(p: MeetingPrefill, localOnly: string[]): boolean {
  if (!p.client || p.clientSure || localOnly.length === 0) return false;
  // The same comparison that decides whether a meeting is local-only when it starts.
  const same = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const client = same(p.client);
  return !localOnly.some((c) => same(c) === client);
}

export function summary(ev: CalendarEvent, me: Me, known: { domains: Record<string, string>; clients: string[] }): EventSummary {
  return {
    id: ev.id,
    title: ev.title,
    start: ev.start,
    end: ev.end,
    app: ev.app,
    client: guessClient(ev, me, known),
    people: others(ev, me).map((p) => p.name ?? p.email ?? "").filter(Boolean),
  };
}
