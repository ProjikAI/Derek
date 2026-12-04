/**
 * Record types for the Live Meeting Question Prompter.
 *
 * Every persisted record carries an `owner` so the tool can later serve a team
 * or a commercial release without a migration (spec: "an owner field on every record").
 */

export type Channel = "mic" | "system";

/** Where models and transcription run for a session. */
export type ProcessingMode = "cloud" | "local";

/** Video call (two channels) or in-person (one mic, numbered speakers). */
export type MeetingMode = "call" | "in_person";

export type SlotStatus = "untouched" | "mentioned" | "answered" | "contradicted";

export const GAP_SIGNAL_TYPES = [
  "undefined_term",
  "unquantified_claim",
  "solution_before_problem",
  "no_owner",
  "contradiction",
  "unsourced_constraint",
] as const;
export type GapSignalType = (typeof GAP_SIGNAL_TYPES)[number];

export const QUESTION_TYPES = [
  "clarify",
  "quantify",
  "why_now",
  "boundary",
  "evidence",
  "decision_maker",
  "what_was_tried",
  "cost_of_inaction",
  "commitment",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export type SuggestionState = "queued" | "shown" | "asked" | "dismissed" | "pinned" | "expired";

export type Verdict = "useful" | "obvious" | "wrong" | "late";

export interface Owned {
  owner: string;
}

export interface Session extends Owned {
  id: string;
  title: string;
  calendarEventId?: string;
  templateId: string;
  /** Epoch ms. */
  startedAt: number;
  endedAt?: number;
  /** Epoch ms of the scheduled end, drives the "before you leave" mode. */
  scheduledEnd?: number;
  /** Optional free-text note on what was disclosed to the other party. */
  consent?: string;
  mode: ProcessingMode;
  meetingMode: MeetingMode;
  /** Client name, used for per-client memory and the local-only flag. */
  client?: string;
  /** Keep audio for this session. Off by default: audio is streamed and discarded. */
  keepAudio?: boolean;
}

export interface Participant extends Owned {
  id: string;
  sessionId: string;
  label: string;
  channel: Channel;
  /** Speaker tag from live speaker identification (in-person mode). */
  speakerTag?: string;
  isMe: boolean;
}

export interface Segment extends Owned {
  sessionId: string;
  seq: number;
  /** Participant id. */
  speaker: string;
  channel: Channel;
  isMe: boolean;
  /** Ms since session start. */
  start: number;
  end: number;
  text: string;
  isFinal: boolean;
}

export interface SlotDef {
  key: string;
  label: string;
  /** What "answered" looks like, for the models. */
  hint: string;
  /** Lower-case cue words used by the offline extractor. */
  cues?: string[];
  /** A question that would fill this slot, used for "before you leave". */
  question?: string;
}

export interface Dimension {
  id: string;
  name: string;
  mustKnow: string;
  exampleQuestion: string;
  /** 1 (nice to know) to 5 (cannot write a statement of work without it). */
  weight: number;
  slots: SlotDef[];
}

export interface Template extends Owned {
  id: string;
  name: string;
  description: string;
  dimensions: Dimension[];
  /** Phrasing and emphasis notes passed to the question model. */
  promptHints: string[];
  /**
   * What documents attached before a meeting are. "facts" (the default): background, such as a
   * client's brief, whose facts count as already known. "requirements": a checklist, such as a
   * position description, whose requirements become things to find out in the meeting.
   */
  documents?: "facts" | "requirements";
  /** Wording of the brief, for meetings that are not scoping calls (e.g. interviews). */
  brief?: BriefWording;
}

export interface BriefWording {
  /** Default "Discovery brief". */
  title?: string;
  /** Default "The problem in their words". */
  quoteHeading?: string;
  /** Default "Suggested shape for the engagement". */
  nextHeading?: string;
  /** "questions" (default): the follow-up email asks the open questions. "thanks": a short thank-you. */
  followUp?: "questions" | "thanks";
}

export interface MapSlot extends Owned {
  sessionId: string;
  dimensionId: string;
  key: string;
  status: SlotStatus;
  summary: string;
  /** 0..1 */
  confidence: number;
  /** Segment sequence numbers that support the slot. */
  evidence: number[];
  /** Known before the call from the prep pack. */
  fromPrep?: boolean;
  updatedAt: number;
}

export interface GapSignal extends Owned {
  id: string;
  sessionId: string;
  type: GapSignalType;
  segment: number;
  quote: string;
  detectedAt: number;
  /** The slot the gap belongs to, when the extractor can tell. */
  dimensionId?: string;
  slotKey?: string;
  /** Set once a suggestion has been made from this signal. */
  addressed?: boolean;
}

export interface Scores {
  /** Would the answer change scope, price or feasibility? 1..5 */
  value: number;
  /** Is it about what is being discussed right now? 1..5 */
  timeliness: number;
  /** Can it be asked naturally in one breath? 1..5 */
  askability: number;
}

export type SuggestionOrigin = "auto" | "dig_deeper" | "before_you_leave" | "carried_over";

export interface Suggestion extends Owned {
  id: string;
  sessionId: string;
  text: string;
  type: QuestionType;
  dimensionId: string;
  slotKey: string;
  /** Segment seq whose turn exposed the gap. */
  triggerSegment: number;
  /** The words that triggered it, shown under the question. */
  quote: string;
  scores: Scores;
  state: SuggestionState;
  origin: SuggestionOrigin;
  createdAt: number;
  /** Session ms when the triggering turn ended, for latency measurement. */
  triggerTurnEndedAt?: number;
  shownAt?: number;
  resolvedAt?: number;
  /** Set when the slot it targets was answered after it was asked. */
  answered?: boolean;
}

export type PrepKind = "email" | "note" | "url" | "file" | "document" | "earlier_meeting";

export interface PrepItem extends Owned {
  id: string;
  sessionId: string;
  kind: PrepKind;
  /** File name or title shown to the user and the model. */
  name?: string;
  text: string;
}

export interface Brief extends Owned {
  sessionId: string;
  markdown: string;
  followUpEmail: string;
  generatedAt: number;
}

export interface Rating extends Owned {
  id: string;
  sessionId: string;
  suggestion: string;
  verdict: Verdict;
  note?: string;
}

/** A flagged transcript line ("Mark moment"). */
export interface Moment extends Owned {
  id: string;
  sessionId: string;
  segment: number;
  note?: string;
  at: number;
}

/** A finished turn: consecutive final segments by one speaker. */
export interface Turn {
  speaker: string;
  channel: Channel;
  isMe: boolean;
  text: string;
  segments: number[];
  start: number;
  end: number;
  /** Session ms when the engine decided the turn was over. */
  endedAt: number;
}
