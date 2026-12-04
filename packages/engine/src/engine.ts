import { buildBrief } from "./brief.js";
import { systemClock, type Clock } from "./clock.js";
import { admit, DEFAULT_GATE, wasAsked, type GateConfig } from "./gate.js";
import { HeuristicBriefWriter, HeuristicExtractor, HeuristicQuestioner, HeuristicRequirements } from "./heuristic.js";
import { DiscoveryMap, type DimensionCoverage } from "./map.js";
import { totalScore, type BriefModel, type ExtractionModel, type QuestionCandidate, type QuestionModel, type RequirementsModel } from "./models.js";
import { slugify } from "./templates.js";
import type { RecordKind, SessionStore } from "./store.js";
import { median, truncateWords, uid } from "./text.js";
import { TurnAssembler, type TranscriptEvent } from "./turns.js";
import type {
  Brief,
  Dimension,
  GapSignal,
  MapSlot,
  Moment,
  Participant,
  PrepItem,
  Segment,
  Session,
  SlotDef,
  Suggestion,
  SuggestionOrigin,
  Template,
  Turn,
} from "./types.js";

export interface EngineModels {
  extractor: ExtractionModel;
  questioner: QuestionModel;
  briefWriter?: BriefModel;
  /** Turns a document into things to find out, for templates whose documents are requirements. */
  requirements?: RequirementsModel;
}

export interface EngineOptions {
  session: Session;
  template: Template;
  models?: Partial<EngineModels>;
  /** Used when a primary model throws or times out. Defaults to the offline heuristic models. */
  fallbackModels?: Partial<EngineModels>;
  clock?: Clock;
  store?: SessionStore;
  gate?: Partial<GateConfig>;
  /** Slow loop runs on a gap signal, or at least this often while people are talking. */
  slowIntervalMs?: number;
  /** Transcript window the slow loop sees. */
  slowWindowMs?: number;
  turnGapMs?: number;
  prep?: PrepItem[];
  /** Open questions from earlier meetings with this client. */
  carriedOver?: string[];
  /** Questions asked or dismissed in earlier meetings with this client: never repeated. */
  priorHistory?: string[];
  /** Facts already answered in earlier meetings with this client, marked known from the start. */
  priorFacts?: { dimensionId: string; key: string; summary: string }[];
  /** In-person mode: the speaker tag that is you, if already known. */
  myTag?: string;
  log?: (msg: string, extra?: unknown) => void;
}

export interface SuggestionView {
  id: string;
  text: string;
  quote: string;
  type: string;
  dimensionId: string;
  dimensionName: string;
  origin: SuggestionOrigin;
}

export interface TranscriptLine {
  seq: number;
  speaker: string;
  isMe: boolean;
  text: string;
  start: number;
  marked: boolean;
}

export interface PanelState {
  sessionId: string;
  title: string;
  listening: boolean;
  paused: boolean;
  ended: boolean;
  mode: "live" | "before_you_leave";
  current?: SuggestionView;
  queue: SuggestionView[];
  pinned: SuggestionView[];
  beforeYouLeave: SuggestionView[];
  coverage: DimensionCoverage[];
  transcript: TranscriptLine[];
  speaking: { me: boolean; them: boolean };
  thinking: boolean;
  elapsedMs: number;
  remainingMs?: number;
  meetingMode: Session["meetingMode"];
  speakerTags: string[];
  stats: { shown: number; asked: number; dismissed: number; pinned: number; medianLatencyMs?: number };
  notice?: string;
}

export type PanelAction =
  | { type: "next" }
  | { type: "dismiss"; id?: string }
  | { type: "dig_deeper" }
  | { type: "pin"; id?: string }
  | { type: "mark_moment"; note?: string }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "set_my_tag"; tag: string };

export interface EngineEvent {
  type:
    | "turn"
    | "fast_loop"
    | "slow_loop"
    | "candidate_rejected"
    | "suggestion"
    | "suggestion_state"
    | "model_error";
  at: number;
  data: unknown;
}

/**
 * The question engine: two loops over one shared discovery map, plus a gate.
 *
 * - Fast loop: on every finished turn, a small model updates the map and reports gap signals.
 * - Slow loop: on a gap signal, or every 30 s, a stronger model proposes up to three questions.
 * - Gate: plain code decides what reaches the screen and when.
 *
 * Everything is plain data and callbacks, so the same code runs live in Electron's main process
 * and in the replay harness.
 */
export class QuestionEngine {
  readonly session: Session;
  readonly template: Template;
  readonly map: DiscoveryMap;
  private readonly clock: Clock;
  private readonly cfg: GateConfig;
  private readonly models: EngineModels;
  private readonly fallback: EngineModels;
  private readonly assembler: TurnAssembler;
  private readonly store?: SessionStore;
  private readonly log: (msg: string, extra?: unknown) => void;
  private readonly slowIntervalMs: number;
  private readonly slowWindowMs: number;

  private segments: Segment[] = [];
  private participants = new Map<string, Participant>();
  private signals: GapSignal[] = [];
  private suggestions: Suggestion[] = [];
  private moments: Moment[] = [];
  private turns: Turn[] = [];
  private prep: PrepItem[];
  private carriedOver: string[];
  private priorHistory: string[];

  private speaking = { me: false, them: false };
  private paused = false;
  private ended = false;
  private lastShownAt = -Infinity;
  private lastSlowAt = -Infinity;
  private transcriptSinceSlow = false;
  private fastChain: Promise<void> = Promise.resolve();
  private slowRunning: Promise<void> | undefined;
  private slowPending: { focus?: Turn; forceShow?: boolean } | undefined;
  private slowTimer: unknown;
  private leaveTimer: unknown;
  private lastTurnWasThem = false;
  private notice: string | undefined;
  private listeners = new Set<(s: PanelState) => void>();
  private eventListeners = new Set<(e: EngineEvent) => void>();
  private emitQueued = false;

  constructor(opts: EngineOptions) {
    this.session = opts.session;
    // A copy: requirements read from documents add an area to this meeting only.
    this.template = structuredClone(opts.template);
    this.clock = opts.clock ?? systemClock;
    this.cfg = { ...DEFAULT_GATE, ...opts.gate };
    this.store = opts.store;
    this.log = opts.log ?? (() => {});
    this.slowIntervalMs = opts.slowIntervalMs ?? 30_000;
    this.slowWindowMs = opts.slowWindowMs ?? 3 * 60_000;
    this.prep = opts.prep ?? [];
    this.carriedOver = opts.carriedOver ?? [];
    this.priorHistory = opts.priorHistory ?? [];
    this.fallback = {
      extractor: opts.fallbackModels?.extractor ?? new HeuristicExtractor(),
      questioner: opts.fallbackModels?.questioner ?? new HeuristicQuestioner(),
      briefWriter: opts.fallbackModels?.briefWriter ?? new HeuristicBriefWriter(),
      requirements: opts.fallbackModels?.requirements ?? new HeuristicRequirements(),
    };
    this.models = {
      extractor: opts.models?.extractor ?? this.fallback.extractor,
      questioner: opts.models?.questioner ?? this.fallback.questioner,
      briefWriter: opts.models?.briefWriter ?? this.fallback.briefWriter,
      requirements: opts.models?.requirements ?? this.fallback.requirements,
    };
    this.map = new DiscoveryMap(this.template, this.session.id, this.session.owner);
    this.assembler = new TurnAssembler(
      {
        sessionId: this.session.id,
        owner: this.session.owner,
        meetingMode: this.session.meetingMode,
        clock: this.clock,
        sessionStart: this.session.startedAt,
        turnGapMs: opts.turnGapMs,
        myTag: opts.myTag,
      },
      {
        onSegment: (s) => this.onSegment(s),
        onRetract: (seq) => this.onRetract(seq),
        onTurnEnd: (t) => this.onTurnEnd(t),
        onSpeaking: (s) => {
          this.speaking = s;
          this.emit();
        },
        onParticipant: (p) => {
          this.participants.set(p.id, p);
          this.persist("participant", p.id, p);
          this.emit();
        },
      },
    );
    this.persist("session", this.session.id, this.session);
    for (const p of this.prep) this.persist("prep_item", p.id, p);
    for (const f of opts.priorFacts ?? []) this.map.seedFromPrep(f.dimensionId, f.key, f.summary);
    for (const s of this.map.all()) if (s.fromPrep) this.persistSlot(s);
    this.scheduleSlowTick();
    this.scheduleLeaveSwitch();
  }

  // ---------------- public API ----------------

  /**
   * Read the prep pack before the call so known facts are marked answered and never asked.
   * Runs the fast-loop model over each prep item as if the client had said it.
   */
  async prepare(): Promise<void> {
    const asRequirements = this.template.documents === "requirements";
    if (asRequirements) {
      for (const item of this.prep.filter((p) => p.kind === "document")) await this.addRequirements(item);
    }
    const chunks = this.prep
      .filter((item) => !(asRequirements && item.kind === "document"))
      .flatMap((item) => prepChunks(item.text).map((text) => ({ item, text })));
    let next = 0;
    const work = async () => {
      while (next < chunks.length && !this.ended) {
        const { item, text } = chunks[next++]!;
        const turn: Turn = { speaker: "prep", channel: "system", isMe: false, text, segments: [], start: 0, end: 0, endedAt: 0 };
        const result = await this.withFallback("extractor", (m) =>
          m.extract({ template: this.template, map: this.map, turn, context: [], participants: [] }),
        );
        for (const u of result?.slotUpdates ?? []) {
          // Only fill gaps: what was said in this meeting, or an earlier read, wins.
          if (u.status === "answered" && !this.map.isAnswered(u.dimensionId, u.slotKey)) this.map.seedFromPrep(u.dimensionId, u.slotKey, u.summary);
        }
        this.log("prep read", { item: item.name ?? item.kind });
        this.emit();
      }
    };
    await Promise.all([work(), work(), work()]);
    for (const s of this.map.all()) if (s.fromPrep) this.persistSlot(s);
    this.emit();
  }

  /** Read a document such as a position description into a new area of things to find out. */
  private async addRequirements(item: PrepItem): Promise<void> {
    const input = { template: this.template, name: item.name, text: item.text, max: 12 };
    let reqs: SlotDef[] = [];
    try {
      reqs = await this.models.requirements!.extract(input);
    } catch (err) {
      this.event("model_error", { model: this.models.requirements!.name, error: String(err) });
      this.log("reading requirements failed; using the offline reader", err);
      reqs = await this.fallback.requirements!.extract(input).catch(() => []);
    }
    if (!reqs.length || this.ended) return;
    const base = slugify(`req ${(item.name ?? "document").replace(/\.[a-z0-9]+$/i, "")}`) || "req";
    let id = base;
    for (let n = 2; this.template.dimensions.some((d) => d.id === id); n++) id = `${base}_${n}`;
    const used = new Set<string>();
    const slots = reqs.map((r, i) => {
      let key = slugify(r.label).slice(0, 40) || `req_${i + 1}`;
      while (used.has(key)) key = `${key}_${i + 1}`;
      used.add(key);
      return { ...r, key };
    });
    const dim: Dimension = {
      id,
      name: `From ${(item.name ?? "the document").replace(/\.[a-z0-9]+$/i, "")}`,
      mustKnow: "Evidence from their own experience for each requirement in the document",
      exampleQuestion: slots[0]?.question ?? "Can you give me an example of that from your own work?",
      weight: 5,
      slots,
    };
    this.template.dimensions.unshift(dim);
    this.map.addDimension(dim);
    this.log("requirements read", { item: item.name, count: slots.length });
    this.emit();
  }

  ingest(e: TranscriptEvent): void {
    if (this.paused || this.ended) return;
    this.assembler.ingest(e);
  }

  action(a: PanelAction): void {
    switch (a.type) {
      case "next":
        return this.next();
      case "dismiss":
        return this.resolve(a.id, "dismissed");
      case "pin":
        return this.resolve(a.id, "pinned");
      case "dig_deeper":
        return this.digDeeper();
      case "mark_moment":
        return this.markMoment(a.note);
      case "pause":
        this.paused = true;
        this.assembler.flush();
        this.speaking = { me: false, them: false };
        return this.emit();
      case "resume":
        this.paused = false;
        return this.emit();
      case "set_my_tag":
        this.assembler.setMyTag(a.tag);
        return this.emit();
    }
  }

  get isPaused(): boolean {
    return this.paused;
  }

  subscribe(fn: (s: PanelState) => void): () => void {
    this.listeners.add(fn);
    fn(this.getState());
    return () => this.listeners.delete(fn);
  }

  onEvent(fn: (e: EngineEvent) => void): () => void {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

  /** Wait until both loops are idle. Used by replay and tests. */
  async idle(): Promise<void> {
    for (let i = 0; i < 20; i++) {
      await this.fastChain;
      if (this.slowRunning) await this.slowRunning;
      await Promise.resolve();
      if (!this.slowRunning && !this.slowPending) {
        const before = this.fastChain;
        await before;
        if (before === this.fastChain && !this.slowRunning) return;
      }
    }
  }

  /** End the meeting: close the open turn, stop timers, wait for loops. */
  async end(): Promise<void> {
    this.assembler.flush();
    await this.idle();
    this.ended = true;
    this.clock.clearTimeout(this.slowTimer);
    this.clock.clearTimeout(this.leaveTimer);
    this.session.endedAt = this.clock.now();
    this.persist("session", this.session.id, this.session);
    this.emit();
  }

  async generateBrief(signal?: AbortSignal): Promise<Brief> {
    const input = {
      session: this.session,
      template: this.template,
      map: this.map.snapshot(),
      segments: this.segments,
      participants: [...this.participants.values()],
      suggestions: this.suggestions,
      signals: this.signals,
      moments: this.moments,
      prep: this.prep,
    };
    let content;
    try {
      content = await this.models.briefWriter!.write(input, signal);
    } catch (err) {
      this.log("brief model failed, using offline brief", err);
      this.event("model_error", { model: "brief", error: String(err) });
      content = await this.fallback.briefWriter!.write(input, signal);
    }
    const brief = buildBrief(content, {
      session: this.session,
      segments: this.segments,
      participants: [...this.participants.values()],
      generatedAt: this.clock.now(),
      templateName: this.template.name,
      template: this.template,
      map: this.map.snapshot(),
    });
    this.persist("brief", this.session.id, brief);
    return brief;
  }

  getState(): PanelState {
    const now = this.clock.now();
    const view = (s: Suggestion): SuggestionView => ({
      id: s.id,
      text: s.text,
      quote: s.quote,
      type: s.type,
      dimensionId: s.dimensionId,
      dimensionName: this.template.dimensions.find((d) => d.id === s.dimensionId)?.name ?? s.dimensionId,
      origin: s.origin,
    });
    const current = this.suggestions.find((s) => s.state === "shown");
    const queue = this.queued().slice(0, this.cfg.maxQueue);
    const pinned = this.suggestions.filter((s) => s.state === "pinned");
    const marked = new Set(this.moments.map((m) => m.segment));
    const names = new Map([...this.participants.values()].map((p) => [p.id, p.isMe ? "Me" : p.label]));
    const latencies = this.suggestions
      .filter((s) => s.shownAt !== undefined && s.triggerTurnEndedAt !== undefined && s.origin === "auto")
      .map((s) => s.shownAt! - this.session.startedAt - s.triggerTurnEndedAt!);
    const mode = this.inLastMinutes(now) ? "before_you_leave" : "live";
    return {
      sessionId: this.session.id,
      title: this.session.title,
      listening: !this.paused && !this.ended,
      paused: this.paused,
      ended: this.ended,
      mode,
      current: current ? view(current) : undefined,
      queue: queue.map(view),
      pinned: pinned.map(view),
      beforeYouLeave: mode === "before_you_leave" || this.ended ? this.beforeYouLeave().map(view) : [],
      coverage: this.map.coverage(),
      transcript: this.segments.slice(-40).map((s) => ({
        seq: s.seq,
        speaker: names.get(s.speaker) ?? (s.isMe ? "Me" : "Them"),
        isMe: s.isMe,
        text: s.text,
        start: s.start,
        marked: marked.has(s.seq),
      })),
      speaking: { ...this.speaking },
      thinking: !!this.slowRunning,
      elapsedMs: now - this.session.startedAt,
      remainingMs: this.session.scheduledEnd !== undefined ? this.session.scheduledEnd - now : undefined,
      meetingMode: this.session.meetingMode,
      speakerTags: [...new Set([...this.participants.values()].map((p) => p.speakerTag).filter((t): t is string => !!t))],
      stats: {
        shown: this.suggestions.filter((s) => s.shownAt !== undefined).length,
        asked: this.suggestions.filter((s) => s.state === "asked").length,
        dismissed: this.suggestions.filter((s) => s.state === "dismissed").length,
        pinned: pinned.length,
        medianLatencyMs: median(latencies),
      },
      notice: this.notice,
    };
  }

  // Record accessors for the brief, replay and export.
  getMap(): MapSlot[] {
    return this.map.snapshot();
  }
  getSegments(): Segment[] {
    return [...this.segments];
  }
  getSuggestions(): Suggestion[] {
    return this.suggestions.map((s) => ({ ...s }));
  }
  getSignals(): GapSignal[] {
    return [...this.signals];
  }
  getParticipants(): Participant[] {
    return [...this.participants.values()];
  }
  getMoments(): Moment[] {
    return [...this.moments];
  }
  getTurns(): Turn[] {
    return [...this.turns];
  }

  // ---------------- transcript handling ----------------

  private onSegment(s: Segment): void {
    this.segments.push(s);
    this.transcriptSinceSlow = true;
    this.persist("segment", `${s.sessionId}:${s.seq}`, s);
    this.emit();
  }

  private onRetract(seq: number): void {
    this.segments = this.segments.filter((s) => s.seq !== seq);
    this.emit();
  }

  private onTurnEnd(turn: Turn): void {
    this.turns.push(turn);
    this.lastTurnWasThem = !turn.isMe;
    this.event("turn", turn);
    if (turn.isMe) this.detectAsked(turn);
    else this.expireStale();
    this.fastChain = this.fastChain.then(() => this.fastLoop(turn)).catch((err) => this.log("fast loop error", err));
    // Show a waiting question right away when they finish; don't wait for the models.
    if (!turn.isMe) this.tryShow();
    this.emit();
  }

  // ---------------- fast loop ----------------

  private async fastLoop(turn: Turn): Promise<void> {
    const started = this.clock.now();
    const context = this.segments.filter((s) => s.seq < (turn.segments[0] ?? 0)).slice(-6);
    const result = await this.withFallback("extractor", (m) =>
      m.extract({ template: this.template, map: this.map, turn, context, participants: [...this.participants.values()] }),
    );
    if (!result) return;
    const now = this.clock.now();
    // In-person speaker attribution is less certain, so its evidence counts for less.
    const scale = this.session.meetingMode === "in_person" ? 0.7 : 1;
    for (const u of result.slotUpdates) {
      const slot = this.map.apply({ ...u, evidence: turn.segments }, now, scale);
      if (slot) this.persistSlot(slot);
    }
    const fresh: GapSignal[] = [];
    if (!turn.isMe) {
      for (const g of result.gapSignals) {
        const dup = this.signals.some((s) => s.type === g.type && s.quote.toLowerCase() === g.quote.toLowerCase());
        if (dup) continue;
        const seg = this.findSegmentForQuote(turn, g.quote);
        const signal: GapSignal = {
          id: uid("sig_"),
          sessionId: this.session.id,
          owner: this.session.owner,
          type: g.type,
          segment: seg,
          quote: g.quote,
          detectedAt: now,
          dimensionId: g.dimensionId,
          slotKey: g.slotKey,
        };
        this.signals.push(signal);
        fresh.push(signal);
        this.persist("gap_signal", signal.id, signal);
      }
    }
    this.event("fast_loop", { ms: this.clock.now() - started, updates: result.slotUpdates.length, signals: fresh.length });
    this.applyAnswered();
    if (fresh.length > 0 || (!turn.isMe && this.clock.now() - this.lastSlowAt >= this.slowIntervalMs)) {
      this.triggerSlow({});
    }
    this.emit();
  }

  private findSegmentForQuote(turn: Turn, quote: string): number {
    const q = quote.toLowerCase().slice(0, 30);
    for (const seq of turn.segments) {
      const s = this.segments.find((x) => x.seq === seq);
      if (s && s.text.toLowerCase().includes(q)) return seq;
    }
    return turn.segments[turn.segments.length - 1] ?? 0;
  }

  /** Questions whose slot is now answered: asked ones are resolved, waiting ones are dropped. */
  private applyAnswered(): void {
    for (const s of this.suggestions) {
      if (!this.map.isAnswered(s.dimensionId, s.slotKey)) continue;
      if (s.state === "asked" && !s.answered) {
        s.answered = true;
        this.persistSuggestion(s);
      } else if (s.state === "queued" || s.state === "shown") {
        this.setState(s, "expired");
      } else if (s.state === "pinned" && !s.answered) {
        s.answered = true;
        this.persistSuggestion(s);
      }
    }
  }

  // ---------------- slow loop ----------------

  private scheduleSlowTick(): void {
    this.slowTimer = this.clock.setTimeout(() => {
      if (!this.paused && !this.ended && this.transcriptSinceSlow && this.clock.now() - this.lastSlowAt >= this.slowIntervalMs) {
        this.triggerSlow({});
      }
      if (!this.ended) this.scheduleSlowTick();
    }, this.slowIntervalMs);
  }

  private triggerSlow(req: { focus?: Turn; forceShow?: boolean }): void {
    if (this.slowRunning) {
      // Keep the most demanding request: a Dig deeper focus wins over a routine refresh.
      this.slowPending = req.focus || !this.slowPending ? req : this.slowPending;
      return;
    }
    this.slowRunning = this.slowLoop(req)
      .catch((err) => this.log("slow loop error", err))
      .finally(() => {
        this.slowRunning = undefined;
        const pending = this.slowPending;
        this.slowPending = undefined;
        this.emit();
        if (pending && !this.ended) this.triggerSlow(pending);
      });
    this.emit();
  }

  private async slowLoop(req: { focus?: Turn; forceShow?: boolean }): Promise<void> {
    const started = this.clock.now();
    this.lastSlowAt = started;
    this.transcriptSinceSlow = false;
    const triggerTurn = req.focus ?? [...this.turns].reverse().find((t) => !t.isMe);
    const windowStart = started - this.session.startedAt - this.slowWindowMs;
    const transcript = this.segments.filter((s) => s.end >= windowStart);
    const open = this.signals.filter((s) => !s.addressed).slice(-8);
    const candidates = await this.withFallback("questioner", (m) =>
      m.propose({
        template: this.template,
        map: this.map,
        transcript,
        participants: [...this.participants.values()],
        history: this.suggestions.filter((s) => s.state !== "queued").map((s) => ({ text: s.text, state: s.state, dimensionId: s.dimensionId, slotKey: s.slotKey })),
        signals: open,
        prep: this.prep,
        focus: req.focus ? { text: req.focus.text, segments: req.focus.segments } : undefined,
        carriedOver: this.carriedOver,
        maxCandidates: req.focus ? 2 : 3,
      }),
    );
    const ms = this.clock.now() - started;
    this.event("slow_loop", { ms, candidates: candidates?.length ?? 0, focus: !!req.focus });
    if (!candidates || this.ended) return;
    const origin: SuggestionOrigin = req.focus ? "dig_deeper" : "auto";
    let firstAdded: Suggestion | undefined;
    for (const c of candidates) {
      const added = this.addCandidate(c, origin, triggerTurn);
      if (added && !firstAdded) firstAdded = added;
    }
    for (const s of open) {
      if (candidates.some((c) => c.triggerSegment === s.segment || c.quote === s.quote)) s.addressed = true;
    }
    this.trimQueue();
    if (req.forceShow && firstAdded) {
      this.show(firstAdded, true);
    } else {
      this.tryShow();
    }
  }

  private addCandidate(c: QuestionCandidate, origin: SuggestionOrigin, trigger?: Turn): Suggestion | undefined {
    const history = this.suggestions.filter((s) => s.state !== "expired" || s.shownAt !== undefined);
    const verdict = admit(c, this.map, history, this.cfg, this.priorHistory);
    if (!verdict.ok) {
      this.event("candidate_rejected", { text: c.text, reason: verdict.reason, detail: verdict.detail });
      return undefined;
    }
    const triggerSeq = c.triggerSegment ?? trigger?.segments[trigger.segments.length - 1] ?? 0;
    const triggerTurn = this.turns.find((t) => t.segments.includes(triggerSeq)) ?? trigger;
    const s: Suggestion = {
      id: uid("sug_"),
      sessionId: this.session.id,
      owner: this.session.owner,
      text: verdict.text,
      type: c.type,
      dimensionId: c.dimensionId,
      slotKey: c.slotKey,
      triggerSegment: triggerSeq,
      quote: truncateWords(c.quote, 14),
      scores: c.scores,
      state: "queued",
      origin,
      createdAt: this.clock.now(),
      triggerTurnEndedAt: triggerTurn?.endedAt,
    };
    // Arrived after the topic moved on: expire unseen rather than show late.
    if (origin === "auto" && this.theirTurnsSince(triggerTurn) >= this.cfg.expireAfterTheirTurns) {
      s.state = "expired";
      s.resolvedAt = s.createdAt;
    }
    this.suggestions.push(s);
    this.persistSuggestion(s);
    this.event("suggestion", s);
    return s.state === "queued" ? s : undefined;
  }

  private theirTurnsSince(turn: Turn | undefined): number {
    if (!turn) return 0;
    return this.turns.filter((t) => !t.isMe && t.endedAt > turn.endedAt).length;
  }

  private queued(): Suggestion[] {
    return this.suggestions
      .filter((s) => s.state === "queued")
      .sort((a, b) => {
        // Dig deeper results first, then by score, newest first on ties.
        const o = Number(b.origin === "dig_deeper") - Number(a.origin === "dig_deeper");
        return o || totalScore(b.scores) - totalScore(a.scores) || b.createdAt - a.createdAt;
      });
  }

  /** Keep at most `maxQueue` waiting; drop the rest. */
  private trimQueue(): void {
    const q = this.queued();
    for (const s of q.slice(this.cfg.maxQueue)) this.setState(s, "expired");
  }

  private expireStale(): void {
    const now = this.clock.now();
    const sessionNow = now - this.session.startedAt;
    for (const s of this.suggestions) {
      if (s.state === "queued") {
        const trig = this.turns.find((t) => t.segments.includes(s.triggerSegment));
        const moved = trig ? this.turns.filter((t) => !t.isMe && t.endedAt > trig.endedAt).length : 0;
        if (moved >= this.cfg.expireAfterTheirTurns || now - s.createdAt > this.cfg.expireAfterMs) this.setState(s, "expired");
      } else if (s.state === "shown" && s.shownAt !== undefined) {
        // An unasked question gives way once the conversation has clearly moved on.
        const shownAt = s.shownAt - this.session.startedAt;
        const theirTurns = this.turns.filter((t) => !t.isMe && t.endedAt > shownAt).length;
        if (theirTurns >= this.cfg.expireShownAfterTheirTurns || sessionNow - shownAt > this.cfg.staleShownMs) this.setState(s, "expired");
      }
    }
  }

  // ---------------- gate: showing questions ----------------

  /** Show the best waiting question if the rules allow: their turn just ended, nobody is talking, rate limit met. */
  private tryShow(): void {
    if (this.paused || this.ended) return;
    if (this.suggestions.some((s) => s.state === "shown")) return;
    if (!this.lastTurnWasThem) return;
    if (this.speaking.me || this.speaking.them) return;
    if (this.clock.now() - this.lastShownAt < this.cfg.minIntervalMs) return;
    const next = this.queued()[0];
    if (next) this.show(next, false);
  }

  private show(s: Suggestion, forced: boolean): void {
    for (const cur of this.suggestions) if (cur.state === "shown" && cur.id !== s.id) this.setState(cur, "expired");
    s.state = "shown";
    s.shownAt = this.clock.now();
    this.lastShownAt = s.shownAt;
    this.persistSuggestion(s);
    this.event("suggestion_state", { id: s.id, state: "shown", forced });
    this.emit();
  }

  private next(): void {
    const cur = this.suggestions.find((s) => s.state === "shown");
    const q = this.queued();
    if (cur) this.setState(cur, "expired");
    const nxt = q[0];
    if (nxt) {
      this.show(nxt, true);
    } else {
      this.triggerSlow({ forceShow: true });
    }
    this.emit();
  }

  private resolve(id: string | undefined, state: "dismissed" | "pinned"): void {
    const s = id ? this.suggestions.find((x) => x.id === id) : this.suggestions.find((x) => x.state === "shown");
    if (!s) return;
    if (state === "pinned" && s.state === "pinned") {
      // Pin on a pinned item un-pins it back to the queue.
      this.setState(s, "queued");
      return this.emit();
    }
    this.setState(s, state);
    this.emit();
  }

  private digDeeper(): void {
    const focus = [...this.turns].reverse().find((t) => !t.isMe) ?? this.turns[this.turns.length - 1];
    if (!focus) return;
    this.notice = "Looking for a sharper question…";
    this.triggerSlow({ focus, forceShow: true });
    this.emit();
    this.notice = undefined;
  }

  private markMoment(note?: string): void {
    const seg = this.segments[this.segments.length - 1];
    if (!seg) return;
    const m: Moment = { id: uid("mom_"), sessionId: this.session.id, owner: this.session.owner, segment: seg.seq, note, at: this.clock.now() };
    this.moments.push(m);
    this.persist("moment", m.id, m);
    this.emit();
  }

  private detectAsked(myTurn: Turn): void {
    for (const s of this.suggestions) {
      if (s.state !== "shown" && s.state !== "queued" && s.state !== "pinned") continue;
      if (wasAsked(myTurn.text, s.text, this.cfg)) this.setState(s, "asked");
    }
  }

  private setState(s: Suggestion, state: Suggestion["state"]): void {
    if (s.state === state) return;
    s.state = state;
    if (state === "queued") s.resolvedAt = undefined;
    else if (state !== "shown") s.resolvedAt = this.clock.now();
    if (state === "asked" && this.map.isAnswered(s.dimensionId, s.slotKey)) s.answered = true;
    this.persistSuggestion(s);
    this.event("suggestion_state", { id: s.id, state });
  }

  // ---------------- before you leave ----------------

  private inLastMinutes(now: number): boolean {
    return this.session.scheduledEnd !== undefined && now >= this.session.scheduledEnd - this.cfg.lastMinutesMs;
  }

  private scheduleLeaveSwitch(): void {
    if (this.session.scheduledEnd === undefined) return;
    const at = this.session.scheduledEnd - this.cfg.lastMinutesMs - this.clock.now();
    if (at > 0) this.leaveTimer = this.clock.setTimeout(() => this.emit(), at);
  }

  /** The highest-value items still open: pinned questions, carried-over questions, then the biggest gaps. */
  private beforeYouLeave(): Suggestion[] {
    const out: Suggestion[] = this.suggestions.filter((s) => s.state === "pinned" && !s.answered);
    const seen = new Set(out.map((s) => s.text.toLowerCase()));
    const add = (text: string, dimensionId: string, slotKey: string, origin: SuggestionOrigin, quote = "") => {
      if (seen.has(text.toLowerCase()) || out.length >= 3) return;
      seen.add(text.toLowerCase());
      out.push({
        id: `gap:${dimensionId}/${slotKey}:${out.length}`,
        sessionId: this.session.id,
        owner: this.session.owner,
        text,
        type: "clarify",
        dimensionId,
        slotKey,
        triggerSegment: 0,
        quote,
        scores: { value: 5, timeliness: 3, askability: 5 },
        state: "queued",
        origin,
        createdAt: this.clock.now(),
      });
    };
    for (const q of this.carriedOver) add(q, "next_step", "next_action", "carried_over", "From the last meeting");
    for (const g of this.map.biggestGaps(8)) {
      const def = g.dimension.slots.find((x) => x.key === g.slot.key);
      if (def?.question) add(def.question, g.dimension.id, g.slot.key, "before_you_leave", `${g.dimension.name}: ${g.slot.status}`);
    }
    return out.slice(0, 3);
  }

  // ---------------- plumbing ----------------

  private async withFallback<K extends "extractor" | "questioner", R>(
    kind: K,
    fn: (m: EngineModels[K]) => Promise<R>,
  ): Promise<R | undefined> {
    const primary = this.models[kind];
    try {
      return await fn(primary);
    } catch (err) {
      const fb = this.fallback[kind];
      this.event("model_error", { model: primary.name, error: String(err) });
      this.log(`${kind} ${primary.name} failed; falling back to ${fb.name}`, err);
      if (fb === primary) return undefined;
      this.notice = "Model unavailable, using offline model";
      try {
        return await fn(fb);
      } catch (err2) {
        this.log(`${kind} fallback failed`, err2);
        return undefined;
      }
    }
  }

  private persist<T>(kind: RecordKind, id: string, data: T): void {
    if (!this.store) return;
    try {
      const r = this.store.put(kind, id, this.session.id, this.session.owner, data);
      if (r instanceof Promise) r.catch((err) => this.log(`store.put ${kind} failed`, err));
    } catch (err) {
      this.log(`store.put ${kind} failed`, err);
    }
  }

  private persistSlot(s: MapSlot): void {
    this.persist("map_slot", `${s.sessionId}:${s.dimensionId}/${s.key}`, s);
  }

  private persistSuggestion(s: Suggestion): void {
    this.persist("suggestion", s.id, s);
  }

  private event(type: EngineEvent["type"], data: unknown): void {
    const e = { type, at: this.clock.now(), data };
    for (const fn of this.eventListeners) fn(e);
  }

  /** Coalesce state pushes into one per microtask. */
  private emit(): void {
    if (this.emitQueued || this.listeners.size === 0) return;
    this.emitQueued = true;
    queueMicrotask(() => {
      this.emitQueued = false;
      const s = this.getState();
      for (const fn of this.listeners) fn(s);
    });
  }
}

/** Convenience: a new session record with sensible defaults. */
export function newSession(p: Partial<Session> & { title: string }, now = Date.now()): Session {
  return {
    id: p.id ?? uid("ses_"),
    owner: p.owner ?? "local",
    title: p.title,
    calendarEventId: p.calendarEventId,
    templateId: p.templateId ?? "technical",
    startedAt: p.startedAt ?? now,
    endedAt: p.endedAt,
    scheduledEnd: p.scheduledEnd,
    consent: p.consent,
    mode: p.mode ?? "cloud",
    meetingMode: p.meetingMode ?? "call",
    client: p.client,
    keepAudio: p.keepAudio ?? false,
  };
}

/** Split prep text into extractor-sized pieces on paragraph breaks, capped so a huge file stays cheap. */
export function prepChunks(text: string, size = 6000, maxChunks = 12): string[] {
  const out: string[] = [];
  let cur = "";
  for (const para of text.replace(/\r\n/g, "\n").split(/\n\s*\n/)) {
    const p = para.trim();
    if (!p) continue;
    if (cur && cur.length + p.length + 2 > size) {
      out.push(cur);
      cur = "";
    }
    if (p.length > size) {
      for (let i = 0; i < p.length; i += size) out.push(p.slice(i, i + size));
    } else cur = cur ? `${cur}\n\n${p}` : p;
    if (out.length >= maxChunks) break;
  }
  if (cur && out.length < maxChunks) out.push(cur);
  return out.slice(0, maxChunks);
}
