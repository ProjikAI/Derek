import type { DiscoveryMap, SlotUpdate } from "./map.js";
import type {
  GapSignal,
  GapSignalType,
  MapSlot,
  Moment,
  Participant,
  PrepItem,
  QuestionType,
  Scores,
  Segment,
  Session,
  SlotDef,
  Suggestion,
  Template,
  Turn,
} from "./types.js";

/**
 * Swappable model interfaces. The engine depends only on these, so cloud models,
 * the offline heuristic models and (phase 4) local models are interchangeable.
 */

export interface ExtractionInput {
  template: Template;
  map: DiscoveryMap;
  turn: Turn;
  /** The few segments before the turn, for context. */
  context: Segment[];
  participants: Participant[];
}

export interface ExtractedSignal {
  type: GapSignalType;
  quote: string;
  dimensionId?: string;
  slotKey?: string;
}

export interface ExtractionResult {
  slotUpdates: Omit<SlotUpdate, "evidence">[];
  gapSignals: ExtractedSignal[];
}

export interface RequirementsInput {
  template: Template;
  /** The document's name, e.g. "Senior BA position description.pdf". */
  name?: string;
  text: string;
  max: number;
}

/** Turns a document such as a position description into things to find out in the meeting. */
export interface RequirementsModel {
  readonly name: string;
  extract(input: RequirementsInput, signal?: AbortSignal): Promise<SlotDef[]>;
}

/** Fast loop: reads a finished turn against the map. Budget: under 1 second. */
export interface ExtractionModel {
  readonly name: string;
  extract(input: ExtractionInput, signal?: AbortSignal): Promise<ExtractionResult>;
}

export interface QuestionInput {
  template: Template;
  map: DiscoveryMap;
  /** The last three minutes of transcript. */
  transcript: Segment[];
  participants: Participant[];
  /** Every question already shown, asked, dismissed, pinned or expired this session. */
  history: Pick<Suggestion, "text" | "state" | "dimensionId" | "slotKey">[];
  /** Recent gap signals not yet turned into a question. */
  signals: GapSignal[];
  prep: PrepItem[];
  /** Set by "Dig deeper": the topic to sharpen a question on. */
  focus?: { text: string; segments: number[] };
  /** Open questions carried over from an earlier meeting with this client. */
  carriedOver?: string[];
  maxCandidates: number;
}

export interface QuestionCandidate {
  text: string;
  type: QuestionType;
  dimensionId: string;
  slotKey: string;
  quote: string;
  triggerSegment?: number;
  scores: Scores;
}

/** Slow loop: proposes up to three scored candidates. Budget: under 3 seconds. */
export interface QuestionModel {
  readonly name: string;
  propose(input: QuestionInput, signal?: AbortSignal): Promise<QuestionCandidate[]>;
}

export interface BriefInput {
  session: Session;
  template: Template;
  map: MapSlot[];
  segments: Segment[];
  participants: Participant[];
  suggestions: Suggestion[];
  signals: GapSignal[];
  moments: Moment[];
  prep: PrepItem[];
}

export interface BriefContent {
  problemInTheirWords: { quote: string; segment?: number };
  confirmedFacts: { fact: string; segments: number[] }[];
  openQuestions: { question: string; whoShouldAnswer: string }[];
  assumptions: string[];
  risks: string[];
  engagementShape: string;
  followUpEmail: { subject: string; body: string };
}

/** Writes the discovery brief after the call. Budget: under 2 minutes. */
export interface BriefModel {
  readonly name: string;
  write(input: BriefInput, signal?: AbortSignal): Promise<BriefContent>;
}

/** Combined score used to rank candidates: value matters most, as the spec says. */
export function totalScore(s: Scores): number {
  return s.value * 0.5 + s.timeliness * 0.3 + s.askability * 0.2;
}
