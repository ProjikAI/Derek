import { ManualClock } from "../src/clock.js";
import { QuestionEngine, newSession, type EngineOptions } from "../src/engine.js";
import type { ExtractionModel, ExtractionResult, QuestionCandidate, QuestionModel } from "../src/models.js";
import { getTemplate } from "../src/templates.js";
import type { Channel } from "../src/types.js";

export const T0 = 1_700_000_000_000;

/** An extractor that returns whatever the test queues, then nothing. */
export class ScriptedExtractor implements ExtractionModel {
  readonly name = "scripted-extractor";
  queue: ExtractionResult[] = [];
  calls = 0;
  fail = false;
  async extract(): Promise<ExtractionResult> {
    this.calls++;
    if (this.fail) throw new Error("extractor down");
    return this.queue.shift() ?? { slotUpdates: [], gapSignals: [] };
  }
}

export class ScriptedQuestioner implements QuestionModel {
  readonly name = "scripted-questioner";
  queue: QuestionCandidate[][] = [];
  calls = 0;
  lastFocus: unknown;
  lastHistory: unknown;
  async propose(input: Parameters<QuestionModel["propose"]>[0]): Promise<QuestionCandidate[]> {
    this.calls++;
    this.lastFocus = input.focus;
    this.lastHistory = input.history;
    return this.queue.shift() ?? [];
  }
}

export function q(text: string, slot = "problem/trigger", extra: Partial<QuestionCandidate> = {}): QuestionCandidate {
  const [dimensionId, slotKey] = slot.split("/") as [string, string];
  return { text, type: "clarify", dimensionId, slotKey, quote: "quote", scores: { value: 5, timeliness: 5, askability: 5 }, ...extra };
}

export function setup(opts: Partial<EngineOptions> = {}) {
  const clock = new ManualClock(T0);
  const extractor = new ScriptedExtractor();
  const questioner = new ScriptedQuestioner();
  const engine = new QuestionEngine({
    session: newSession({ title: "Test call", startedAt: T0, scheduledEnd: T0 + 60 * 60_000 }, T0),
    template: getTemplate("technical"),
    clock,
    models: { extractor, questioner },
    ...opts,
  });
  /** Someone says a line: partial at start, final after `ms`, then silence ends the turn. */
  const say = async (channel: Channel, text: string, ms = 2000) => {
    engine.ingest({ kind: "partial", channel, text: text.split(" ").slice(0, 2).join(" ") });
    clock.advance(ms);
    engine.ingest({ kind: "final", channel, text });
    clock.advance(1000);
    await engine.idle();
  };
  const them = (text: string, ms?: number) => say("system", text, ms);
  const me = (text: string, ms?: number) => say("mic", text, ms);
  const wait = async (ms: number) => {
    clock.advance(ms);
    await engine.idle();
  };
  return { clock, engine, extractor, questioner, them, me, wait };
}
