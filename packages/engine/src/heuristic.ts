import { allSlots } from "./templates.js";
import { contentWords, sentenceAround, truncateWords, wordCount } from "./text.js";
import { checkStyle } from "./style.js";
import type {
  BriefContent,
  BriefInput,
  BriefModel,
  ExtractedSignal,
  ExtractionInput,
  ExtractionModel,
  ExtractionResult,
  QuestionCandidate,
  QuestionInput,
  QuestionModel,
  RequirementsInput,
  RequirementsModel,
} from "./models.js";
import type { GapSignal, QuestionType, SlotDef, Template } from "./types.js";

/**
 * Offline models built from rules. They need no network, so they run the tests, the browser
 * demo and the replay harness without a key, and they are the fallback if a provider fails.
 * They are deliberately simple; question quality comes from the Claude models.
 */

const UNDEFINED_TERMS: RegExp[] = [
  /\b(?:the|our|this|that|a|an|new)\s+(platform|system|portal|tool|solution|integration|pipeline|engine|framework|dashboard|app|hub|workflow)\b/gi,
  /\ban?\s+AI\s+(agent|assistant|solution|tool|model|chatbot)\b/gi,
  /\b(integrate with|automate|modernise|modernize|digitise|digitize|transform|streamline|single source of truth)\b/gi,
];

const UNQUANTIFIED: RegExp[] = [
  /\b(lots of|a lot of|loads of|tons of|heaps of|many|most|a few|several|huge|massive|significant)\s+(?:(?:the|our|those|these)\s+)?\w+/gi,
  /\b(soon|asap|quickly|shortly|in the near future|at some point)\b/gi,
  /\b(too slow|really slow|very slow|too expensive|very expensive|takes forever|takes ages|a long time)\b/gi,
];

const SOLUTION_FIRST = /\b(?:we need|we want|we're looking for|we are looking for|we'd like|we would like)\s+(?:to\s+(?:build|buy|implement|use|get|have|deploy)\s+)?(?:an?|the|some)\s+[\w-]+(?:\s+[\w-]+)?/i;
const NO_OWNER = /\b(someone|somebody|some team|we'll need to|we will need to|needs to be done|has to be done|someone has to|we should probably)\b/i;
const CONSTRAINT = /\b(must|has to|have to|can't|cannot|not allowed|mandated|required to|non-negotiable|no later than|by (?:january|february|march|april|may|june|july|august|september|october|november|december|the end of|end of|eofy|q[1-4]))\b[^.?!,;]*/i;
const SOURCE = /\b(because|since|regulat|board|contract|law|policy|auditor|apra|asic|customer asked|legal)\b/i;
const SPECIFIC = /(\d|\$|\b(january|february|march|april|may|june|july|august|september|october|november|december|q[1-4]|ceo|cfo|cto|coo|board|head of|director|manager|lead|yes|no)\b)/i;
const DATE_WORD = /\b(by|deadline|date|january|february|march|april|may|june|july|august|september|october|november|december|q[1-4]|eofy|end of)\b/i;

export class HeuristicExtractor implements ExtractionModel {
  readonly name = "heuristic-extractor";

  async extract(input: ExtractionInput): Promise<ExtractionResult> {
    const { turn, template, map } = input;
    const lower = ` ${turn.text.toLowerCase()} `;
    const slotUpdates: ExtractionResult["slotUpdates"] = [];
    const gapSignals: ExtractedSignal[] = [];

    for (const { dimension, slot } of allSlots(template)) {
      const cue = slot.cues?.find((c) => lower.includes(c));
      if (!cue) continue;
      const sentence = sentenceAround(turn.text, cue.trim());
      const current = map.get(dimension.id, slot.key);
      const specific = !turn.isMe && SPECIFIC.test(sentence) && wordCount(sentence) >= 5;
      // A different number for a slot already answered with a number is a contradiction.
      const prevNums = numbers(current?.summary ?? "");
      const newNums = numbers(sentence);
      if (current?.status === "answered" && !turn.isMe && prevNums.length && newNums.length && !newNums.some((n) => prevNums.includes(n))) {
        slotUpdates.push({ dimensionId: dimension.id, slotKey: slot.key, status: "contradicted", summary: sentence, confidence: 0.5 });
        gapSignals.push({ type: "contradiction", quote: truncateWords(sentence, 14), dimensionId: dimension.id, slotKey: slot.key });
        continue;
      }
      slotUpdates.push({
        dimensionId: dimension.id,
        slotKey: slot.key,
        status: specific ? "answered" : "mentioned",
        summary: sentence,
        confidence: specific ? 0.6 : 0.4,
      });
    }

    if (!turn.isMe) {
      for (const re of UNDEFINED_TERMS) {
        for (const m of turn.text.matchAll(re)) gapSignals.push({ type: "undefined_term", quote: m[0].trim() });
      }
      for (const re of UNQUANTIFIED) {
        for (const m of turn.text.matchAll(re)) gapSignals.push({ type: "unquantified_claim", quote: m[0].trim(), dimensionId: "outcome", slotKey: "measure" });
      }
      const sol = turn.text.match(SOLUTION_FIRST);
      const pain = map.get("problem", "pain");
      if (sol && pain && pain.status === "untouched") {
        gapSignals.push({ type: "solution_before_problem", quote: sol[0].trim(), dimensionId: "problem", slotKey: "pain" });
      }
      const own = turn.text.match(NO_OWNER);
      if (own) gapSignals.push({ type: "no_owner", quote: sentenceAround(turn.text, own[0], 90), dimensionId: "next_step", slotKey: "next_action" });
      const con = turn.text.match(CONSTRAINT);
      if (con && !SOURCE.test(turn.text)) {
        const isDate = DATE_WORD.test(con[0]);
        gapSignals.push({
          type: "unsourced_constraint",
          quote: truncateWords(con[0].trim(), 10),
          dimensionId: "constraints",
          slotKey: isDate ? "deadline" : "mandated_tech",
        });
      }
    }
    return { slotUpdates, gapSignals: dedupeSignals(gapSignals) };
  }
}

function numbers(s: string): string[] {
  return (s.match(/\d[\d,.]*/g) ?? []).map((n) => n.replace(/[,.]$/, ""));
}

function dedupeSignals(list: ExtractedSignal[]): ExtractedSignal[] {
  const seen = new Set<string>();
  return list.filter((s) => {
    const k = `${s.type}:${s.quote.toLowerCase()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** First `n` words, no ellipsis, no trailing punctuation: safe to put inside a question. */
function clip(text: string, n: number): string {
  return text.trim().split(/\s+/).slice(0, n).join(" ").replace(/[.?!,;:…]+$/, "");
}

const TIME_WORDS = /^(soon|asap|quickly|shortly|in the near future|at some point)$/i;
const SLOW_WORDS = /(slow|forever|ages|long time|expensive)/i;

/** A question for one gap signal, written to fit the style rules. */
export function questionForSignal(s: Pick<GapSignal, "type" | "quote">): { text: string; type: QuestionType } {
  const q = clip(s.quote, 6);
  switch (s.type) {
    case "undefined_term":
      return { text: `What exactly do you mean by "${q}"?`, type: "clarify" };
    case "unquantified_claim":
      if (TIME_WORDS.test(s.quote.trim())) return { text: `When exactly is "${q}" for you?`, type: "quantify" };
      if (SLOW_WORDS.test(s.quote)) return { text: `How would you put "${q}" in numbers?`, type: "quantify" };
      return { text: `Roughly how many is "${q}"?`, type: "quantify" };
    case "solution_before_problem":
      return { text: "What problem would that solve for you?", type: "why_now" };
    case "no_owner":
      return { text: "Who would own that on your side?", type: "decision_maker" };
    case "unsourced_constraint":
      return { text: `What makes "${clip(q, 5)}" a hard requirement?`, type: "evidence" };
    case "contradiction":
      return { text: "Earlier I heard a different figure; which one is right?", type: "clarify" };
  }
}

const SLOT_TYPE: Record<string, QuestionType> = {
  "problem/trigger": "why_now",
  "problem/pain": "cost_of_inaction",
  "people/decision_maker": "decision_maker",
  "people/blockers": "decision_maker",
  "current_state/tried": "what_was_tried",
  "scope/in_scope": "boundary",
  "scope/out_of_scope": "boundary",
  "scope/touches": "boundary",
  "outcome/measure": "quantify",
  "commercials/budget": "quantify",
  "next_step/next_action": "commitment",
  "constraints/deadline": "evidence",
};

function slotType(dimensionId: string, slotKey: string): QuestionType {
  return SLOT_TYPE[`${dimensionId}/${slotKey}`] ?? "clarify";
}

export class HeuristicQuestioner implements QuestionModel {
  readonly name = "heuristic-questioner";

  async propose(input: QuestionInput): Promise<QuestionCandidate[]> {
    const { map, template } = input;
    const asked = new Set(input.history.map((h) => h.text.toLowerCase()));
    const out: QuestionCandidate[] = [];
    const lastSeq = input.transcript[input.transcript.length - 1]?.seq ?? 0;
    const recentText = input.transcript.slice(-4).map((s) => s.text.toLowerCase()).join(" ");

    const push = (c: QuestionCandidate) => {
      const style = checkStyle(c.text);
      if (!style.ok || asked.has(style.text.toLowerCase())) return;
      if (out.some((o) => o.text === style.text)) return;
      out.push({ ...c, text: style.text });
    };

    if (input.focus) {
      const focusSignal = input.signals.find((s) => input.focus!.segments.includes(s.segment));
      if (focusSignal) {
        const q = questionForSignal(focusSignal);
        push(candidate(template, q.text, q.type, focusSignal, focusSignal.dimensionId, focusSignal.slotKey, 5, lastSeq));
      }
      const quote = truncateWords(input.focus.text, 12);
      const dim = mentionedSlot(template, input.focus.text) ?? map.biggestGaps(1)[0];
      if (dim) {
        push({
          text: "Can you walk me through a recent example of that?",
          type: "evidence",
          dimensionId: dim.dimension.id,
          slotKey: dim.slot.key,
          quote,
          triggerSegment: input.focus.segments[input.focus.segments.length - 1],
          scores: { value: dim.dimension.weight, timeliness: 5, askability: 5 },
        });
      }
    }

    for (const s of [...input.signals].reverse()) {
      if (out.length >= input.maxCandidates) break;
      const q = questionForSignal(s);
      push(candidate(template, q.text, q.type, s, s.dimensionId, s.slotKey, s.segment >= lastSeq - 1 ? 5 : 3, lastSeq));
    }

    for (const gap of map.biggestGaps(6)) {
      if (out.length >= input.maxCandidates) break;
      const def = gap.dimension.slots.find((x) => x.key === gap.slot.key);
      if (!def?.question) continue;
      const onTopic = def.cues?.some((c) => recentText.includes(c)) ?? false;
      push({
        text: def.question,
        type: slotType(gap.dimension.id, gap.slot.key),
        dimensionId: gap.dimension.id,
        slotKey: gap.slot.key,
        quote: onTopic ? truncateWords(sentenceAround(recentText, def.cues!.find((c) => recentText.includes(c))!), 12) : "",
        triggerSegment: lastSeq,
        scores: { value: gap.dimension.weight, timeliness: onTopic ? 4 : 2, askability: 5 },
      });
    }
    return out.slice(0, input.maxCandidates);
  }
}

function mentionedSlot(template: Template, text: string) {
  const lower = text.toLowerCase();
  for (const { dimension, slot } of allSlots(template)) {
    if (slot.cues?.some((c) => lower.includes(c))) {
      return { dimension, slot: { key: slot.key } };
    }
  }
  return undefined;
}

function candidate(
  template: Template,
  text: string,
  type: QuestionType,
  s: GapSignal,
  dimensionId: string | undefined,
  slotKey: string | undefined,
  timeliness: number,
  _lastSeq: number,
): QuestionCandidate {
  const dim =
    template.dimensions.find((d) => d.id === dimensionId) ??
    template.dimensions.find((d) => d.id === "scope") ??
    template.dimensions[0]!;
  const slot = dim.slots.find((x) => x.key === slotKey) ?? dim.slots[0]!;
  return {
    text,
    type,
    dimensionId: dim.id,
    slotKey: slot.key,
    quote: s.quote,
    triggerSegment: s.segment,
    scores: { value: Math.min(5, dim.weight + (s.type === "contradiction" ? 1 : 0)), timeliness, askability: 5 },
  };
}

export class HeuristicBriefWriter implements BriefModel {
  readonly name = "heuristic-brief";

  async write(input: BriefInput): Promise<BriefContent> {
    const them = input.segments.filter((s) => !s.isMe);
    const painSlot = input.map.find((m) => m.dimensionId === "problem" && m.key === "pain");
    const painSeq = painSlot?.evidence[0];
    const painSeg = input.segments.find((s) => s.seq === painSeq) ?? them[0];
    const confirmedFacts = input.map
      .filter((m) => m.status === "answered" && m.summary)
      .map((m) => ({ fact: `${label(input.template, m.dimensionId, m.key)}: ${m.summary}`, segments: m.evidence.slice(0, 3) }));
    const open = input.map.filter((m) => m.status !== "answered");
    // Outside scoping calls (e.g. an interview) the person in the meeting answers everything.
    const scopingRoles = input.template.dimensions.some((d) => d.id === "commercials" || d.id === "people");
    const who = (dimensionId: string) => (scopingRoles ? whoFor(dimensionId) : "Them");
    const openQuestions = [
      ...input.suggestions
        .filter((s) => (s.state === "pinned" || s.state === "asked") && !s.answered)
        .map((s) => ({ question: s.text, whoShouldAnswer: who(s.dimensionId) })),
      ...open
        .slice(0, 8)
        .map((m) => {
          const def = input.template.dimensions.find((d) => d.id === m.dimensionId)?.slots.find((x) => x.key === m.key);
          return def?.question ? { question: def.question, whoShouldAnswer: who(m.dimensionId) } : undefined;
        })
        .filter((x): x is { question: string; whoShouldAnswer: string } => !!x),
    ].filter((q, i, arr) => arr.findIndex((x) => x.question === q.question) === i);
    const assumptions = input.map
      .filter((m) => m.status === "mentioned" && m.summary)
      .slice(0, 6)
      .map((m) => `${label(input.template, m.dimensionId, m.key)} is as described ("${truncateWords(m.summary, 16)}"), not yet confirmed.`);
    const risks = [
      ...input.map.filter((m) => m.status === "contradicted").map((m) => `Conflicting statements about ${label(input.template, m.dimensionId, m.key).toLowerCase()}.`),
      ...input.signals.filter((s) => s.type === "unsourced_constraint").map((s) => `Constraint with no stated source: "${s.quote}".`),
      ...missing(input.map, "people", "decision_maker", "Decision-maker not identified."),
      ...missing(input.map, "commercials", "budget", "No budget range stated."),
    ];
    const answeredDims = new Set(input.map.filter((m) => m.status === "answered").map((m) => m.dimensionId));
    const scoping = input.template.dimensions.some((d) => d.id === "problem") && input.template.dimensions.some((d) => d.id === "scope");
    const uncovered = input.template.dimensions
      .filter((d) => d.weight >= 4)
      .flatMap((d) => d.slots.filter((s) => input.map.find((m) => m.dimensionId === d.id && m.key === s.key)?.status !== "answered").map((s) => s.label));
    const engagementShape = !scoping
      ? uncovered.length
        ? `Still to cover: ${uncovered.slice(0, 8).join("; ")}.`
        : "Every important area was covered."
      : answeredDims.has("problem") && answeredDims.has("scope")
        ? "A short paid discovery sprint to close the open questions, followed by a fixed-scope first phase."
        : "A paid discovery sprint first: the problem and scope are not yet pinned down enough to price a build.";
    const them1 = input.participants.find((p) => !p.isMe && p.label !== "Them");
    if (input.template.brief?.followUp === "thanks") {
      return {
        problemInTheirWords: { quote: painSeg?.text || "Not stated.", segment: painSeg?.seq },
        confirmedFacts,
        openQuestions,
        assumptions,
        risks,
        engagementShape,
        followUpEmail: {
          subject: `Thank you: ${input.session.title}`,
          body: `Hi${them1 ? ` ${them1.label}` : ""},\n\nThank you for your time today. We'll be in touch about next steps soon.\n`,
        },
      };
    }
    const body = [
      `Hi${input.participants.find((p) => !p.isMe && p.label !== "Them") ? ` ${input.participants.find((p) => !p.isMe)!.label}` : ""},`,
      "",
      `Thanks for the time today on ${input.session.title}. A few things I still need to pin down before I can put a proposal together:`,
      "",
      ...openQuestions.slice(0, 6).map((q) => `- ${q.question}`),
      "",
      "Happy to pick these up over email or a short call.",
    ].join("\n");
    return {
      problemInTheirWords: { quote: painSlot?.summary || painSeg?.text || "Not stated.", segment: painSeq ?? painSeg?.seq },
      confirmedFacts,
      openQuestions,
      assumptions,
      risks,
      engagementShape,
      followUpEmail: { subject: `Follow-up: ${input.session.title}`, body },
    };
  }
}

function label(t: Template, d: string, k: string): string {
  return t.dimensions.find((x) => x.id === d)?.slots.find((s) => s.key === k)?.label ?? `${d}/${k}`;
}

function whoFor(dimensionId: string): string {
  switch (dimensionId) {
    case "commercials":
      return "Budget holder";
    case "people":
    case "next_step":
      return "Sponsor";
    case "data":
    case "current_state":
      return "Technical lead";
    case "constraints":
      return "Risk or compliance owner";
    default:
      return "Sponsor";
  }
}

// ---------- requirements from a document (e.g. a position description) ----------

const REQ_HEADING = /(requirement|criteria|essential|desirable|skills|experience|qualification|capabilit|competenc|about you|you will have|you have|what you.?ll bring|who you are|knowledge)/i;
const OTHER_HEADING = /(benefit|perks|about us|our company|who we are|salary|package|how to apply|equal opportunit|diversity|location|hours)/i;
const BULLET = /^\s*(?:[-*\u2022\u25aa\u25cf\u2013\u2023\u25e6]|\d{1,2}[.)]|[a-z][.)])\s+/i;

/**
 * Offline: the bullet points under requirement-like headings ("Essential criteria", "About you"),
 * or every bullet if there are no such headings.
 */
export class HeuristicRequirements implements RequirementsModel {
  readonly name = "heuristic-requirements";

  async extract(input: RequirementsInput): Promise<SlotDef[]> {
    const lines = input.text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const inSection: string[] = [];
    const allBullets: string[] = [];
    let section: "req" | "other" | "none" = "none";
    for (const line of lines) {
      const isBullet = BULLET.test(line);
      if (!isBullet && line.length < 70 && !/[.;]$/.test(line)) {
        section = REQ_HEADING.test(line) ? "req" : OTHER_HEADING.test(line) ? "other" : section === "req" ? "none" : section;
        continue;
      }
      if (!isBullet) continue;
      const item = line.replace(BULLET, "").replace(/[.;,]$/, "").trim();
      if (item.length < 8) continue;
      allBullets.push(item);
      if (section === "req") inSection.push(item);
    }
    const items = inSection.length >= 3 ? inSection : allBullets;
    const out: SlotDef[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const label = truncateWords(item, 14).replace(/[.…]+$/, "");
      const cues = [...new Set(contentWords(label))].filter((w) => w.length >= 3 && !/^\d/.test(w)).slice(0, 5);
      const k = cues.join(" ");
      if (!cues.length || seen.has(k)) continue;
      seen.add(k);
      out.push({
        key: "",
        label: label.charAt(0).toUpperCase() + label.slice(1),
        hint: "A specific example from their own experience: what they did, how, and the result",
        question: /^(\d|at least|minimum)/i.test(label)
          ? `How does your background match this: ${lowerFirst(label)}?`
          : `Can you give me an example of ${lowerFirst(label).replace(/^(demonstrated|proven|strong|excellent|good) /i, "")}?`,
        cues,
      });
      if (out.length >= input.max) break;
    }
    return out;
  }
}

function lowerFirst(s: string): string {
  return /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}

/** A risk line when a template has this slot and it went unanswered; nothing for templates without it. */
function missing(map: BriefInput["map"], dimensionId: string, key: string, risk: string): string[] {
  const slot = map.find((m) => m.dimensionId === dimensionId && m.key === key);
  return slot && slot.status !== "answered" ? [risk] : [];
}
