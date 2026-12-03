import type { TranscriptEvent } from "../turns.js";
import type { OpenWhisprSegmentPayload } from "../adapter/openwhispr.js";
import { OpenWhisprAdapter } from "../adapter/openwhispr.js";

/** One spoken line of a past meeting. Times are ms from the start of the meeting. */
export interface TranscriptLineIn {
  speaker: string;
  text: string;
  start: number;
  end: number;
}

/** A transcript event at a point in session time, ready to feed the engine. */
export interface TimedEvent {
  at: number;
  event: TranscriptEvent;
}

export interface ParsedTranscript {
  lines: TranscriptLineIn[];
  speakers: string[];
  /** Raw events, when the source was a recording of OpenWhispr payloads. */
  events?: TimedEvent[];
}

const WPM = 160;

function parseClock(s: string): number {
  const parts = s.trim().replace(",", ".").split(":").map(Number);
  let sec = 0;
  for (const p of parts) sec = sec * 60 + p;
  return Math.round(sec * 1000);
}

function speakingMs(text: string): number {
  const w = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(800, Math.round((w / WPM) * 60_000));
}

/** Fill in missing or overlapping times so lines play back in order at a natural pace. */
function normaliseTimes(lines: { speaker: string; text: string; start?: number; end?: number }[]): TranscriptLineIn[] {
  const out: TranscriptLineIn[] = [];
  let t = 0;
  for (const l of lines) {
    const start = l.start !== undefined && l.start >= t - 1000 ? Math.max(l.start, out.length ? out[out.length - 1]!.start + 1 : 0) : t;
    const end = l.end !== undefined && l.end > start ? l.end : start + speakingMs(l.text);
    out.push({ speaker: l.speaker, text: l.text, start, end });
    t = end + 400;
  }
  return out;
}

/**
 * Plain text: one line per utterance.
 *   [00:01:23] Dana: We need an AI agent for onboarding.
 *   00:01:23 Dana: ...
 *   Dana: ...                           (no times: paced at 160 words a minute)
 * Lines without a "Name:" prefix continue the previous speaker.
 */
export function parseText(src: string): ParsedTranscript {
  const rows: { speaker: string; text: string; start?: number }[] = [];
  for (const raw of src.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^\[?((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\]?\s+([^:]{1,40}):\s*(.+)$/) ?? undefined;
    if (m) {
      rows.push({ start: parseClock(m[1]!), speaker: m[2]!.trim(), text: m[3]!.trim() });
      continue;
    }
    const n = line.match(/^([^:]{1,40}):\s*(.+)$/);
    if (n && !/^https?$/i.test(n[1]!)) {
      rows.push({ speaker: n[1]!.trim(), text: n[2]!.trim() });
      continue;
    }
    const prev = rows[rows.length - 1];
    if (prev) prev.text = `${prev.text} ${line}`;
  }
  const lines = normaliseTimes(rows);
  return { lines, speakers: [...new Set(lines.map((l) => l.speaker))] };
}

/**
 * WebVTT as exported by Zoom ("Name: text") and Teams ("<v Name>text</v>").
 */
export function parseVtt(src: string): ParsedTranscript {
  const rows: { speaker: string; text: string; start?: number; end?: number }[] = [];
  const blocks = src.replace(/\r/g, "").split(/\n\n+/);
  for (const b of blocks) {
    const ls = b.split("\n").filter(Boolean);
    const ti = ls.findIndex((l) => l.includes("-->"));
    if (ti < 0) continue;
    const [a, z] = ls[ti]!.split("-->").map((x) => x.trim().split(/\s+/)[0]!);
    const body = ls.slice(ti + 1).join(" ");
    let speaker = "Unknown";
    let text = body;
    const v = body.match(/<v\s+([^>]+)>(.*?)(?:<\/v>|$)/);
    if (v) {
      speaker = v[1]!.trim();
      text = v[2]!.trim();
    } else {
      const n = body.match(/^([^:]{1,40}):\s*(.+)$/);
      if (n) {
        speaker = n[1]!.trim();
        text = n[2]!.trim();
      }
    }
    text = text.replace(/<[^>]+>/g, "").trim();
    if (!text) continue;
    const prev = rows[rows.length - 1];
    const start = parseClock(a!);
    // Merge consecutive cues from the same speaker into one line.
    if (prev && prev.speaker === speaker && prev.end !== undefined && start - prev.end < 1500) {
      prev.text = `${prev.text} ${text}`;
      prev.end = parseClock(z!);
    } else {
      rows.push({ speaker, text, start, end: parseClock(z!) });
    }
  }
  const lines = normaliseTimes(rows);
  return { lines, speakers: [...new Set(lines.map((l) => l.speaker))] };
}

/**
 * JSON: either an array of lines `{ speaker, text, start?, end? }` (seconds or ms), or a recording
 * of OpenWhispr payloads as JSON lines `{ "at": epochMs, "payload": {...} }` captured by the fork.
 */
export function parseJson(src: string): ParsedTranscript {
  const trimmed = src.trim();
  if (trimmed.startsWith("[")) {
    const arr = JSON.parse(trimmed) as { speaker: string; text: string; start?: number; end?: number }[];
    const looksSeconds = arr.every((l) => l.start === undefined || l.start < 36_000);
    const k = looksSeconds ? 1000 : 1;
    const lines = normaliseTimes(
      arr.map((l) => ({ speaker: l.speaker, text: l.text, start: l.start !== undefined ? l.start * k : undefined, end: l.end !== undefined ? l.end * k : undefined })),
    );
    return { lines, speakers: [...new Set(lines.map((l) => l.speaker))] };
  }
  // JSON lines of recorded OpenWhispr payloads.
  const recs = trimmed
    .split(/\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { at: number; payload: OpenWhisprSegmentPayload });
  const t0 = recs[0]?.at ?? 0;
  const adapter = new OpenWhisprAdapter({ sessionStart: t0 });
  const events: TimedEvent[] = [];
  const lines: TranscriptLineIn[] = [];
  for (const r of recs) {
    const e = adapter.toEvent(r.payload);
    if (!e) continue;
    events.push({ at: r.at - t0, event: e });
    if (e.kind === "final" && e.text.trim()) {
      lines.push({ speaker: e.channel === "mic" ? "Me" : e.speakerTag ?? "Them", text: e.text, start: e.start ?? r.at - t0, end: e.end ?? r.at - t0 });
    }
  }
  return { lines, speakers: [...new Set(lines.map((l) => l.speaker))], events };
}

export function parseTranscript(src: string, filename = ""): ParsedTranscript {
  const f = filename.toLowerCase();
  if (f.endsWith(".vtt") || src.startsWith("WEBVTT")) return parseVtt(src);
  if (f.endsWith(".json") || f.endsWith(".jsonl") || /^\s*[[{]/.test(src)) return parseJson(src);
  return parseText(src);
}

/**
 * Turn transcript lines into the events a live call would produce: a partial when a speaker
 * starts, the final when they stop. `me` names your speaker; everyone else is "them".
 * In-person mode puts every speaker on the mic channel with a numbered speaker tag.
 */
export function linesToEvents(
  lines: TranscriptLineIn[],
  me: string,
  meetingMode: "call" | "in_person" = "call",
): TimedEvent[] {
  const tags = new Map<string, string>();
  const out: TimedEvent[] = [];
  for (const l of lines) {
    const isMe = l.speaker.toLowerCase() === me.toLowerCase();
    let channel: "mic" | "system";
    let speakerTag: string | undefined;
    if (meetingMode === "call") {
      channel = isMe ? "mic" : "system";
      speakerTag = isMe ? undefined : l.speaker;
    } else {
      channel = "mic";
      if (!tags.has(l.speaker)) tags.set(l.speaker, `speaker_${tags.size}`);
      speakerTag = tags.get(l.speaker);
    }
    out.push({ at: l.start, event: { kind: "partial", channel, text: l.text.split(/\s+/).slice(0, 3).join(" "), start: l.start, speakerTag } });
    out.push({ at: l.end, event: { kind: "final", channel, text: l.text, start: l.start, end: l.end, speakerTag } });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Guess which speaker is you: a speaker called "Me", or else the first speaker. */
export function guessMe(speakers: string[]): string {
  return speakers.find((s) => /^(me|i|myself|consultant)$/i.test(s)) ?? speakers[0] ?? "Me";
}
