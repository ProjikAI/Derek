import type { DiscoveryMap } from "./map.js";
import { totalScore, type QuestionCandidate } from "./models.js";
import { checkStyle } from "./style.js";
import { jaccard, overlap } from "./text.js";
import type { Suggestion } from "./types.js";

/**
 * The gate is plain code, not a model: it alone decides what reaches the screen.
 */
export interface GateConfig {
  /** At most one new question per this interval, unless you ask for one. */
  minIntervalMs: number;
  /** Questions waiting behind the one on screen. */
  maxQueue: number;
  /** A queued question expires once this many of their turns have ended since its trigger. */
  expireAfterTheirTurns: number;
  /** A queued question expires after this long regardless. */
  expireAfterMs: number;
  /** A question left on screen this long, unasked, gives way to a fresher one. */
  staleShownMs: number;
  /** A question on screen, unasked, expires once this many of their turns have ended since it appeared. */
  expireShownAfterTheirTurns: number;
  /** Candidates scoring below this never queue. */
  minScore: number;
  /** Similarity above which a candidate counts as a repeat. */
  repeatSimilarity: number;
  /** Similarity to a dismissed question above which a candidate is blocked. */
  dismissedSimilarity: number;
  /** Overlap between your words and a question above which it counts as asked. */
  askedOverlap: number;
  /** "Before you leave" starts this long before the scheduled end. */
  lastMinutesMs: number;
}

export const DEFAULT_GATE: GateConfig = {
  minIntervalMs: 45_000,
  maxQueue: 2,
  expireAfterTheirTurns: 2,
  expireAfterMs: 120_000,
  staleShownMs: 90_000,
  expireShownAfterTheirTurns: 3,
  minScore: 2.4,
  repeatSimilarity: 0.6,
  dismissedSimilarity: 0.5,
  askedOverlap: 0.6,
  lastMinutesMs: 10 * 60_000,
};

export type Rejection =
  | "style"
  | "unknown_slot"
  | "slot_answered"
  | "repeat"
  | "dismissed"
  | "low_score";

export interface AdmitResult {
  ok: boolean;
  text: string;
  reason?: Rejection;
  detail?: string;
}

/** Decide whether a candidate may enter the queue. */
export function admit(
  c: QuestionCandidate,
  map: DiscoveryMap,
  history: Pick<Suggestion, "text" | "state">[],
  cfg: GateConfig,
  priorHistory: string[] = [],
): AdmitResult {
  const style = checkStyle(c.text);
  if (!style.ok) return { ok: false, text: style.text, reason: "style", detail: style.problems.join(", ") };
  if (!map.has(c.dimensionId, c.slotKey)) return { ok: false, text: style.text, reason: "unknown_slot", detail: `${c.dimensionId}/${c.slotKey}` };
  if (map.isAnswered(c.dimensionId, c.slotKey)) return { ok: false, text: style.text, reason: "slot_answered" };
  for (const h of history) {
    const sim = Math.max(jaccard(h.text, style.text), h.text.toLowerCase() === style.text.toLowerCase() ? 1 : 0);
    if (h.state === "dismissed" && sim >= cfg.dismissedSimilarity) return { ok: false, text: style.text, reason: "dismissed" };
    if (sim >= cfg.repeatSimilarity) return { ok: false, text: style.text, reason: "repeat", detail: h.text };
  }
  for (const p of priorHistory) {
    if (jaccard(p, style.text) >= cfg.repeatSimilarity) return { ok: false, text: style.text, reason: "repeat", detail: p };
  }
  if (totalScore(c.scores) < cfg.minScore) return { ok: false, text: style.text, reason: "low_score" };
  return { ok: true, text: style.text };
}

/** Did your turn ask this question? Matches on shared content words, so paraphrases count. */
export function wasAsked(myTurn: string, question: string, cfg: GateConfig): boolean {
  return overlap(question, myTurn) >= cfg.askedOverlap;
}
