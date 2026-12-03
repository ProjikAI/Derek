import type { Clock } from "./clock.js";
import type { Channel, Participant, Segment, Turn } from "./types.js";

/** The engine's input: one transcript event. The OpenWhispr adapter produces these. */
export interface TranscriptEvent {
  kind: "partial" | "final" | "retract";
  channel: Channel;
  text: string;
  /** Session ms when speech started. Defaults to "now". */
  start?: number;
  /** Session ms when speech ended. Defaults to "now". */
  end?: number;
  /** Live speaker tag (in-person mode, or a named remote speaker). */
  speakerTag?: string;
}

export interface TurnAssemblerOptions {
  sessionId: string;
  owner: string;
  meetingMode: "call" | "in_person";
  clock: Clock;
  /** Session start, epoch ms. */
  sessionStart: number;
  /** Silence after a final segment that ends a turn. */
  turnGapMs?: number;
  /** In-person mode: the speaker tag that is you. */
  myTag?: string;
}

export interface TurnAssemblerEvents {
  onSegment(segment: Segment): void;
  onRetract(seq: number): void;
  onTurnEnd(turn: Turn): void;
  onSpeaking(state: { me: boolean; them: boolean }): void;
  onParticipant(p: Participant): void;
}

interface OpenTurn {
  speaker: string;
  channel: Channel;
  isMe: boolean;
  segments: Segment[];
}

/**
 * Turns streaming segments into finished turns.
 *
 * A turn is consecutive final segments by one speaker. It ends when another speaker's final
 * arrives, or after `turnGapMs` of silence on that channel with no partial in flight.
 */
export class TurnAssembler {
  private seq = 0;
  private open: OpenTurn | undefined;
  private silenceTimer: unknown;
  private speaking: Record<Channel, boolean> = { mic: false, system: false };
  private participants = new Map<string, Participant>();
  private finals: Segment[] = [];
  private readonly turnGapMs: number;
  myTag: string | undefined;

  constructor(
    private readonly opts: TurnAssemblerOptions,
    private readonly events: TurnAssemblerEvents,
  ) {
    this.turnGapMs = opts.turnGapMs ?? 900;
    this.myTag = opts.myTag;
  }

  get sessionNow(): number {
    return this.opts.clock.now() - this.opts.sessionStart;
  }

  ingest(e: TranscriptEvent): void {
    if (e.kind === "partial") return this.partial(e);
    if (e.kind === "retract") return this.retract(e);
    return this.final(e);
  }

  /** Force the open turn closed (end of meeting, or Pause). */
  flush(): void {
    this.closeTurn();
  }

  /** In-person mode: the one-tap "this voice is me". Re-labels later turns only. */
  setMyTag(tag: string): void {
    this.myTag = tag;
    for (const p of this.participants.values()) {
      if (p.speakerTag !== undefined) {
        p.isMe = p.speakerTag === tag;
        this.events.onParticipant(p);
      }
    }
  }

  get isMeSpeaking(): boolean {
    return this.opts.meetingMode === "call" ? this.speaking.mic : false;
  }

  get isThemSpeaking(): boolean {
    return this.opts.meetingMode === "call" ? this.speaking.system : this.speaking.mic;
  }

  private partial(e: TranscriptEvent): void {
    const active = e.text.trim().length > 0;
    if (this.speaking[e.channel] !== active) {
      this.speaking[e.channel] = active;
      this.emitSpeaking();
    }
    if (active) {
      this.cancelSilence();
    } else if (this.open) {
      this.armSilence();
    }
  }

  private final(e: TranscriptEvent): void {
    const text = e.text.trim();
    if (this.speaking[e.channel]) {
      this.speaking[e.channel] = false;
      this.emitSpeaking();
    }
    if (!text) {
      if (this.open) this.armSilence();
      return;
    }
    const participant = this.resolveParticipant(e.channel, e.speakerTag);
    if (this.open && this.open.speaker !== participant.id) this.closeTurn();
    const now = this.sessionNow;
    const segment: Segment = {
      sessionId: this.opts.sessionId,
      owner: this.opts.owner,
      seq: ++this.seq,
      speaker: participant.id,
      channel: e.channel,
      isMe: participant.isMe,
      start: e.start ?? now,
      end: e.end ?? now,
      text,
      isFinal: true,
    };
    this.finals.push(segment);
    if (this.finals.length > 200) this.finals.shift();
    this.events.onSegment(segment);
    if (!this.open) this.open = { speaker: participant.id, channel: e.channel, isMe: participant.isMe, segments: [] };
    this.open.segments.push(segment);
    this.armSilence();
  }

  private retract(e: TranscriptEvent): void {
    const text = e.text.trim();
    for (let i = this.finals.length - 1; i >= 0; i--) {
      const s = this.finals[i]!;
      if (s.channel === e.channel && s.text === text) {
        this.finals.splice(i, 1);
        if (this.open) this.open.segments = this.open.segments.filter((x) => x.seq !== s.seq);
        if (this.open && this.open.segments.length === 0) this.open = undefined;
        this.events.onRetract(s.seq);
        return;
      }
    }
  }

  private armSilence(): void {
    this.cancelSilence();
    this.silenceTimer = this.opts.clock.setTimeout(() => {
      this.silenceTimer = undefined;
      if (!this.open) return;
      if (this.speaking[this.open.channel]) return;
      this.closeTurn();
    }, this.turnGapMs);
  }

  private cancelSilence(): void {
    if (this.silenceTimer !== undefined) {
      this.opts.clock.clearTimeout(this.silenceTimer);
      this.silenceTimer = undefined;
    }
  }

  private closeTurn(): void {
    this.cancelSilence();
    const t = this.open;
    this.open = undefined;
    if (!t || t.segments.length === 0) return;
    const turn: Turn = {
      speaker: t.speaker,
      channel: t.channel,
      isMe: t.isMe,
      text: t.segments.map((s) => s.text).join(" "),
      segments: t.segments.map((s) => s.seq),
      start: t.segments[0]!.start,
      end: t.segments[t.segments.length - 1]!.end,
      endedAt: this.sessionNow,
    };
    this.events.onTurnEnd(turn);
  }

  private resolveParticipant(channel: Channel, tag?: string): Participant {
    let id: string;
    let isMe: boolean;
    let label: string;
    if (this.opts.meetingMode === "call") {
      // Two channels: the mic is you, system audio is them. Named remote speakers get their own id.
      isMe = channel === "mic";
      id = isMe ? "me" : tag ? `them:${tag}` : "them";
      label = isMe ? "Me" : tag ?? "Them";
    } else {
      const t = tag ?? "speaker_0";
      isMe = this.myTag !== undefined && t === this.myTag;
      id = `speaker:${t}`;
      label = isMe ? "Me" : `Speaker ${t.replace(/^speaker_/, "")}`;
    }
    let p = this.participants.get(id);
    if (!p) {
      p = { id, sessionId: this.opts.sessionId, owner: this.opts.owner, label, channel, isMe, speakerTag: tag };
      this.participants.set(id, p);
      this.events.onParticipant(p);
    }
    return p;
  }

  private emitSpeaking(): void {
    this.events.onSpeaking({ me: this.isMeSpeaking, them: this.isThemSpeaking });
  }
}
