import { wordCount } from "./text.js";

export const MAX_QUESTION_WORDS = 15;

export interface StyleCheck {
  ok: boolean;
  text: string;
  problems: string[];
}

const INTERROGATIVES = "what|how|who|whom|why|when|where|which|is|are|was|were|do|does|did|can|could|would|will|should|has|have";
const JOINED = new RegExp(`\\b(and|also)\\s+(${INTERROGATIVES})\\b`, "i");
const LEADING = /^(don't|doesn't|isn't|aren't|wouldn't|shouldn't|won't|can't|surely|isn't it true|wouldn't you agree|right\?)/i;
const LEADING_TAIL = /,\s*(right|correct|yes|no|isn't it|don't you|wouldn't it)\?$/i;

/** Tidy a model's question: trim, one trailing "?", capitalised, no quote marks around the whole thing. */
export function normalizeQuestion(raw: string): string {
  let t = raw.trim().replace(/^["'“”]+|["'“”]+$/g, "").replace(/\s+/g, " ");
  t = t.replace(/[.!\s]+$/, "");
  if (!t.endsWith("?")) t = `${t}?`;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/**
 * Enforce the question style from the spec in code, so a model slip never reaches the screen:
 * one question, never two joined by "and"; open, not leading; 15 words or fewer.
 */
export function checkStyle(raw: string): StyleCheck {
  const text = normalizeQuestion(raw);
  const problems: string[] = [];
  const n = wordCount(text);
  if (n > MAX_QUESTION_WORDS) problems.push(`too long (${n} words)`);
  if (n < 3) problems.push("too short");
  if ((text.match(/\?/g) ?? []).length > 1) problems.push("more than one question");
  if (JOINED.test(text)) problems.push("two questions joined by 'and'");
  if (LEADING.test(text) || LEADING_TAIL.test(text)) problems.push("leading");
  return { ok: problems.length === 0, text, problems };
}
