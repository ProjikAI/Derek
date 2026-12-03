import type { TranscriptEvent } from "../turns.js";

/**
 * Payload OpenWhispr sends on the `meeting-transcription-segment` IPC channel.
 *
 * Read from OpenWhispr's src/helpers/ipcHandlers.js (sendMeetingFinalSegment, the streaming
 * `send` closure and the local-model path):
 *   partial: { text, source, type: "partial" }               (empty text = speech stopped)
 *   final:   { text, source, type: "final", timestamp, endTimestamp? }
 *   retract: { text, source: "mic", type: "retract", timestamp }   (echo of their voice in your mic)
 * `source` is "mic" (you) or "system" (them). Speaker names arrive separately on
 * `meeting-speaker-identified`.
 */
export interface OpenWhisprSegmentPayload {
  text: string;
  source: "mic" | "system" | string;
  type: "partial" | "final" | "retract" | string;
  timestamp?: number | null;
  endTimestamp?: number | null;
  speaker?: string;
  speakerName?: string;
}

/** Payload on `meeting-speaker-identified`. */
export interface OpenWhisprSpeakerIdentified {
  speakerId: string;
  displayName?: string | null;
  startTime?: number;
  endTime?: number;
}

export interface AdapterOptions {
  /** Session start, epoch ms. */
  sessionStart: number;
  /**
   * How to read `timestamp`. "auto" treats values above 1e12 as epoch ms, values under 1e7 as
   * seconds since capture start, and anything else as ms since capture start.
   * Not yet verified against a live capture: measure in phase 1.
   */
  timestampBase?: "auto" | "epoch_ms" | "session_ms" | "session_s";
  /** Capture start, epoch ms, when timestamps are relative to capture. Defaults to sessionStart. */
  captureStart?: number;
}

/**
 * The segment adapter: the only code that knows OpenWhispr's payload shape.
 * The engine never imports OpenWhispr code, and OpenWhispr never imports the engine's internals.
 */
export class OpenWhisprAdapter {
  private speakerNames = new Map<string, string>();
  private lastSystemSpeaker: string | undefined;

  constructor(private readonly opts: AdapterOptions) {}

  /** Convert one payload. Returns undefined for payloads the engine should ignore. */
  toEvent(p: OpenWhisprSegmentPayload): TranscriptEvent | undefined {
    if (p.source !== "mic" && p.source !== "system") return undefined;
    if (p.type !== "partial" && p.type !== "final" && p.type !== "retract") return undefined;
    const channel = p.source;
    const text = typeof p.text === "string" ? p.text : "";
    const start = this.toSessionMs(p.timestamp);
    const end = this.toSessionMs(p.endTimestamp) ?? start;
    let speakerTag: string | undefined;
    if (p.speaker) {
      speakerTag = this.speakerNames.get(p.speaker) ?? p.speakerName ?? p.speaker;
      if (channel === "system") this.lastSystemSpeaker = speakerTag;
    }
    return { kind: p.type, channel, text, start, end, speakerTag };
  }

  /** Remember names from live speaker identification so later segments carry them. */
  onSpeakerIdentified(e: OpenWhisprSpeakerIdentified): void {
    if (e.speakerId && e.displayName) this.speakerNames.set(e.speakerId, e.displayName);
  }

  get currentSystemSpeaker(): string | undefined {
    return this.lastSystemSpeaker;
  }

  private toSessionMs(t: number | null | undefined): number | undefined {
    if (typeof t !== "number" || !Number.isFinite(t)) return undefined;
    const base = this.opts.timestampBase ?? "auto";
    const capture = this.opts.captureStart ?? this.opts.sessionStart;
    const offset = capture - this.opts.sessionStart;
    if (base === "epoch_ms" || (base === "auto" && t > 1e12)) return t - this.opts.sessionStart;
    if (base === "session_s" || (base === "auto" && t < 1e7)) return Math.round(t * 1000) + offset;
    return t + offset;
  }
}
