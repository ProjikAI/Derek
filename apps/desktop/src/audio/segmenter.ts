/**
 * Voice-activity segmenter for one audio channel (16 kHz mono float samples).
 *
 * Cuts the stream into utterances on silence, so each one can go to Whisper as a single
 * request. Uses frame energy against an adaptive noise floor: cheap, no model, and good
 * enough to find pauses between sentences. Whisper does the real speech/non-speech work.
 */

export const SAMPLE_RATE = 16_000;

export interface SegmenterOptions {
  /** Silence that ends an utterance. */
  endSilenceMs?: number;
  /** Longest utterance before a forced cut (Whisper works best under ~15 s). */
  maxSegmentMs?: number;
  /** Utterances with less voiced audio than this are dropped (coughs, clicks). */
  minSpeechMs?: number;
  /** Audio kept before the detected start, so first syllables are not clipped. */
  preRollMs?: number;
  /** Voiced frames in a row needed to start an utterance. */
  startFrames?: number;
  /** Energy must exceed the noise floor by this factor to count as voiced. */
  floorRatio?: number;
  /** Absolute minimum RMS for a voiced frame (about -48 dBFS). */
  minRms?: number;
}

export interface Utterance {
  samples: Float32Array;
  /** Channel time in ms (from the first sample this segmenter saw). */
  startMs: number;
  endMs: number;
  /** Voiced audio inside the utterance, in ms. */
  voicedMs: number;
}

export interface SegmenterEvents {
  onSpeechStart?(atMs: number): void;
  onUtterance?(u: Utterance): void;
  /** Speech started but was too short to keep. */
  onDiscard?(atMs: number): void;
}

const FRAME = 320; // 20 ms

export class Segmenter {
  private readonly o: Required<SegmenterOptions>;
  private pending = new Float32Array(0);
  private sampleIndex = 0; // samples consumed into frames
  private floor = 0.003;
  private inSpeech = false;
  private voicedRun = 0;
  private silenceRun = 0;
  private voicedFrames = 0;
  private frames: Float32Array[] = []; // current utterance frames
  private frameRms: number[] = [];
  private preRoll: Float32Array[] = [];
  private uttStartSample = 0;
  private lastRms = 0;

  constructor(
    private readonly events: SegmenterEvents = {},
    opts: SegmenterOptions = {},
  ) {
    this.o = {
      endSilenceMs: opts.endSilenceMs ?? 700,
      maxSegmentMs: opts.maxSegmentMs ?? 15_000,
      minSpeechMs: opts.minSpeechMs ?? 250,
      preRollMs: opts.preRollMs ?? 300,
      startFrames: opts.startFrames ?? 3,
      floorRatio: opts.floorRatio ?? 3,
      minRms: opts.minRms ?? 0.004,
    };
  }

  /** RMS of the most recent frame, for level meters. */
  get level(): number {
    return this.lastRms;
  }

  get speaking(): boolean {
    return this.inSpeech;
  }

  /** Channel time of the next sample, in ms. */
  get nowMs(): number {
    return ((this.sampleIndex + this.pending.length) / SAMPLE_RATE) * 1000;
  }

  push(chunk: Float32Array): void {
    let buf: Float32Array;
    if (this.pending.length) {
      buf = new Float32Array(this.pending.length + chunk.length);
      buf.set(this.pending);
      buf.set(chunk, this.pending.length);
    } else {
      buf = chunk;
    }
    let i = 0;
    for (; i + FRAME <= buf.length; i += FRAME) this.frame(buf.slice(i, i + FRAME));
    this.pending = buf.slice(i);
  }

  /** Close any open utterance (end of meeting, or pause). */
  flush(): void {
    if (this.inSpeech) this.cut(this.frames.length);
  }

  private frame(f: Float32Array): void {
    let sum = 0;
    for (let i = 0; i < f.length; i++) sum += f[i]! * f[i]!;
    const rms = Math.sqrt(sum / f.length);
    this.lastRms = rms;
    const voiced = rms > Math.max(this.floor * this.o.floorRatio, this.o.minRms);
    // Noise floor: drops quickly to quiet frames, rises slowly so speech does not drag it up.
    this.floor += (rms - this.floor) * (rms < this.floor ? 0.2 : voiced ? 0.0005 : 0.01);
    const frameStart = this.sampleIndex;
    this.sampleIndex += f.length;

    if (!this.inSpeech) {
      this.preRoll.push(f);
      const maxPre = Math.ceil((this.o.preRollMs / 1000) * SAMPLE_RATE / FRAME) + this.o.startFrames;
      while (this.preRoll.length > maxPre) this.preRoll.shift();
      this.voicedRun = voiced ? this.voicedRun + 1 : 0;
      if (this.voicedRun >= this.o.startFrames) {
        this.inSpeech = true;
        this.frames = [...this.preRoll];
        this.frameRms = this.frames.map(rmsOf);
        this.preRoll = [];
        this.uttStartSample = frameStart + FRAME - this.frames.length * FRAME;
        this.voicedFrames = this.voicedRun;
        this.silenceRun = 0;
        this.events.onSpeechStart?.(ms(this.uttStartSample));
      }
      return;
    }

    this.frames.push(f);
    this.frameRms.push(rms);
    if (voiced) {
      this.voicedFrames++;
      this.silenceRun = 0;
    } else {
      this.silenceRun++;
    }
    const silenceMs = (this.silenceRun * FRAME * 1000) / SAMPLE_RATE;
    const lenMs = (this.frames.length * FRAME * 1000) / SAMPLE_RATE;
    if (silenceMs >= this.o.endSilenceMs) {
      // Keep a little of the trailing silence; Whisper likes a soft ending.
      const keep = this.frames.length - this.silenceRun + Math.ceil((200 / 1000) * SAMPLE_RATE / FRAME);
      this.cut(Math.min(keep, this.frames.length));
      return;
    }
    if (lenMs >= this.o.maxSegmentMs) {
      // Cut at the quietest frame in the last second, and carry on in speech.
      const look = Math.min(this.frames.length - 1, Math.ceil(SAMPLE_RATE / FRAME));
      let best = this.frames.length;
      let bestRms = Infinity;
      for (let k = this.frames.length - look; k < this.frames.length; k++) {
        if (this.frameRms[k]! < bestRms) {
          bestRms = this.frameRms[k]!;
          best = k + 1;
        }
      }
      this.cut(best, true);
    }
  }

  private cut(frameCount: number, continueSpeech = false): void {
    const frames = this.frames.slice(0, frameCount);
    const rest = this.frames.slice(frameCount);
    const restRms = this.frameRms.slice(frameCount);
    const startSample = this.uttStartSample;
    const voicedMs = (this.voicedFrames * FRAME * 1000) / SAMPLE_RATE;
    const samples = concat(frames);
    const endSample = startSample + samples.length;

    if (continueSpeech) {
      this.frames = rest;
      this.frameRms = restRms;
      this.uttStartSample = endSample;
      this.voicedFrames = rest.length; // approximate: the carried frames are mid-speech
      this.silenceRun = 0;
    } else {
      this.inSpeech = false;
      this.frames = [];
      this.frameRms = [];
      this.voicedRun = 0;
      this.silenceRun = 0;
      this.voicedFrames = 0;
    }

    if (voicedMs < this.o.minSpeechMs) {
      if (!continueSpeech) this.events.onDiscard?.(ms(endSample));
      return;
    }
    this.events.onUtterance?.({ samples, startMs: ms(startSample), endMs: ms(endSample), voicedMs });
    if (continueSpeech) this.events.onSpeechStart?.(ms(endSample));
  }
}

function ms(sample: number): number {
  return Math.round((sample / SAMPLE_RATE) * 1000);
}

function rmsOf(f: Float32Array): number {
  let s = 0;
  for (let i = 0; i < f.length; i++) s += f[i]! * f[i]!;
  return Math.sqrt(s / f.length);
}

function concat(frames: Float32Array[]): Float32Array {
  const out = new Float32Array(frames.reduce((n, f) => n + f.length, 0));
  let o = 0;
  for (const f of frames) {
    out.set(f, o);
    o += f.length;
  }
  return out;
}
