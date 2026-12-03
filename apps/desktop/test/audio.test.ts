import { describe, expect, it } from "vitest";
import type { TranscriptEvent } from "@just-the-ba/engine";
import { Segmenter, SAMPLE_RATE, type Utterance } from "../src/audio/segmenter.js";
import { cleanTranscript, LiveTranscriber } from "../src/audio/transcriber.js";
import { decodeWav, encodeWav } from "../src/audio/wav.js";

/** Noise-like "speech" (a mix of tones) and near-silence, at 16 kHz. */
function speech(ms: number, amp = 0.2): Float32Array {
  const n = Math.round((ms / 1000) * SAMPLE_RATE);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * (Math.sin(i * 0.05) * 0.6 + Math.sin(i * 0.13) * 0.4);
  return out;
}
function silence(ms: number): Float32Array {
  const n = Math.round((ms / 1000) * SAMPLE_RATE);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (Math.random() - 0.5) * 0.002;
  return out;
}
function feed(seg: { push(x: Float32Array): void }, ...parts: Float32Array[]) {
  for (const p of parts) for (let i = 0; i < p.length; i += 1600) seg.push(p.slice(i, i + 1600));
}

describe("Segmenter", () => {
  it("cuts utterances on silence with sensible times", () => {
    const got: Utterance[] = [];
    const starts: number[] = [];
    const seg = new Segmenter({ onUtterance: (u) => got.push(u), onSpeechStart: (t) => starts.push(t) });
    feed(seg, silence(1000), speech(1500), silence(1000), speech(800), silence(1000));
    expect(got).toHaveLength(2);
    expect(starts).toHaveLength(2);
    expect(got[0]!.startMs).toBeGreaterThan(600);
    expect(got[0]!.startMs).toBeLessThan(1000);
    expect(got[0]!.endMs).toBeGreaterThan(2500);
    expect(got[0]!.endMs).toBeLessThan(2900);
    expect(got[1]!.startMs).toBeGreaterThanOrEqual(3100);
  });

  it("keeps a short pause inside one utterance", () => {
    const got: Utterance[] = [];
    const seg = new Segmenter({ onUtterance: (u) => got.push(u) });
    feed(seg, silence(500), speech(1000), silence(300), speech(1000), silence(1000));
    expect(got).toHaveLength(1);
  });

  it("drops clicks shorter than the minimum", () => {
    const got: Utterance[] = [];
    let discards = 0;
    const seg = new Segmenter({ onUtterance: (u) => got.push(u), onDiscard: () => discards++ });
    feed(seg, silence(500), speech(120), silence(1000));
    expect(got).toHaveLength(0);
    expect(discards).toBe(1);
  });

  it("splits long monologues near the maximum length", () => {
    const got: Utterance[] = [];
    const seg = new Segmenter({ onUtterance: (u) => got.push(u) }, { maxSegmentMs: 5000 });
    feed(seg, silence(500), speech(12_000), silence(1000));
    expect(got.length).toBeGreaterThanOrEqual(3);
    for (const u of got) expect(u.endMs - u.startMs).toBeLessThanOrEqual(5100);
  });

  it("adapts to a steady background hum", () => {
    const got: Utterance[] = [];
    const seg = new Segmenter({ onUtterance: (u) => got.push(u) });
    const hum = (ms: number) => speech(ms, 0.01);
    feed(seg, hum(3000), speech(1000, 0.25), hum(1500));
    expect(got).toHaveLength(1);
  });

  it("flush closes an open utterance", () => {
    const got: Utterance[] = [];
    const seg = new Segmenter({ onUtterance: (u) => got.push(u) });
    feed(seg, silence(300), speech(1000));
    expect(got).toHaveLength(0);
    seg.flush();
    expect(got).toHaveLength(1);
  });
});

describe("wav", () => {
  it("round-trips samples", () => {
    const s = speech(100);
    const back = decodeWav(encodeWav(s));
    expect(back.sampleRate).toBe(16000);
    expect(back.samples.length).toBe(s.length);
    expect(Math.abs(back.samples[50]! - s[50]!)).toBeLessThan(1e-3);
  });
});

describe("cleanTranscript", () => {
  it("removes Whisper's non-speech inventions", () => {
    expect(cleanTranscript("[BLANK_AUDIO]")).toBeUndefined();
    expect(cleanTranscript(" Thank you.")).toBeUndefined();
    expect(cleanTranscript("(upbeat music)")).toBeUndefined();
    expect(cleanTranscript("the the the the the the")).toBeUndefined();
    expect(cleanTranscript(" we need this live by june [BLANK_AUDIO]")).toBe("We need this live by june");
  });
});

describe("LiveTranscriber", () => {
  function make(texts: Record<string, string[]>, delayMs = 0) {
    const events: TranscriptEvent[] = [];
    const queues = { mic: [...(texts.mic ?? [])], system: [...(texts.system ?? [])] };
    let current: "mic" | "system" = "system";
    const t = new LiveTranscriber({
      sessionNow: () => 5000,
      emit: (e) => events.push(e),
      transcribe: async () => {
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        return queues[current].shift() ?? "";
      },
    });
    const push = (ch: "mic" | "system", ...parts: Float32Array[]) => {
      current = ch;
      for (const p of parts) for (let i = 0; i < p.length; i += 1600) t.push(ch, p.slice(i, i + 1600));
    };
    return { t, events, push };
  }

  it("emits talking, then the text, then not talking", async () => {
    const { t, events, push } = make({ system: ["We need it live by June."] });
    push("system", silence(500), speech(1500), silence(1000));
    await t.flush();
    expect(events.map((e) => `${e.kind}:${e.channel}:${e.text}`)).toEqual(["partial:system:…", "final:system:We need it live by June."]);
    const fin = events[1]!;
    expect(fin.start).toBeGreaterThan(4000);
    expect(fin.end! - fin.start!).toBeGreaterThan(1400);
  });

  it("stays talking while a later utterance is still with Whisper", async () => {
    const { t, events, push } = make({ system: ["First part.", "Second part."] }, 20);
    push("system", silence(300), speech(1000), silence(800), speech(1000), silence(800));
    await t.flush();
    const seq = events.map((e) => `${e.kind}:${e.text}`);
    // After the first final, "…" again until the second final arrives.
    expect(seq).toEqual(["partial:…", "final:First part.", "partial:…", "final:Second part."]);
  });

  it("clears talking with an empty final when Whisper hears nothing", async () => {
    const { t, events, push } = make({ system: ["[BLANK_AUDIO]"] });
    push("system", silence(300), speech(1000), silence(1000));
    await t.flush();
    expect(events.map((e) => `${e.kind}:${e.text}`)).toEqual(["partial:…", "final:"]);
    expect(t.stats.dropped.hallucination).toBe(1);
  });

  it("drops your mic's echo of the call", async () => {
    const { t, events, push } = make({ system: ["How many users are on the platform today?"], mic: ["How many users are on the platform today"] });
    push("system", silence(300), speech(1500), silence(1000));
    await t.flush();
    push("mic", silence(300), speech(1500), silence(1000));
    await t.flush();
    expect(events.filter((e) => e.kind === "final" && e.text)).toHaveLength(1);
    expect(t.stats.dropped.echo).toBe(1);
  });

  it("retracts an echo that reached the mic first", async () => {
    const { t, events, push } = make({ mic: ["Our budget is about two hundred thousand."], system: ["Our budget is about two hundred thousand"] });
    push("mic", silence(300), speech(1500), silence(1000));
    await t.flush();
    push("system", silence(300), speech(1500), silence(1000));
    await t.flush();
    expect(events.some((e) => e.kind === "retract" && e.channel === "mic")).toBe(true);
  });

  it("keeps a short reply that only looks like the other side", async () => {
    const { t, events, push } = make({ system: ["Okay."], mic: ["Yes."] });
    push("system", silence(300), speech(800), silence(1000));
    await t.flush();
    push("mic", silence(300), speech(800), silence(1000));
    await t.flush();
    expect(events.filter((e) => e.kind === "final" && e.text).map((e) => e.text)).toEqual(["Okay.", "Yes."]);
  });
});
