import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OpenWhisprAdapter } from "../src/adapter/openwhispr.js";
import { AnthropicExtractor, AnthropicQuestioner } from "../src/anthropic.js";
import { ManualClock } from "../src/clock.js";
import { HeuristicExtractor, HeuristicQuestioner } from "../src/heuristic.js";
import { DiscoveryMap } from "../src/map.js";
import { AesGcmCipher } from "../src/node/cipher.js";
import { FileStore } from "../src/node/fileStore.js";
import { SqliteStore, type SqliteDatabase } from "../src/node/sqliteStore.js";
import { guessMe, linesToEvents, parseText, parseTranscript, parseVtt } from "../src/replay/parse.js";
import { runReplay, summarise } from "../src/replay/runner.js";
import { MemoryStore, carriedOverQuestions } from "../src/store.js";
import { checkStyle } from "../src/style.js";
import { getTemplate } from "../src/templates.js";
import { TurnAssembler } from "../src/turns.js";
import type { Turn } from "../src/types.js";

const fixtures = join(__dirname, "../../../fixtures/transcripts");

describe("question style", () => {
  it("accepts a short open question and normalises punctuation", () => {
    expect(checkStyle("who signs this off besides you").text).toBe("Who signs this off besides you?");
    expect(checkStyle("Is the migration in scope, or only the new build?").ok).toBe(true);
  });
  it("rejects long, joined, leading and double questions", () => {
    expect(checkStyle("What is the budget and who approves it?").problems).toContain("two questions joined by 'and'");
    expect(checkStyle("Isn't the deadline too tight?").problems).toContain("leading");
    expect(checkStyle("The deadline is fixed, right?").problems).toContain("leading");
    expect(checkStyle("What? Why?").ok).toBe(false);
    expect(checkStyle(Array(16).fill("word").join(" ")).problems[0]).toMatch(/too long/);
  });
});

describe("discovery map", () => {
  const t = getTemplate("technical");
  it("never downgrades answered to mentioned, and contradictions surface", () => {
    const m = new DiscoveryMap(t, "s", "o");
    m.apply({ dimensionId: "commercials", slotKey: "budget", status: "answered", summary: "$400k", confidence: 0.9, evidence: [3] }, 1);
    m.apply({ dimensionId: "commercials", slotKey: "budget", status: "mentioned", summary: "budget again", confidence: 0.3, evidence: [7] }, 2);
    expect(m.get("commercials", "budget")).toMatchObject({ status: "answered", summary: "$400k", evidence: [3, 7] });
    m.apply({ dimensionId: "commercials", slotKey: "budget", status: "contradicted", summary: "$250k", confidence: 0.6, evidence: [9] }, 3);
    expect(m.coverage().find((c) => c.dimensionId === "commercials")).toMatchObject({ status: "partial", contradicted: true });
  });
  it("ignores unknown slots and ranks the biggest gaps by weight", () => {
    const m = new DiscoveryMap(t, "s", "o");
    expect(m.apply({ dimensionId: "nope", slotKey: "x", status: "answered", summary: "", confidence: 1, evidence: [] }, 1)).toBeUndefined();
    const gaps = m.biggestGaps(3);
    expect(gaps.every((g) => g.dimension.weight === 5)).toBe(true);
  });
  it("seeds known facts from prep so they are never asked", () => {
    const m = new DiscoveryMap(t, "s", "o");
    m.seedFromPrep("people", "decision_maker", "Marcus");
    expect(m.isAnswered("people", "decision_maker")).toBe(true);
    expect(m.get("people", "decision_maker")?.fromPrep).toBe(true);
  });
});

describe("turn assembler", () => {
  it("ends a turn on speaker change or after silence", () => {
    const clock = new ManualClock(0);
    const turns: Turn[] = [];
    const a = new TurnAssembler(
      { sessionId: "s", owner: "o", meetingMode: "call", clock, sessionStart: 0, turnGapMs: 900 },
      { onSegment: () => {}, onRetract: () => {}, onTurnEnd: (t) => turns.push(t), onSpeaking: () => {}, onParticipant: () => {} },
    );
    a.ingest({ kind: "final", channel: "system", text: "One." });
    clock.advance(500);
    a.ingest({ kind: "final", channel: "system", text: "Two." });
    expect(turns).toHaveLength(0);
    a.ingest({ kind: "final", channel: "mic", text: "Mine." });
    expect(turns).toHaveLength(1);
    expect(turns[0]!.text).toBe("One. Two.");
    clock.advance(1000);
    expect(turns).toHaveLength(2);
    expect(turns[1]!.isMe).toBe(true);
  });
  it("waits while a partial is still in flight", () => {
    const clock = new ManualClock(0);
    const turns: Turn[] = [];
    const a = new TurnAssembler(
      { sessionId: "s", owner: "o", meetingMode: "call", clock, sessionStart: 0 },
      { onSegment: () => {}, onRetract: () => {}, onTurnEnd: (t) => turns.push(t), onSpeaking: () => {}, onParticipant: () => {} },
    );
    a.ingest({ kind: "final", channel: "system", text: "First part." });
    a.ingest({ kind: "partial", channel: "system", text: "and then" });
    clock.advance(5000);
    expect(turns).toHaveLength(0);
    a.ingest({ kind: "partial", channel: "system", text: "" });
    clock.advance(1000);
    expect(turns).toHaveLength(1);
  });
});

describe("OpenWhispr adapter", () => {
  it("maps payloads to engine events and converts epoch timestamps", () => {
    const a = new OpenWhisprAdapter({ sessionStart: 1_700_000_000_000 });
    expect(a.toEvent({ text: "hi", source: "system", type: "final", timestamp: 1_700_000_005_000, endTimestamp: 1_700_000_006_000 })).toEqual({
      kind: "final",
      channel: "system",
      text: "hi",
      start: 5000,
      end: 6000,
      speakerTag: undefined,
    });
    expect(a.toEvent({ text: "", source: "mic", type: "partial" })).toMatchObject({ kind: "partial", channel: "mic", text: "" });
    expect(a.toEvent({ text: "x", source: "keyboard", type: "final" })).toBeUndefined();
    a.onSpeakerIdentified({ speakerId: "speaker_2", displayName: "Priya" });
    expect(a.toEvent({ text: "x", source: "system", type: "final", speaker: "speaker_2" })?.speakerTag).toBe("Priya");
  });
});

describe("heuristic models", () => {
  const t = getTemplate("technical");
  const turn = (text: string, isMe = false): Turn => ({ speaker: isMe ? "me" : "them", channel: isMe ? "mic" : "system", isMe, text, segments: [1], start: 0, end: 1, endedAt: 1 });
  it("finds the six gap signal types", async () => {
    const x = new HeuristicExtractor();
    const map = new DiscoveryMap(t, "s", "o");
    const r = await x.extract({ template: t, map, turn: turn("We need an AI agent to integrate with the platform. We have lots of users and need it soon. Someone has to own it. It must be on Azure."), context: [], participants: [] });
    const types = new Set(r.gapSignals.map((g) => g.type));
    for (const k of ["undefined_term", "unquantified_claim", "solution_before_problem", "no_owner", "unsourced_constraint"]) expect(types).toContain(k);
    map.apply({ dimensionId: "commercials", slotKey: "budget", status: "answered", summary: "budget is 400 thousand", confidence: 1, evidence: [1] }, 1);
    const r2 = await x.extract({ template: t, map, turn: turn("Actually the budget is closer to 250 thousand."), context: [], participants: [] });
    expect(r2.gapSignals.map((g) => g.type)).toContain("contradiction");
  });
  it("proposes styled questions and skips ones already asked", async () => {
    const m = new HeuristicQuestioner();
    const map = new DiscoveryMap(t, "s", "o");
    const out = await m.propose({
      template: t,
      map,
      transcript: [],
      participants: [],
      history: [{ text: "What happened that made this urgent now?", state: "asked", dimensionId: "problem", slotKey: "trigger" }],
      signals: [{ id: "g", sessionId: "s", owner: "o", type: "undefined_term", segment: 1, quote: "the platform", detectedAt: 0 }],
      prep: [],
      maxCandidates: 3,
    });
    expect(out[0]!.text).toBe('What exactly do you mean by "the platform"?');
    expect(out.map((c) => c.text)).not.toContain("What happened that made this urgent now?");
    for (const c of out) expect(checkStyle(c.text).ok).toBe(true);
  });
});

describe("transcript parsing", () => {
  it("parses timed and untimed text", () => {
    const p = parseText("[00:05] Me: Hi.\n[00:07] Dana: We need help.\ncontinued line");
    expect(p.speakers).toEqual(["Me", "Dana"]);
    expect(p.lines[1]).toMatchObject({ speaker: "Dana", text: "We need help. continued line", start: 7000 });
    const u = parseText("Me: one two three\nDana: four");
    expect(u.lines[1]!.start).toBeGreaterThan(u.lines[0]!.end);
  });
  it("parses Zoom and Teams VTT, merging consecutive cues", () => {
    const z = parseVtt("WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nAna: Hello\n\n2\n00:00:02.500 --> 00:00:04.000\nAna: again\n");
    expect(z.lines).toHaveLength(1);
    expect(z.lines[0]!.text).toBe("Hello again");
    const tm = parseVtt("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v Bo Li>Morning</v>\n");
    expect(tm.lines[0]).toMatchObject({ speaker: "Bo Li", text: "Morning" });
  });
  it("turns lines into partial and final events", () => {
    const ev = linesToEvents(parseText("Me: Hi there\nDana: Hello").lines, "Me");
    expect(ev.map((e) => `${e.event.kind}:${e.event.channel}`)).toEqual(["partial:mic", "final:mic", "partial:system", "final:system"]);
    expect(guessMe(["Dana", "Me"])).toBe("Me");
  });
});

describe("replay harness", () => {
  it("replays a fixture meeting end to end with the offline models", async () => {
    const file = join(fixtures, "ai-onboarding.txt");
    const transcript = parseTranscript(readFileSync(file, "utf8"), file);
    const r = await runReplay({ name: "ai-onboarding", transcript, me: "Me", template: getTemplate("ai-delivery"), brief: true });
    expect(r.shown.length).toBeGreaterThanOrEqual(3);
    // Rate limit: shown questions are at least 45 s apart unless asked for.
    const times = r.shown.filter((s) => s.origin === "auto").map((s) => s.shownAtMs);
    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(45_000);
    for (const s of r.shown) {
      expect(checkStyle(s.text).ok).toBe(true);
      if (s.latencyMs !== undefined) expect(s.latencyMs).toBeLessThan(5000);
    }
    expect(r.brief?.markdown).toContain("# Discovery brief");
    r.ratings[r.shown[0]!.id] = { verdict: "useful" };
    r.ratings[r.shown[1]!.id] = { verdict: "useful" };
    r.ratings[r.shown[2]!.id] = { verdict: "obvious" };
    const s = summarise([r]);
    expect(s.usefulPct).toBeCloseTo(66.7, 0);
    expect(s.passesBar).toBe(true);
  });
  it("replays VTT in in-person mode", async () => {
    const file = join(fixtures, "fund-admin.vtt");
    const transcript = parseTranscript(readFileSync(file, "utf8"), file);
    const r = await runReplay({ name: "fund", transcript, me: "Me", template: getTemplate("fund-admin"), meetingMode: "in_person" });
    expect(r.turns).toBeGreaterThan(5);
    expect(r.shown.length).toBeGreaterThan(0);
  });
});

describe("stores", () => {
  it("round-trips through an encrypted file store, with delete and retention", async () => {
    const dir = mkdtempSync(join(tmpdir(), "qp-"));
    try {
      const cipher = new AesGcmCipher(AesGcmCipher.generateKey());
      let now = 1000;
      const s = new FileStore(dir, cipher, () => now);
      s.put("session", "a", "a", "me", { id: "a", client: "Acme" });
      s.put("segment", "a:1", "a", "me", { text: "secret words" });
      now = 5000;
      s.put("session", "b", "b", "me", { id: "b" });
      s.flush();
      const raw = readFileSync(join(dir, "a.qp"), "utf8");
      expect(raw).not.toContain("secret");
      const s2 = new FileStore(dir, cipher);
      expect(await s2.list("segment", "a")).toEqual([{ text: "secret words" }]);
      expect(await s2.purgeBefore(2000)).toBe(1);
      expect(await s2.sessions()).toEqual([{ id: "b" }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("skips a meeting file sealed with another key instead of failing every listing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "qp-"));
    try {
      const old = new FileStore(dir, new AesGcmCipher(AesGcmCipher.generateKey()));
      old.put("session", "old", "old", "me", { id: "old", client: "Acme" });
      old.flush();
      const s = new FileStore(dir, new AesGcmCipher(AesGcmCipher.generateKey()));
      s.put("session", "new", "new", "me", { id: "new", client: "Acme" });
      expect(await s.sessions()).toEqual([{ id: "new", client: "Acme" }]);
      expect(await s.get("brief", "old")).toBeUndefined();
      expect((await carriedOverQuestions(s, "acme")).open).toEqual([]);
      expect(() => s.put("segment", "old:1", "old", "me", {})).toThrow(/another key/);
      expect(readFileSync(join(dir, "old.qp"), "utf8").length).toBeGreaterThan(0);
      expect(await s.purgeBefore(Date.now() + 60_000)).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("works over a SQLite-like database", async () => {
    // A tiny in-memory stand-in implementing just the statements SqliteStore issues.
    const rows: Record<string, { kind: string; id: string; session_id: string; updated_at: number; data: string }> = {};
    const db: SqliteDatabase = {
      exec: () => undefined,
      prepare: (sql: string) => ({
        run: (...p: unknown[]) => {
          if (sql.startsWith("INSERT")) rows[`${p[0]}:${p[1]}`] = { kind: p[0] as string, id: p[1] as string, session_id: p[2] as string, updated_at: p[4] as number, data: p[5] as string };
          if (sql.startsWith("DELETE")) for (const k of Object.keys(rows)) if (rows[k]!.session_id === p[0]) delete rows[k];
        },
        all: (...p: unknown[]) => {
          if (sql.includes("kind = ? AND session_id = ?")) return Object.values(rows).filter((r) => r.kind === p[0] && r.session_id === p[1]);
          if (sql.includes("kind = 'session'")) return Object.values(rows).filter((r) => r.kind === "session");
          return [];
        },
        get: (...p: unknown[]) => rows[`${p[0]}:${p[1]}`],
      }),
    };
    const s = new SqliteStore(db, new AesGcmCipher(AesGcmCipher.generateKey()));
    s.put("suggestion", "x", "sess", "me", { text: "Who decides?" });
    expect(await s.get("suggestion", "x")).toEqual({ text: "Who decides?" });
    expect(Object.values(rows)[0]!.data.startsWith("v1:")).toBe(true);
  });
  it("carries open questions over to the next meeting with the same client", async () => {
    const s = new MemoryStore();
    s.put("session", "a", "a", "me", { id: "a", client: "Acme" });
    s.put("suggestion", "1", "a", "me", { text: "Who signs this off?", state: "pinned" });
    s.put("suggestion", "2", "a", "me", { text: "What is the budget?", state: "asked", answered: true });
    s.put("suggestion", "3", "a", "me", { text: "Who uses it?", state: "expired", shownAt: 5 });
    s.put("suggestion", "4", "a", "me", { text: "Never shown?", state: "expired" });
    const c = await carriedOverQuestions(s, "acme", "b");
    expect(c.open).toEqual(["Who signs this off?"]);
    expect(c.asked).toEqual(["What is the budget?", "Who uses it?"]);
  });
});

describe("Claude models", () => {
  /** A fake client capturing the request, so the request shape is checked without network. */
  function fakeClient(parsed: unknown) {
    const calls: { params: Record<string, unknown>; opts: Record<string, unknown> }[] = [];
    const client = {
      beta: {
        messages: {
          parse: async (params: Record<string, unknown>, opts: Record<string, unknown>) => {
            calls.push({ params, opts });
            return { stop_reason: "end_turn", parsed_output: parsed };
          },
        },
      },
    };
    return { client: client as never, calls };
  }
  const t = getTemplate("technical");
  const turn: Turn = { speaker: "them", channel: "system", isMe: false, text: "We need the platform live soon.", segments: [4], start: 0, end: 1, endedAt: 1 };

  it("extractor uses the fast model at low effort with structured output and a cached template", async () => {
    const { client, calls } = fakeClient({
      slot_updates: [{ slot: "constraints/deadline", status: "mentioned", summary: "soon", confidence: 0.4 }],
      gap_signals: [{ type: "unquantified_claim", quote: "soon", slot: "constraints/deadline" }],
    });
    const x = new AnthropicExtractor({ client });
    const r = await x.extract({ template: t, map: new DiscoveryMap(t, "s", "o"), turn, context: [], participants: [] });
    expect(r.slotUpdates[0]).toMatchObject({ dimensionId: "constraints", slotKey: "deadline", status: "mentioned" });
    expect(r.gapSignals[0]).toMatchObject({ type: "unquantified_claim", quote: "soon" });
    const p = calls[0]!.params as { model: string; output_config: { effort: string; format: unknown }; system: { cache_control?: unknown }[]; fallbacks?: unknown };
    expect(p.model).toBe("claude-haiku-5-5");
    expect(p.output_config.effort).toBe("low");
    expect(p.output_config.format).toBeDefined();
    expect(p.system[1]!.cache_control).toEqual({ type: "ephemeral" });
    expect(p.fallbacks).toBeUndefined();
    expect(calls[0]!.opts).toMatchObject({ maxRetries: 0 });
  });

  it("questioner uses the slow model with refusal fallback and clamps scores", async () => {
    const { client, calls } = fakeClient({
      candidates: [{ question: "When exactly is soon?", type: "quantify", slot: "constraints/deadline", trigger_line: 4, trigger_quote: "soon", value: 9, timeliness: 0, askability: 4 }],
    });
    const m = new AnthropicQuestioner({ client });
    const out = await m.propose({ template: t, map: new DiscoveryMap(t, "s", "o"), transcript: [], participants: [], history: [], signals: [], prep: [], maxCandidates: 3 });
    expect(out[0]).toMatchObject({ text: "When exactly is soon?", dimensionId: "constraints", triggerSegment: 4, scores: { value: 5, timeliness: 1, askability: 4 } });
    const p = calls[0]!.params as { model: string; fallbacks: unknown; betas: string[] };
    expect(p.model).toBe("claude-sonnet-5-5");
    expect(p.fallbacks).toBe("default");
    expect(p.betas).toContain("server-side-fallback-2026-07-01");
  });
});
