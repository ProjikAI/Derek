import { ManualClock, ScaledClock, type Clock } from "../clock.js";
import { QuestionEngine, newSession, type EngineEvent, type EngineModels, type PanelState } from "../engine.js";
import type { GateConfig } from "../gate.js";
import type { DimensionCoverage } from "../map.js";
import type { BriefModel, ExtractionModel, QuestionModel } from "../models.js";
import { median } from "../text.js";
import type { Brief, PrepItem, Suggestion, Template, Verdict } from "../types.js";
import { linesToEvents, type ParsedTranscript, type TimedEvent } from "./parse.js";

export interface ReplayOptions {
  name: string;
  transcript: ParsedTranscript;
  /** Speaker name that is you. */
  me: string;
  template: Template;
  models?: Partial<EngineModels>;
  /** "instant": virtual time, models awaited between events. "realtime": wall clock scaled by `speed`. */
  mode?: "instant" | "realtime";
  speed?: number;
  meetingMode?: "call" | "in_person";
  /** Scheduled length of the meeting, to exercise "before you leave". Defaults to the transcript length + 2 min. */
  scheduledMs?: number;
  gate?: Partial<GateConfig>;
  prep?: PrepItem[];
  brief?: boolean;
  onState?: (s: PanelState) => void;
  onEvent?: (e: EngineEvent) => void;
  log?: (msg: string, extra?: unknown) => void;
}

export interface ReplaySuggestion {
  id: string;
  text: string;
  quote: string;
  type: string;
  dimensionId: string;
  slotKey: string;
  state: Suggestion["state"];
  origin: Suggestion["origin"];
  triggerSegment: number;
  /** Session ms when it appeared. */
  shownAtMs: number;
  /** End of the triggering turn to on screen. */
  latencyMs?: number;
  context: { seq: number; speaker: string; text: string }[];
}

export interface LoopTiming {
  n: number;
  medianMs?: number;
  p90Ms?: number;
}

export interface ReplayResult {
  name: string;
  createdAt: string;
  template: string;
  models: { extractor: string; questioner: string; brief?: string };
  mode: "instant" | "realtime";
  speed: number;
  durationMs: number;
  turns: number;
  shown: ReplaySuggestion[];
  states: Record<string, number>;
  rejected: Record<string, number>;
  loops: { fast: LoopTiming; slow: LoopTiming };
  coverage: DimensionCoverage[];
  brief?: Brief;
  ratings: Record<string, { verdict: Verdict; note?: string }>;
}

function timing(values: number[]): LoopTiming {
  const s = [...values].sort((a, b) => a - b);
  return { n: s.length, medianMs: median(s), p90Ms: s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.9))] : undefined };
}

/** Wrap a model so each call's real duration is recorded, whatever clock the engine runs on. */
function timed<T extends ExtractionModel | QuestionModel>(m: T, sink: number[]): T {
  const method = "extract" in m ? "extract" : "propose";
  return new Proxy(m, {
    get(target, prop, recv) {
      const v = Reflect.get(target, prop, recv);
      if (prop !== method || typeof v !== "function") return v;
      return async (...args: unknown[]) => {
        const t = performance.now();
        try {
          return await v.apply(target, args);
        } finally {
          sink.push(performance.now() - t);
        }
      };
    },
  });
}

/**
 * Feed a past meeting through the engine at real-time pace (or faster) and collect every
 * question it would have shown. The same engine code runs live in the app.
 */
export async function runReplay(opts: ReplayOptions): Promise<ReplayResult> {
  const mode = opts.mode ?? "instant";
  const speed = opts.speed ?? 1;
  const meetingMode = opts.meetingMode ?? "call";
  const events: TimedEvent[] = opts.transcript.events ?? linesToEvents(opts.transcript.lines, opts.me, meetingMode);
  const lastAt = events.length ? events[events.length - 1]!.at : 0;
  const origin = 1_700_000_000_000;
  const clock: Clock = mode === "instant" ? new ManualClock(origin) : new ScaledClock(speed, origin);
  const session = newSession(
    {
      title: opts.name,
      templateId: opts.template.id,
      startedAt: origin,
      scheduledEnd: origin + (opts.scheduledMs ?? lastAt + 2 * 60_000),
      meetingMode,
      owner: "replay",
    },
    origin,
  );
  const fastMs: number[] = [];
  const slowMs: number[] = [];
  const base = opts.models ?? {};
  const engine = new QuestionEngine({
    session,
    template: opts.template,
    clock,
    gate: opts.gate,
    prep: opts.prep,
    log: opts.log,
    models: {
      extractor: base.extractor ? timed(base.extractor, fastMs) : undefined,
      questioner: base.questioner ? timed(base.questioner, slowMs) : undefined,
      briefWriter: base.briefWriter,
    },
  });
  if (meetingMode === "in_person") {
    // linesToEvents numbers speakers in order of first appearance, as ParsedTranscript.speakers does.
    const idx = opts.transcript.speakers.findIndex((s) => s.toLowerCase() === opts.me.toLowerCase());
    if (idx >= 0) engine.action({ type: "set_my_tag", tag: `speaker_${idx}` });
  }
  const rejected: Record<string, number> = {};
  engine.onEvent((e) => {
    if (e.type === "candidate_rejected") {
      const r = (e.data as { reason: string }).reason;
      rejected[r] = (rejected[r] ?? 0) + 1;
    }
    opts.onEvent?.(e);
  });
  if (opts.onState) engine.subscribe(opts.onState);
  if (opts.prep?.length) await engine.prepare();

  if (mode === "instant") {
    const mc = clock as ManualClock;
    for (const te of events) {
      mc.advanceTo(origin + te.at);
      await engine.idle();
      engine.ingest(te.event);
      await engine.idle();
    }
    mc.advance(5_000);
    await engine.idle();
  } else {
    await new Promise<void>((resolve) => {
      let i = 0;
      const step = () => {
        while (i < events.length && origin + events[i]!.at <= clock.now()) engine.ingest(events[i++]!.event);
        if (i >= events.length) {
          clock.setTimeout(resolve, 3_000);
          return;
        }
        clock.setTimeout(step, Math.max(5, origin + events[i]!.at - clock.now()));
      };
      step();
    });
  }
  await engine.end();

  const segs = engine.getSegments();
  const names = new Map(engine.getParticipants().map((p) => [p.id, p.isMe ? "Me" : p.label]));
  const all = engine.getSuggestions();
  const shown = all
    .filter((s) => s.shownAt !== undefined)
    .map<ReplaySuggestion>((s) => {
      const idx = segs.findIndex((x) => x.seq === s.triggerSegment);
      const ctx = idx >= 0 ? segs.slice(Math.max(0, idx - 3), idx + 1) : segs.filter((x) => x.start <= s.shownAt! - origin).slice(-4);
      return {
        id: s.id,
        text: s.text,
        quote: s.quote,
        type: s.type,
        dimensionId: s.dimensionId,
        slotKey: s.slotKey,
        state: s.state,
        origin: s.origin,
        triggerSegment: s.triggerSegment,
        shownAtMs: s.shownAt! - origin,
        latencyMs: s.triggerTurnEndedAt !== undefined && s.origin === "auto" ? s.shownAt! - origin - s.triggerTurnEndedAt : undefined,
        context: ctx.map((x) => ({ seq: x.seq, speaker: names.get(x.speaker) ?? "?", text: x.text })),
      };
    });
  const states: Record<string, number> = {};
  for (const s of all) states[s.state] = (states[s.state] ?? 0) + 1;
  const brief = opts.brief ? await engine.generateBrief() : undefined;
  const m = opts.models ?? {};
  return {
    name: opts.name,
    createdAt: new Date().toISOString(),
    template: opts.template.id,
    models: {
      extractor: m.extractor?.name ?? "heuristic-extractor",
      questioner: m.questioner?.name ?? "heuristic-questioner",
      brief: opts.brief ? (m.briefWriter as BriefModel | undefined)?.name ?? "heuristic-brief" : undefined,
    },
    mode,
    speed,
    durationMs: lastAt,
    turns: engine.getTurns().length,
    shown,
    states,
    rejected,
    loops: { fast: timing(fastMs), slow: timing(slowMs) },
    coverage: engine.map.coverage(),
    brief,
    ratings: {},
  };
}

export interface RatingSummary {
  runs: number;
  shown: number;
  rated: number;
  useful: number;
  obvious: number;
  wrong: number;
  late: number;
  usefulPct?: number;
  wrongPct?: number;
  medianLatencyMs?: number;
  /** The phase 0 exit test: more than half useful, no more than 10% wrong. */
  passesBar: boolean;
}

export function summarise(results: ReplayResult[]): RatingSummary {
  let shown = 0;
  const counts = { useful: 0, obvious: 0, wrong: 0, late: 0 };
  const lat: number[] = [];
  for (const r of results) {
    shown += r.shown.length;
    for (const s of r.shown) if (s.latencyMs !== undefined) lat.push(s.latencyMs);
    for (const v of Object.values(r.ratings)) counts[v.verdict]++;
  }
  const rated = counts.useful + counts.obvious + counts.wrong + counts.late;
  const usefulPct = rated ? (counts.useful / rated) * 100 : undefined;
  const wrongPct = rated ? (counts.wrong / rated) * 100 : undefined;
  return {
    runs: results.length,
    shown,
    rated,
    ...counts,
    usefulPct,
    wrongPct,
    medianLatencyMs: median(lat),
    passesBar: rated > 0 && usefulPct! > 50 && wrongPct! <= 10,
  };
}
