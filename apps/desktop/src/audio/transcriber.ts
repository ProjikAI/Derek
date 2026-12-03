import { contentWords, jaccard, type Channel, type TranscriptEvent } from "@just-the-ba/engine";
import { Segmenter, SAMPLE_RATE, type SegmenterOptions, type Utterance } from "./segmenter.js";

/** Turns one utterance of 16 kHz audio into text. */
export type TranscribeFn = (samples: Float32Array) => Promise<string>;

export interface LiveTranscriberOptions {
  transcribe: TranscribeFn;
  /** Receives engine events: partial "…" while someone talks, final text per utterance. */
  emit: (e: TranscriptEvent) => void;
  /** Session time in ms (engine clock). */
  sessionNow: () => number;
  segmenter?: SegmenterOptions;
  /** A mic utterance this similar to a recent system one is the speakers' echo, not you. */
  echoSimilarity?: number;
  echoWindowMs?: number;
  log?: (msg: string, err?: unknown) => void;
}

export interface TranscriberStats {
  utterances: number;
  dropped: { short: number; empty: number; hallucination: number; echo: number; error: number };
  queue: number;
  lastLatencyMs?: number;
  level: Record<Channel, number>;
  speaking: Record<Channel, boolean>;
}

interface ChannelState {
  seg: Segmenter;
  /** Session ms of this channel's first sample. */
  offset?: number;
  /** The engine currently believes this channel is talking. */
  flaggedSpeaking: boolean;
  /** Utterances sent to Whisper and not yet back. */
  inFlight: number;
}

// Whisper's usual inventions on silence, noise or music.
const HALLUCINATIONS = new Set([
  "",
  "you",
  "thank you",
  "thank you.",
  "thanks for watching",
  "thanks for watching!",
  "thank you for watching",
  "bye",
  "bye.",
  "subtitles by the amara.org community",
  "please subscribe",
]);

export function cleanTranscript(text: string): string | undefined {
  let t = text
    .replace(/\[[^\]]*\]/g, " ") // [BLANK_AUDIO], [Music]
    .replace(/\([^)]*\)/g, " ") // (laughs), (upbeat music)
    .replace(/\*[^*]*\*/g, " ") // *coughs*
    .replace(/♪/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!/[a-z0-9]/i.test(t)) return undefined;
  const norm = t.toLowerCase().replace(/[.!?,]+$/g, "").trim();
  if (HALLUCINATIONS.has(norm) || HALLUCINATIONS.has(t.toLowerCase())) return undefined;
  // Repetition loops ("the the the the …") are a Whisper failure mode on noise.
  const w = norm.split(/\s+/);
  if (w.length >= 6 && new Set(w).size <= 2) return undefined;
  t = t.charAt(0).toUpperCase() + t.slice(1);
  return t;
}

/**
 * Live transcription for a call: your mic and the call's system audio, each cut into
 * utterances and sent one at a time to Whisper. Emits engine `TranscriptEvent`s.
 *
 * Speaking state: a partial "…" goes out when speech starts, and the channel counts as
 * talking until its utterance's text is back. That keeps the engine from showing a question
 * while Whisper is still working on the end of their sentence.
 */
export class LiveTranscriber {
  private readonly ch: Record<Channel, ChannelState>;
  private queue: Promise<void> = Promise.resolve();
  private recentSystem: { text: string; at: number }[] = [];
  private recentMic: { text: string; at: number }[] = [];
  private closed = false;
  readonly stats: TranscriberStats = {
    utterances: 0,
    dropped: { short: 0, empty: 0, hallucination: 0, echo: 0, error: 0 },
    queue: 0,
    level: { mic: 0, system: 0 },
    speaking: { mic: false, system: false },
  };

  constructor(private readonly o: LiveTranscriberOptions) {
    this.ch = { mic: this.makeChannel("mic"), system: this.makeChannel("system") };
  }

  private makeChannel(channel: Channel): ChannelState {
    const state: ChannelState = {
      flaggedSpeaking: false,
      inFlight: 0,
      seg: new Segmenter(
        {
          onSpeechStart: () => this.markSpeaking(channel),
          onDiscard: () => {
            this.stats.dropped.short++;
            this.settle(channel);
          },
          onUtterance: (u) => this.enqueue(channel, u),
        },
        this.o.segmenter,
      ),
    };
    return state;
  }

  /** Feed 16 kHz mono samples from one channel. */
  push(channel: Channel, samples: Float32Array): void {
    if (this.closed) return;
    const c = this.ch[channel];
    c.offset ??= this.o.sessionNow() - (samples.length / SAMPLE_RATE) * 1000;
    c.seg.push(samples);
    this.stats.level[channel] = c.seg.level;
    this.stats.speaking[channel] = c.seg.speaking;
  }

  /** Cut open utterances and wait for all text to come back. */
  async flush(): Promise<void> {
    this.ch.mic.seg.flush();
    this.ch.system.seg.flush();
    await this.queue;
  }

  async close(): Promise<void> {
    await this.flush();
    this.closed = true;
  }

  private markSpeaking(channel: Channel): void {
    const c = this.ch[channel];
    if (c.flaggedSpeaking) return;
    c.flaggedSpeaking = true;
    this.o.emit({ kind: "partial", channel, text: "…" });
  }

  /** Clear the talking flag once nothing is pending or being said on the channel. */
  private settle(channel: Channel, final?: { text: string; start: number; end: number }): void {
    const c = this.ch[channel];
    if (final) {
      this.o.emit({ kind: "final", channel, text: final.text, start: final.start, end: final.end });
    }
    // Still talking, or more of their words are with Whisper: keep the channel "talking".
    // A final clears the engine's flag, so re-assert it after one.
    if (c.inFlight > 0 || c.seg.speaking) {
      if (final || !c.flaggedSpeaking) this.o.emit({ kind: "partial", channel, text: "…" });
      c.flaggedSpeaking = true;
      return;
    }
    if (!final && c.flaggedSpeaking) this.o.emit({ kind: "final", channel, text: "" });
    c.flaggedSpeaking = false;
  }

  private enqueue(channel: Channel, u: Utterance): void {
    const c = this.ch[channel];
    c.inFlight++;
    this.stats.queue++;
    const start = Math.round((c.offset ?? 0) + u.startMs);
    const end = Math.round((c.offset ?? 0) + u.endMs);
    this.queue = this.queue.then(async () => {
      const t0 = Date.now();
      let text: string | undefined;
      try {
        text = await this.o.transcribe(u.samples);
      } catch (err) {
        this.stats.dropped.error++;
        this.o.log?.(`transcription failed (${channel})`, err);
      }
      this.stats.lastLatencyMs = Date.now() - t0;
      this.stats.queue--;
      c.inFlight--;
      const cleaned = text === undefined ? undefined : cleanTranscript(text);
      if (text !== undefined && cleaned === undefined) {
        if (text.trim()) this.stats.dropped.hallucination++;
        else this.stats.dropped.empty++;
      }
      if (cleaned && this.isEcho(channel, cleaned, end)) {
        this.stats.dropped.echo++;
        this.settle(channel);
        return;
      }
      if (!cleaned) {
        this.settle(channel);
        return;
      }
      this.stats.utterances++;
      this.remember(channel, cleaned, end);
      this.settle(channel, { text: cleaned, start, end });
    });
  }

  /**
   * On speakers instead of headphones, your mic also hears the call. A mic line that repeats
   * a recent system line is dropped; if the mic copy arrived first, it is retracted.
   */
  private isEcho(channel: Channel, text: string, at: number): boolean {
    const sim = this.o.echoSimilarity ?? 0.6;
    const win = this.o.echoWindowMs ?? 10_000;
    const same = (a: string, b: string) => {
      const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
      if (norm(a) === norm(b)) return true;
      // Short lines ("Yes.", "Okay.") have too few words to call an echo by similarity.
      if (contentWords(a).length < 2 || contentWords(b).length < 2) return false;
      return jaccard(a, b) >= sim;
    };
    if (channel === "mic") {
      return this.recentSystem.some((r) => Math.abs(at - r.at) <= win && same(r.text, text));
    }
    for (const r of [...this.recentMic]) {
      if (Math.abs(at - r.at) <= win && same(r.text, text)) {
        this.o.emit({ kind: "retract", channel: "mic", text: r.text });
        this.recentMic = this.recentMic.filter((x) => x !== r);
        this.stats.dropped.echo++;
      }
    }
    return false;
  }

  private remember(channel: Channel, text: string, at: number): void {
    const list = channel === "mic" ? this.recentMic : this.recentSystem;
    list.push({ text, at });
    while (list.length > 20) list.shift();
  }
}
