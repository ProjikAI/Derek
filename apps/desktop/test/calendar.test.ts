import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agendaText, findJoinUrl, ianaZone, parseIcs, plainText, wallTimeToEpoch } from "../src/calendar/ics.js";
import {
  clientNeedsCheck,
  dedupe,
  dueReminders,
  guessClient,
  guessMyEmails,
  inviteDoc,
  isMeeting,
  makeMe,
  meetingForCall,
  orgLabel,
  prefill,
  upcoming,
} from "../src/calendar/match.js";
import type { CalendarEvent } from "../src/calendar/types.js";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/calendar/${name}`, import.meta.url), "utf8");
const from = Date.UTC(2026, 11, 6); // 6 Dec 2026
const to = Date.UTC(2026, 11, 16);
const me = makeMe(["sam@example-consulting.com"]);
const known = { domains: {} as Record<string, string>, clients: [] as string[] };

function only(events: CalendarEvent[], title: string): CalendarEvent {
  const found = events.filter((e) => e.title === title);
  if (found.length !== 1) throw new Error(`expected one "${title}", found ${found.length}`);
  return found[0]!;
}

describe("reading a Google calendar feed", () => {
  const cal = parseIcs(fixture("google.ics"), { source: "g", from, to });

  it("reads the calendar name, which Google sets to the owner's address", () => {
    expect(cal.name).toBe("sam@example-consulting.com");
    expect(guessMyEmails([cal.name], cal.events)).toEqual(["sam@example-consulting.com"]);
  });

  it("reads times in the meeting's time zone", () => {
    const acme = only(cal.events, "Acme discovery call");
    // 10:00 in Sydney in December (daylight time, +11) is 23:00 UTC the day before.
    expect(new Date(acme.start).toISOString()).toBe("2026-12-07T23:00:00.000Z");
    expect(acme.end - acme.start).toBe(3_600_000);
  });

  it("finds the Meet link, the people, and the agenda", () => {
    const acme = only(cal.events, "Acme discovery call");
    expect(acme.app).toBe("meet");
    expect(acme.joinUrl).toBe("https://meet.google.com/abc-defg-hij");
    expect(acme.attendees.map((a) => a.email)).toContain("jane.smith@acme-corp.com.au");
    const doc = inviteDoc(acme, me);
    expect(doc.text).toContain("Acme discovery call");
    expect(doc.text).toContain("Jane Smith (acme-corp.com.au)");
    expect(doc.text).toContain("Pain points with the warehouse system");
    expect(doc.text).not.toMatch(/meet\.google|Learn more|Please do not edit/);
  });

  it("expands repeating meetings, skipping removed ones and moving changed ones", () => {
    const standups = cal.events.filter((e) => e.uid === "standup@google.com");
    const days = standups.map((e) => new Date(e.start).toISOString());
    // Mon 7 Dec moved to 9:30; Wed 9 Dec removed; Mon 21 Dec brought forward to Thu 10 Dec 3 pm;
    // Mon 14 Dec pushed back out of the window; Wed 16 Dec as normal (all +11).
    expect(days).toEqual(["2026-12-06T22:30:00.000Z", "2026-12-10T04:00:00.000Z", "2026-12-15T22:00:00.000Z"]);
    expect(standups[0]?.title).toBe("Team stand-up (moved)");
  });

  it("treats all-day events and declined meetings as not meetings", () => {
    const holiday = only(cal.events, "Office closed");
    expect(holiday.allDay).toBe(true);
    expect(isMeeting(holiday, me)).toBe(false);
    const globex = only(cal.events, "Globex catch-up");
    expect(globex.app).toBe("zoom");
    expect(isMeeting(globex, me)).toBe(false);
  });
});

describe("reading an Outlook feed", () => {
  const cal = parseIcs(fixture("outlook.ics"), { source: "o", from, to });

  it("understands Windows time zone names", () => {
    const tender = only(cal.events, "Initech tender walkthrough");
    expect(new Date(tender.start).toISOString()).toBe("2026-12-08T03:00:00.000Z");
  });

  it("finds the Teams link and drops the Teams boilerplate", () => {
    const tender = only(cal.events, "Initech tender walkthrough");
    expect(tender.app).toBe("teams");
    expect(tender.joinUrl).toMatch(/^https:\/\/teams\.microsoft\.com\/l\/meetup-join\//);
    const agenda = agendaText(tender.description);
    expect(agenda).toBe("Hi all, looking forward to walking through the tender.");
  });

  it("expands monthly rules such as the second Tuesday", () => {
    const reviews = cal.events.filter((e) => e.title === "Monthly review");
    expect(reviews.map((e) => new Date(e.start).toISOString())).toEqual(["2026-12-08T05:00:00.000Z"]);
  });

  it("names the client from the other side's email domain", () => {
    const tender = only(cal.events, "Initech tender walkthrough");
    expect(guessClient(tender, me, known)).toBe("Initech");
    expect(guessClient(tender, me, { domains: { "initech.example": "Initech Pty Ltd" }, clients: [] })).toBe("Initech Pty Ltd");
  });

  it("asks to check a guessed client name when there are local-only clients", () => {
    const tender = only(cal.events, "Initech tender walkthrough");
    const guessed = prefill(tender, me, { domains: {}, clients: [] });
    expect(guessed.client).toBe("Initech");
    expect(guessed.clientSure).toBe(false);
    // No local-only clients: nothing to protect, so Start Derek starts straight away.
    expect(clientNeedsCheck(guessed, [])).toBe(false);
    // A guess, with local-only clients it doesn't match: check first.
    expect(clientNeedsCheck(guessed, ["Initrode"])).toBe(true);
    // The guess is a local-only client: it stays on this computer anyway.
    expect(clientNeedsCheck(guessed, ["initech"])).toBe(false);
    // A name you used before for that email domain is sure.
    const learned = prefill(tender, me, { domains: { "initech.example": "Initech Pty Ltd" }, clients: [] });
    expect(learned.clientSure).toBe(true);
    expect(clientNeedsCheck(learned, ["Initrode"])).toBe(false);
  });
});

describe("a change to this and all later occurrences", () => {
  it("moves every later occurrence, keeping one-off changes", () => {
    const cal = parseIcs(fixture("series-move.ics"), { source: "s", from: Date.UTC(2026, 11, 5), to: Date.UTC(2026, 11, 8, 12) });
    expect(cal.events.map((e) => `${new Date(e.start).toISOString()} ${(e.end - e.start) / 60_000} ${e.title}`)).toEqual([
      "2026-12-05T00:00:00.000Z 60 Daily check-in (new time)",
      "2026-12-06T00:00:00.000Z 60 Daily check-in (new time)",
      "2026-12-07T02:00:00.000Z 30 Daily check-in (one-off)",
      "2026-12-08T00:00:00.000Z 60 Daily check-in (new time)",
    ]);
  });

  // A weekly Friday 9 a.m. New York meeting, moved to Mondays at 9 a.m. from the weekend the
  // clocks change. Every later Monday is still at 9 a.m. local time.
  const nyMove = (recur: string, moved: string) =>
    [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "UID:ny@example",
      "DTSTART;TZID=America/New_York:20260102T090000",
      "DTEND;TZID=America/New_York:20260102T093000",
      "RRULE:FREQ=WEEKLY;BYDAY=FR",
      "SUMMARY:Friday sync",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:ny@example",
      `RECURRENCE-ID;RANGE=THISANDFUTURE;TZID=America/New_York:${recur}T090000`,
      `DTSTART;TZID=America/New_York:${moved}T090000`,
      `DTEND;TZID=America/New_York:${moved}T093000`,
      "SUMMARY:Monday sync",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
  const local = (ms: number) => new Date(ms).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" });

  it("keeps the new local time when the move crosses the clocks going forward", () => {
    const cal = parseIcs(nyMove("20260306", "20260309"), { source: "s", from: Date.UTC(2026, 2, 8), to: Date.UTC(2026, 2, 31) });
    expect(cal.events.map((e) => `${local(e.start)} ${(e.end - e.start) / 60_000}`)).toEqual(["Mon 9:00 AM 30", "Mon 9:00 AM 30", "Mon 9:00 AM 30", "Mon 9:00 AM 30"]);
  });

  it("keeps the real time when a series moves between UTC and local time", () => {
    const feed = (dtstart: string, recur: string, moved: string) =>
      ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:z@example", `DTSTART:${dtstart}`, "DURATION:PT30M", "RRULE:FREQ=WEEKLY", "SUMMARY:Sync", "END:VEVENT",
        "BEGIN:VEVENT", "UID:z@example", `RECURRENCE-ID;RANGE=THISANDFUTURE:${recur}`, `DTSTART:${moved}`, "DURATION:PT30M", "SUMMARY:Sync", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    const opts = { source: "s", from: Date.UTC(2026, 0, 12), to: Date.UTC(2026, 0, 31) };
    // UTC to floating: each later meeting is at 10:00 on this computer's clock, like the moved one.
    const toLocal = parseIcs(feed("20260105T090000Z", "20260112T090000Z", "20260112T100000"), opts).events;
    expect(toLocal.map((e) => new Date(e.start).getHours())).toEqual(toLocal.map(() => 10));
    expect(toLocal.length).toBeGreaterThan(1);
    // Floating to UTC: each later meeting is at 10:00 UTC.
    const toUtc = parseIcs(feed("20260105T090000", "20260112T090000", "20260112T100000Z"), opts).events;
    expect(toUtc.map((e) => new Date(e.start).getUTCHours())).toEqual(toUtc.map(() => 10));
    expect(toUtc.length).toBeGreaterThan(1);
  });

  it("keeps a series moved from local time to UTC on its new time after the clocks change", () => {
    // A weekly 09:00 local meeting moved to 10:00 UTC from 19 October; the clocks go back on the 25th.
    const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:l@example", "DTSTART:20261005T090000", "DURATION:PT30M", "RRULE:FREQ=WEEKLY", "SUMMARY:Sync", "END:VEVENT",
      "BEGIN:VEVENT", "UID:l@example", "RECURRENCE-ID;RANGE=THISANDFUTURE:20261019T090000", "DTSTART:20261019T100000Z", "DURATION:PT30M", "SUMMARY:Sync", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    const ev = parseIcs(ics, { source: "s", from: Date.UTC(2026, 9, 18), to: Date.UTC(2026, 10, 10) }).events;
    expect(ev.map((e) => new Date(e.start).toISOString().slice(5, 16))).toEqual(["10-19T10:00", "10-26T10:00", "11-02T10:00", "11-09T10:00"]);
  });

  it("follows a series moved into another time zone", () => {
    const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:x@example", "DTSTART;TZID=America/New_York:20260302T090000", "DURATION:PT30M", "RRULE:FREQ=WEEKLY", "SUMMARY:Sync", "END:VEVENT",
      "BEGIN:VEVENT", "UID:x@example", "RECURRENCE-ID;RANGE=THISANDFUTURE;TZID=America/New_York:20260302T090000", "DTSTART;TZID=Europe/London:20260302T140000", "DURATION:PT30M", "SUMMARY:Sync", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    const ev = parseIcs(ics, { source: "s", from: Date.UTC(2026, 2, 1), to: Date.UTC(2026, 3, 1) }).events;
    const london = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });
    expect(ev.map((e) => london(e.start))).toEqual(ev.map(() => "14:00"));
    expect(ev.length).toBe(5);
  });

  it("moves an extra date written in UTC along with the series", () => {
    // Weekly 09:00 New York, plus an extra Saturday written as 14:00 UTC (09:00 New York). From
    // 5 January the series moves to 14:00 London time, so the Saturday is 14:00 London too.
    const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:r@example", "DTSTART;TZID=America/New_York:20251229T090000", "DURATION:PT30M", "RRULE:FREQ=WEEKLY", "RDATE:20260110T140000Z", "SUMMARY:Sync", "END:VEVENT",
      "BEGIN:VEVENT", "UID:r@example", "RECURRENCE-ID;RANGE=THISANDFUTURE;TZID=America/New_York:20260105T090000", "DTSTART;TZID=Europe/London:20260105T140000", "DURATION:PT30M", "SUMMARY:Sync", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    const ev = parseIcs(ics, { source: "s", from: Date.UTC(2026, 0, 4), to: Date.UTC(2026, 0, 20) }).events;
    expect(ev.map((e) => new Date(e.start).toISOString().slice(5, 16))).toEqual(["01-05T14:00", "01-10T14:00", "01-12T14:00", "01-19T14:00"]);
  });

  it("follows a time zone the feed defines itself", () => {
    // "Custom Eastern" follows US daylight saving, which changes on a different date from most computers' zones.
    const ics = ["BEGIN:VCALENDAR",
      "BEGIN:VTIMEZONE", "TZID:Custom Eastern",
      "BEGIN:STANDARD", "DTSTART:19701101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "END:STANDARD",
      "BEGIN:DAYLIGHT", "DTSTART:19700308T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "END:DAYLIGHT",
      "END:VTIMEZONE",
      "BEGIN:VEVENT", "UID:c@example", "DTSTART;TZID=Custom Eastern:20260223T090000", "DURATION:PT30M", "RRULE:FREQ=WEEKLY", "SUMMARY:Sync", "END:VEVENT",
      "BEGIN:VEVENT", "UID:c@example", "RECURRENCE-ID;RANGE=THISANDFUTURE;TZID=Custom Eastern:20260302T090000", "DTSTART;TZID=Custom Eastern:20260302T100000", "DURATION:PT30M", "SUMMARY:Sync", "END:VEVENT",
      "END:VCALENDAR"].join("\r\n");
    const ev = parseIcs(ics, { source: "s", from: Date.UTC(2026, 2, 1), to: Date.UTC(2026, 2, 20) }).events;
    // 10:00 Eastern: 15:00 UTC before 8 March, 14:00 UTC after.
    expect(ev.map((e) => new Date(e.start).toISOString().slice(5, 16))).toEqual(["03-02T15:00", "03-09T14:00", "03-16T14:00"]);
  });

  it("keeps the new local time when the move crosses the clocks going back", () => {
    const cal = parseIcs(nyMove("20261030", "20261102"), { source: "s", from: Date.UTC(2026, 10, 1), to: Date.UTC(2026, 10, 20) });
    expect(cal.events.map((e) => `${local(e.start)} ${(e.end - e.start) / 60_000}`)).toEqual(["Mon 9:00 AM 30", "Mon 9:00 AM 30", "Mon 9:00 AM 30"]);
  });
});

describe("times and text", () => {
  it("maps zone names", () => {
    expect(ianaZone("Australia/Sydney")).toBe("Australia/Sydney");
    expect(ianaZone("AUS Eastern Standard Time")).toBe("Australia/Sydney");
    expect(ianaZone("/mozilla.org/20050126_1/Europe/London")).toBe("Europe/London");
    expect(ianaZone("Not a zone")).toBeUndefined();
  });

  it("converts wall time across a daylight saving change", () => {
    const t = (month: number, day: number) => ({ year: 2026, month, day, hour: 9, minute: 0, second: 0 });
    expect(new Date(wallTimeToEpoch(t(7, 1), "Australia/Sydney")).toISOString()).toBe("2026-06-30T23:00:00.000Z");
    expect(new Date(wallTimeToEpoch(t(12, 1), "Australia/Sydney")).toISOString()).toBe("2026-11-30T22:00:00.000Z");
    expect(new Date(wallTimeToEpoch(t(3, 10), "America/New_York")).toISOString()).toBe("2026-03-10T13:00:00.000Z");
  });

  it("finds call links of each kind", () => {
    expect(findJoinUrl(["Join: https://acme.zoom.us/j/123456?pwd=x."])).toEqual({ url: "https://acme.zoom.us/j/123456?pwd=x", app: "zoom" });
    expect(findJoinUrl([undefined, "https://teams.live.com/meet/9876"])?.app).toBe("teams");
    expect(findJoinUrl(["https://acme.webex.com/acme/j.php?MTID=m1"])?.app).toBe("webex");
    expect(findJoinUrl(["Room 4, level 2"])).toBeUndefined();
  });

  it("keeps agenda items that link to documents, and drops call links", () => {
    const text = "Review the migration plan at https://example.com/migration\nConfirm the timeline\nJoin Zoom Meeting\nhttps://acme.zoom.us/j/123";
    expect(agendaText(text)).toBe("Review the migration plan at https://example.com/migration\nConfirm the timeline");
  });

  it("drops Zoom for Government links and any other link with a passcode", () => {
    expect(findJoinUrl(["https://agency.zoomgov.com/j/1612345678?pwd=abc"])?.app).toBe("zoom");
    const text = "Discuss budget\nhttps://agency.zoomgov.com/j/1612345678?pwd=abc\nhttps://video.example.net/room/9?passcode=xyz";
    expect(agendaText(text)).toBe("Discuss budget");
  });

  it("keeps the agenda on a line with a passcode link", () => {
    const text = "Read the contract at https://docs.example.net/contract before joining https://video.example.net/room/9?passcode=xyz";
    expect(agendaText(text)).toBe("Read the contract at https://docs.example.net/contract before joining");
  });

  it("turns HTML invites into text", () => {
    expect(plainText("<p>Agenda</p><ul><li>One &amp; two</li></ul>")).toBe("Agenda\n- One & two");
  });
});

describe("matching", () => {
  const ev = (over: Partial<CalendarEvent>): CalendarEvent => ({
    id: over.title ?? "x",
    uid: over.title ?? "x",
    source: "t",
    title: "Meeting",
    start: 0,
    end: 3_600_000,
    allDay: false,
    attendees: [{ email: "a@client.example" }],
    cancelled: false,
    ...over,
  });
  const T = Date.UTC(2026, 11, 8, 0, 0);
  const min = 60_000;

  it("lists upcoming meetings, skipping ones that have finished", () => {
    const events = [ev({ title: "Done", start: T - 90 * min, end: T - 30 * min }), ev({ title: "Now", start: T - 10 * min, end: T + 20 * min }), ev({ title: "Later", start: T + 60 * min, end: T + 90 * min })];
    expect(upcoming(events, T, me).map((e) => e.title)).toEqual(["Now", "Later"]);
  });

  it("matches a call to the meeting about to start, preferring one with a call link", () => {
    const events = [
      ev({ title: "Lunch with Jo", start: T + 5 * min, end: T + 60 * min }),
      ev({ title: "Acme call", start: T + 10 * min, end: T + 40 * min, joinUrl: "https://meet.google.com/aaa-bbbb-ccc", app: "meet" }),
      ev({ title: "Tomorrow", start: T + 24 * 60 * min, end: T + 25 * 60 * min }),
    ];
    expect(meetingForCall(events, T, me)?.title).toBe("Acme call");
    expect(meetingForCall(events, T - 60 * min, me)).toBeUndefined();
  });

  it("reminds once, from the set number of minutes before", () => {
    const events = [ev({ title: "Soon", start: T + 2 * min, end: T + 30 * min })];
    expect(dueReminders(events, T, me, 1, new Set())).toEqual([]);
    expect(dueReminders(events, T + 61_000, me, 1, new Set()).map((e) => e.title)).toEqual(["Soon"]);
    expect(dueReminders(events, T + 61_000, me, 1, new Set(["Soon"]))).toEqual([]);
    expect(dueReminders(events, T + 61_000, me, 0, new Set())).toEqual([]);
  });

  it("keeps one copy of a meeting that's in two calendars", () => {
    const a = ev({ title: "Acme call", id: "g1", start: T });
    const b = ev({ title: "Acme call", id: "mac1", start: T, joinUrl: "https://meet.google.com/aaa-bbbb-ccc" });
    expect(dedupe([a, b]).map((e) => e.id)).toEqual(["mac1"]);
  });

  it("keeps two different meetings with the same title and time", () => {
    const a = ev({ title: "Daily stand-up", id: "a", uid: "a", start: T, joinUrl: "https://meet.google.com/aaa-bbbb-ccc" });
    const b = ev({ title: "Daily stand-up", id: "b", uid: "b", start: T, joinUrl: "https://acme.zoom.us/j/1" });
    expect(dedupe([a, b]).map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("treats the same calendar id from two calendars as one meeting, even with different link forms", () => {
    const a = ev({ title: "Acme call", id: "g", uid: "u1", source: "g", start: T, joinUrl: "https://acme.zoom.us/j/1?pwd=a" });
    const b = ev({ title: "Acme call", id: "m", uid: "u1", source: "mac", start: T, joinUrl: "https://acme.zoom.us/j/1?pwd=a&omn=2" });
    expect(dedupe([a, b]).length).toBe(1);
  });

  it("prefers an exact client name over a shorter one", () => {
    const e = ev({ attendees: [{ email: "x@accenture.com" }] });
    expect(guessClient(e, me, { domains: {}, clients: ["Accent", "Accenture"] })).toBe("Accenture");
  });

  it("uses a client name you already have when it's a shorter form of the domain", () => {
    const e = ev({ attendees: [{ email: "x@acme-corp.com.au" }] });
    expect(guessClient(e, me, { domains: {}, clients: ["Acme"] })).toBe("Acme");
  });

  it("guesses the client from domains, and matches clients met before", () => {
    const people = (...emails: string[]) => ev({ attendees: emails.map((email) => ({ email })) });
    expect(guessClient(people("x@acme-corp.com.au"), me, known)).toBe("Acme Corp");
    expect(guessClient(people("x@acme-corp.com.au"), me, { domains: {}, clients: ["ACME Corp"] })).toBe("ACME Corp");
    expect(guessClient(people("x@gmail.com", "priya@example-consulting.com"), me, known)).toBeUndefined();
    expect(orgLabel("mail.globex.co.uk")).toBe("globex");
  });

  it("guesses your address when the calendar name doesn't say", () => {
    const events = [1, 2, 3, 4].map((i) => ev({ title: `m${i}`, attendees: [{ email: "me@mine.example" }, { email: `p${i}@other.example` }] }));
    expect(guessMyEmails(["Calendar"], events)).toEqual(["me@mine.example"]);
  });
});
