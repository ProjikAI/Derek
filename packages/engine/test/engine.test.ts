import { describe, expect, it } from "vitest";
import { MemoryStore } from "../src/store.js";
import { newSession } from "../src/engine.js";
import { q, setup, T0 } from "./helpers.js";

describe("QuestionEngine gate rules", () => {
  it("shows a question only after their turn ends, with the triggering quote", async () => {
    const { engine, questioner, extractor, them } = setup();
    extractor.queue.push({ slotUpdates: [], gapSignals: [{ type: "undefined_term", quote: "the platform" }] });
    questioner.queue.push([q('What exactly do you mean by "the platform"?', "current_state/systems", { quote: "the platform" })]);
    await them("We need to fix the platform before Christmas.");
    const s = engine.getState();
    expect(s.current?.text).toBe('What exactly do you mean by "the platform"?');
    expect(s.current?.quote).toBe("the platform");
    expect(questioner.calls).toBe(1);
  });

  it("never shows a question while someone is speaking", async () => {
    const { engine, questioner, extractor, clock } = setup();
    extractor.queue.push({ slotUpdates: [], gapSignals: [{ type: "unquantified_claim", quote: "lots of users" }] });
    questioner.queue.push([q("Roughly how many users is lots?", "outcome/measure")]);
    engine.ingest({ kind: "final", channel: "system", text: "We have lots of users." });
    // They keep talking before the silence gap closes the turn.
    clock.advance(500);
    engine.ingest({ kind: "partial", channel: "system", text: "and also" });
    clock.advance(2000);
    await engine.idle();
    expect(engine.getState().current).toBeUndefined();
    expect(engine.getState().speaking.them).toBe(true);
  });

  it("does not show a question after my own turn", async () => {
    const { engine, questioner, extractor, me } = setup();
    extractor.queue.push({ slotUpdates: [], gapSignals: [] });
    questioner.queue.push([q("Who signs this off besides you?", "people/decision_maker")]);
    await me("Tell me about the project.");
    expect(engine.getState().current).toBeUndefined();
  });

  it("rate-limits to one new question every 45 seconds", async () => {
    const { engine, questioner, extractor, them, wait } = setup();
    extractor.queue.push({ slotUpdates: [], gapSignals: [{ type: "undefined_term", quote: "the portal" }] });
    questioner.queue.push([q("What exactly is the portal?", "current_state/systems")]);
    await them("The portal is a mess.");
    const first = engine.getState().current!;
    engine.action({ type: "dismiss" });
    extractor.queue.push({ slotUpdates: [], gapSignals: [{ type: "unquantified_claim", quote: "soon" }] });
    questioner.queue.push([q("When exactly is soon for you?", "constraints/deadline")]);
    await them("We need it soon.");
    expect(engine.getState().current).toBeUndefined();
    expect(engine.getState().queue.map((x) => x.text)).toContain("When exactly is soon for you?");
    await wait(45_000);
    await them("Anyway, that's the gist.");
    expect(engine.getState().current?.text).toBe("When exactly is soon for you?");
    expect(first.text).toBe("What exactly is the portal?");
  });

  it("Next shows a queued question immediately, ignoring the rate limit", async () => {
    const { engine, questioner, extractor, them } = setup();
    extractor.queue.push({ slotUpdates: [], gapSignals: [{ type: "undefined_term", quote: "x" }] });
    questioner.queue.push([q("What exactly is the portal?", "current_state/systems"), q("Who decides on the budget here?", "commercials/budget")]);
    await them("The portal.");
    expect(engine.getState().queue).toHaveLength(1);
    engine.action({ type: "next" });
    await Promise.resolve();
    expect(engine.getState().current?.text).toBe("Who decides on the budget here?");
  });

  it("clears a question when I ask it, and marks it answered when the slot fills", async () => {
    const { engine, questioner, extractor, them, me } = setup();
    extractor.queue.push({ slotUpdates: [], gapSignals: [{ type: "no_owner", quote: "someone" }] });
    questioner.queue.push([q("Who signs this off besides you?", "people/decision_maker")]);
    await them("Someone will need to approve it.");
    expect(engine.getState().current).toBeDefined();
    extractor.queue.push({ slotUpdates: [], gapSignals: [] });
    await me("Good point. Who signs this off, besides you?");
    expect(engine.getState().current).toBeUndefined();
    expect(engine.getState().stats.asked).toBe(1);
    extractor.queue.push({ slotUpdates: [{ dimensionId: "people", slotKey: "decision_maker", status: "answered", summary: "Marcus, the GM", confidence: 0.9 }], gapSignals: [] });
    await them("Marcus Lee, our GM, signs it off.");
    const sug = engine.getSuggestions().find((s) => s.text.startsWith("Who signs"))!;
    expect(sug.state).toBe("asked");
    expect(sug.answered).toBe(true);
    expect(engine.getState().coverage.find((c) => c.dimensionId === "people")?.status).toBe("partial");
  });

  it("never suggests a dismissed question again this session", async () => {
    const { engine, questioner, extractor, them, wait } = setup();
    extractor.queue.push({ slotUpdates: [], gapSignals: [{ type: "undefined_term", quote: "a" }] });
    questioner.queue.push([q("What is driving the deadline?", "constraints/deadline")]);
    await them("A deadline.");
    engine.action({ type: "dismiss" });
    await wait(60_000);
    extractor.queue.push({ slotUpdates: [], gapSignals: [{ type: "undefined_term", quote: "b" }] });
    questioner.queue.push([q("What is driving that deadline?", "constraints/deadline")]);
    await them("The deadline again.");
    expect(engine.getState().current).toBeUndefined();
    expect(engine.getSuggestions().filter((s) => s.state === "dismissed")).toHaveLength(1);
  });

  it("drops candidates whose slot is already answered, and expires waiting ones when it fills", async () => {
    const { engine, questioner, extractor, them } = setup();
    extractor.queue.push({ slotUpdates: [{ dimensionId: "commercials", slotKey: "budget", status: "answered", summary: "$200k", confidence: 0.9 }], gapSignals: [{ type: "undefined_term", quote: "x" }] });
    questioner.queue.push([q("Is a budget set aside, or do we shape one?", "commercials/budget"), q("What is the go-live date?", "constraints/deadline")]);
    await them("We have $200k for this.");
    expect(engine.getSuggestions().map((s) => s.text)).not.toContain("Is a budget set aside, or do we shape one?");
    expect(engine.getState().current?.text).toBe("What is the go-live date?");
    extractor.queue.push({ slotUpdates: [{ dimensionId: "constraints", slotKey: "deadline", status: "answered", summary: "1 July, regulatory", confidence: 0.9 }], gapSignals: [] });
    await them("It has to be live by 1 July because of the regulator.");
    expect(engine.getState().current).toBeUndefined();
  });

  it("expires a late question instead of showing it after the topic moved on", async () => {
    const { engine, questioner, extractor, them } = setup({ gate: { minIntervalMs: 0 } });
    // The slow loop answers about turn 1 only after two more of their turns ended.
    extractor.queue.push({ slotUpdates: [], gapSignals: [] });
    await them("First topic about the platform.");
    await them("Second topic.");
    await them("Third topic.");
    extractor.queue.push({ slotUpdates: [], gapSignals: [{ type: "undefined_term", quote: "the platform" }] });
    questioner.queue.push([q("What is the platform?", "current_state/systems", { triggerSegment: 1 })]);
    await them("Fourth topic.");
    expect(engine.getState().current).toBeUndefined();
    expect(engine.getSuggestions()[0]?.state).toBe("expired");
  });

  it("enforces question style in code", async () => {
    const { engine, questioner, extractor, them } = setup();
    extractor.queue.push({ slotUpdates: [], gapSignals: [{ type: "undefined_term", quote: "x" }] });
    questioner.queue.push([
      q("What is the budget and who approves it?", "commercials/budget"),
      q("Could you please tell me in as much detail as you possibly can what the whole thing is?", "scope/in_scope"),
      q("Don't you think the deadline is too tight?", "constraints/deadline"),
    ]);
    await them("Some words.");
    expect(engine.getState().current).toBeUndefined();
    expect(engine.getSuggestions()).toHaveLength(0);
  });

  it("Pin parks a question for the end; Dismiss and Pin act on the one on screen", async () => {
    const { engine, questioner, extractor, them } = setup();
    extractor.queue.push({ slotUpdates: [], gapSignals: [{ type: "undefined_term", quote: "x" }] });
    questioner.queue.push([q("What else has to land for this to work?", "risk/dependencies")]);
    await them("It depends on the migration.");
    engine.action({ type: "pin" });
    await Promise.resolve();
    const s = engine.getState();
    expect(s.current).toBeUndefined();
    expect(s.pinned.map((p) => p.text)).toEqual(["What else has to land for this to work?"]);
  });

  it("Dig deeper asks for a sharper question on the last topic and shows it at once", async () => {
    const { engine, questioner, extractor, them } = setup();
    extractor.queue.push({ slotUpdates: [], gapSignals: [] });
    await them("Our data is spread across three warehouses.");
    questioner.queue.push([q("Which of the three warehouses holds the claims data?", "data/sources")]);
    engine.action({ type: "dig_deeper" });
    await engine.idle();
    expect((questioner.lastFocus as { text: string }).text).toContain("three warehouses");
    expect(engine.getState().current?.text).toBe("Which of the three warehouses holds the claims data?");
    expect(engine.getState().current?.origin).toBe("dig_deeper");
  });

  it("Mark moment flags the current transcript line", async () => {
    const { engine, them } = setup();
    await them("We lost our biggest client over this.");
    engine.action({ type: "mark_moment" });
    expect(engine.getMoments()).toHaveLength(1);
    expect(engine.getState().transcript.at(-1)?.marked).toBe(true);
  });

  it("Pause stops listening immediately until resumed", async () => {
    const { engine, them } = setup();
    engine.action({ type: "pause" });
    await them("Secret stuff.");
    expect(engine.getSegments()).toHaveLength(0);
    expect(engine.getState().listening).toBe(false);
    engine.action({ type: "resume" });
    await them("Back on the record.");
    expect(engine.getSegments()).toHaveLength(1);
  });

  it("switches to 'before you leave' in the last 10 minutes", async () => {
    const { engine, clock } = setup();
    expect(engine.getState().mode).toBe("live");
    clock.advanceTo(T0 + 51 * 60_000);
    const s = engine.getState();
    expect(s.mode).toBe("before_you_leave");
    expect(s.beforeYouLeave.length).toBeGreaterThan(0);
    expect(s.beforeYouLeave[0]!.dimensionName).toBe("Problem and trigger");
  });

  it("falls back to the offline model when the primary model fails", async () => {
    const { engine, extractor, them } = setup();
    extractor.fail = true;
    await them("We need it soon and the platform is too slow.");
    expect(engine.getSignals().length).toBeGreaterThan(0);
  });

  it("ignores retracted echo segments", async () => {
    const { engine, clock } = setup();
    engine.ingest({ kind: "final", channel: "system", text: "We use Salesforce." });
    engine.ingest({ kind: "final", channel: "mic", text: "We use Salesforce." });
    engine.ingest({ kind: "retract", channel: "mic", text: "We use Salesforce." });
    clock.advance(2000);
    await engine.idle();
    expect(engine.getSegments().map((s) => s.channel)).toEqual(["system"]);
  });

  it("does not repeat questions from an earlier meeting with the same client", async () => {
    const { engine, questioner, extractor, them } = setup({ priorHistory: ["Who signs this off besides you?"] });
    extractor.queue.push({ slotUpdates: [], gapSignals: [{ type: "undefined_term", quote: "x" }] });
    questioner.queue.push([q("Who signs this off besides you?", "people/decision_maker")]);
    await them("Approvals are complicated.");
    expect(engine.getState().current).toBeUndefined();
  });

  it("persists records with an owner", async () => {
    const store = new MemoryStore();
    const { engine, them } = setup({ store });
    await them("Hello there.");
    const segs = await store.list<{ owner: string; text: string }>("segment", engine.session.id);
    expect(segs).toHaveLength(1);
    expect(segs[0]!.owner).toBe("local");
    expect(await store.sessions()).toHaveLength(1);
  });

  it("writes a brief with facts linked to transcript lines", async () => {
    const { engine, them, extractor } = setup();
    extractor.queue.push({ slotUpdates: [{ dimensionId: "commercials", slotKey: "budget", status: "answered", summary: "$200k set aside", confidence: 0.9 }], gapSignals: [] });
    await them("We have $200k set aside.");
    await engine.end();
    const brief = await engine.generateBrief();
    expect(brief.markdown).toContain("## Confirmed facts");
    expect(brief.markdown).toContain("[L1](#L1)");
    expect(brief.markdown).toContain('<a id="L1"></a>');
    expect(brief.followUpEmail).toMatch(/^Subject: /);
  });
});

describe("in-person mode", () => {
  it("uses numbered speakers and the one-tap 'this voice is me'", async () => {
    const { engine, clock } = setup({
      session: newSession({ title: "Workshop", startedAt: T0, meetingMode: "in_person" }, T0),
    });
    engine.ingest({ kind: "final", channel: "mic", text: "Thanks for coming in.", speakerTag: "speaker_0" });
    clock.advance(2000);
    await engine.idle();
    expect(engine.getSegments()[0]!.isMe).toBe(false);
    engine.action({ type: "set_my_tag", tag: "speaker_0" });
    engine.ingest({ kind: "final", channel: "mic", text: "So what brings you here?", speakerTag: "speaker_0" });
    engine.ingest({ kind: "final", channel: "mic", text: "Our claims backlog.", speakerTag: "speaker_1" });
    clock.advance(2000);
    await engine.idle();
    const segs = engine.getSegments();
    expect(segs[1]!.isMe).toBe(true);
    expect(segs[2]!.isMe).toBe(false);
    expect(engine.getState().speakerTags).toEqual(["speaker_0", "speaker_1"]);
  });
});
