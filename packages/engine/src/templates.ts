import type { BriefWording, Dimension, Template } from "./types.js";

/**
 * The default dimensions for a technical engagement (spec: "The discovery map").
 * Slots are the individual facts that must be known. Cues drive the offline extractor only.
 */
export const TECHNICAL_DIMENSIONS: Dimension[] = [
  {
    id: "problem",
    name: "Problem and trigger",
    mustKnow: "What hurts, and why now",
    exampleQuestion: "What happened that made this urgent this quarter?",
    weight: 5,
    slots: [
      {
        key: "pain",
        label: "The pain",
        hint: "The concrete problem in their words, with who feels it",
        cues: ["problem", "pain", "struggl", "broken", "slow", "manual", "frustrat", "issue", "hurts", "costing"],
        question: "What is the problem costing you today?",
      },
      {
        key: "trigger",
        label: "Why now",
        hint: "The event or deadline that made this urgent now",
        cues: ["why now", "this quarter", "recently", "urgent", "trigger", "because of", "since", "last month"],
        question: "What happened that made this urgent now?",
      },
    ],
  },
  {
    id: "outcome",
    name: "Outcome",
    mustKnow: "How they will know it worked",
    exampleQuestion: "If this goes well, what is different in six months?",
    weight: 5,
    slots: [
      {
        key: "success",
        label: "Success looks like",
        hint: "An observable change that means the work succeeded",
        cues: ["success", "goal", "outcome", "would mean", "different", "achieve", "win"],
        question: "If this goes well, what is different in six months?",
      },
      {
        key: "measure",
        label: "Measure",
        hint: "A number or test that shows success",
        cues: ["measure", "metric", "kpi", "percent", "%", "reduce", "increase", "target"],
        question: "How would you measure that it worked?",
      },
    ],
  },
  {
    id: "people",
    name: "People",
    mustKnow: "Who decides, who uses it, who can block it",
    exampleQuestion: "Who signs this off besides you?",
    weight: 4,
    slots: [
      {
        key: "decision_maker",
        label: "Decision-maker",
        hint: "The named person or role who signs off",
        cues: ["sign off", "signs off", "sign-off", "approve", "decide", "decision", "ceo", "cfo", "my boss", "gm "],
        question: "Who signs this off besides you?",
      },
      {
        key: "users",
        label: "Users",
        hint: "Who will use the result day to day",
        cues: ["users", "team uses", "staff", "customers", "analysts", "operators", "end user"],
        question: "Who uses this day to day?",
      },
      {
        key: "blockers",
        label: "Who can block it",
        hint: "People or functions with a veto (security, legal, IT)",
        cues: ["security team", "legal", "compliance", "it team", "procurement", "veto", "block"],
        question: "Who could stop this going ahead?",
      },
    ],
  },
  {
    id: "current_state",
    name: "Current state",
    mustKnow: "Systems, team, what has been tried",
    exampleQuestion: "What did you try before, and where did it stall?",
    weight: 3,
    slots: [
      {
        key: "systems",
        label: "Systems",
        hint: "The systems and stack in place today",
        cues: ["system", "salesforce", "sap", "excel", "spreadsheet", "database", "aws", "azure", "stack", "platform"],
        question: "What systems does this run on today?",
      },
      {
        key: "team",
        label: "Team",
        hint: "Who on their side would work on it, and their skills",
        cues: ["our team", "developers", "engineers", "in-house", "headcount", "contractor"],
        question: "Who on your side would work on this with us?",
      },
      {
        key: "tried",
        label: "What was tried",
        hint: "Earlier attempts and where they stalled",
        cues: ["tried", "attempt", "pilot", "previous vendor", "last time", "proof of concept", "poc"],
        question: "What did you try before, and where did it stall?",
      },
    ],
  },
  {
    id: "scope",
    name: "Scope edges",
    mustKnow: "What is in, what is out, what it touches",
    exampleQuestion: "Is the migration in scope, or only the new build?",
    weight: 4,
    slots: [
      {
        key: "in_scope",
        label: "In scope",
        hint: "The work they expect delivered",
        cues: ["in scope", "include", "deliver", "build", "phase one", "mvp", "first version"],
        question: "What must the first version include?",
      },
      {
        key: "out_of_scope",
        label: "Out of scope",
        hint: "What is explicitly excluded",
        cues: ["out of scope", "not in scope", "exclude", "later phase", "not now", "won't"],
        question: "What is explicitly out of scope for now?",
      },
      {
        key: "touches",
        label: "What it touches",
        hint: "Other systems, teams or processes affected",
        cues: ["integrate", "touches", "upstream", "downstream", "connects to", "feeds"],
        question: "Which other systems does this have to connect to?",
      },
    ],
  },
  {
    id: "constraints",
    name: "Constraints",
    mustKnow: "Deadline, regulation, security, mandated technology",
    exampleQuestion: "Is that date fixed by something external?",
    weight: 4,
    slots: [
      {
        key: "deadline",
        label: "Deadline",
        hint: "A date and what fixes it",
        cues: ["deadline", "by june", "by july", "by the end", "go live", "launch", "due", "date"],
        question: "Is there a date this has to land by?",
      },
      {
        key: "regulation",
        label: "Regulation and security",
        hint: "Regulatory or security rules that apply",
        cues: ["regulat", "apra", "asic", "gdpr", "soc 2", "iso", "privacy", "security", "audit", "compliance"],
        question: "Which regulatory or security rules apply here?",
      },
      {
        key: "mandated_tech",
        label: "Mandated technology",
        hint: "Technology they must or must not use",
        cues: ["must use", "have to use", "standardised on", "mandated", "not allowed", "approved vendor"],
        question: "Is any technology mandated or ruled out?",
      },
    ],
  },
  {
    id: "data",
    name: "Data and access",
    mustKnow: "What data, where, what quality, who grants access",
    exampleQuestion: "Who would give us access to that data?",
    weight: 3,
    slots: [
      {
        key: "sources",
        label: "Data sources",
        hint: "Which data and where it lives",
        cues: ["data", "records", "warehouse", "files", "documents", "api", "export"],
        question: "Where does that data live today?",
      },
      {
        key: "quality",
        label: "Data quality",
        hint: "How clean and complete the data is",
        cues: ["quality", "messy", "clean", "duplicates", "incomplete", "inconsistent"],
        question: "How clean is that data today?",
      },
      {
        key: "access",
        label: "Access",
        hint: "Who grants access, and how long it takes",
        cues: ["access", "credentials", "permission", "grant", "login", "vpn"],
        question: "Who would give us access to that data?",
      },
    ],
  },
  {
    id: "risk",
    name: "Dependencies and risk",
    mustKnow: "Vendors, other projects, single points of failure",
    exampleQuestion: "What else has to land for this to work?",
    weight: 3,
    slots: [
      {
        key: "dependencies",
        label: "Dependencies",
        hint: "Vendors or projects this depends on",
        cues: ["depends on", "dependency", "vendor", "waiting on", "other project", "migration"],
        question: "What else has to land for this to work?",
      },
      {
        key: "risks",
        label: "Risks",
        hint: "What could derail it, including single points of failure",
        cues: ["risk", "worried", "concern", "only person", "key person", "fail", "derail"],
        question: "What worries you most about this project?",
      },
    ],
  },
  {
    id: "commercials",
    name: "Commercials",
    mustKnow: "Budget range, engagement model, procurement",
    exampleQuestion: "Is a budget set aside, or do we shape one?",
    weight: 4,
    slots: [
      {
        key: "budget",
        label: "Budget",
        hint: "A budget range, or whether one exists",
        cues: ["budget", "spend", "cost", "price", "$", "k ", "thousand", "million", "funding"],
        question: "Is a budget set aside, or do we shape one?",
      },
      {
        key: "model",
        label: "Engagement model",
        hint: "Fixed price, time and materials, retainer",
        cues: ["fixed price", "time and materials", "retainer", "day rate", "hourly", "per month"],
        question: "Do you prefer a fixed price or time and materials?",
      },
      {
        key: "procurement",
        label: "Procurement",
        hint: "Purchasing process, panels, vendor onboarding",
        cues: ["procurement", "purchase order", "po", "panel", "tender", "rfp", "vendor onboarding", "msa"],
        question: "What does your procurement process need from us?",
      },
    ],
  },
  {
    id: "next_step",
    name: "Next step",
    mustKnow: "Who does what after the call",
    exampleQuestion: "What do you need from me to decide?",
    weight: 3,
    slots: [
      {
        key: "next_action",
        label: "Next action",
        hint: "A named action, owner and date after the call",
        cues: ["next step", "send me", "follow up", "proposal", "by friday", "next week", "i'll send", "we'll send"],
        question: "What do you need from me to decide?",
      },
    ],
  },
];

const OWNER = "local";

function variant(id: string, name: string, description: string, promptHints: string[], tweak?: (d: Dimension[]) => Dimension[]): Template {
  const dims = structuredClone(TECHNICAL_DIMENSIONS);
  return { id, owner: OWNER, name, description, promptHints, dimensions: tweak ? tweak(dims) : dims };
}

function weigh(dims: Dimension[], weights: Record<string, number>): Dimension[] {
  return dims.map((d) => (weights[d.id] !== undefined ? { ...d, weight: weights[d.id]! } : d));
}

export const DEFAULT_TEMPLATE_ID = "technical";

export const BUILT_IN_TEMPLATES: Template[] = [
  variant("technical", "Technical engagement", "Default discovery map for a technical engagement.", [
    "Prefer questions that would change scope, price or feasibility.",
  ]),
  variant(
    "ai-delivery",
    "AI delivery",
    "Scoping an AI build: use case, data, evaluation and risk.",
    [
      "Pin down what 'AI', 'agent' or 'automate' means to them in concrete steps.",
      "Ask how they would judge an answer as right or wrong; that becomes the evaluation set.",
      "Probe data access and privacy early; they decide feasibility.",
    ],
    (d) => {
      const w = weigh(d, { data: 5, risk: 4 });
      const outcome = w.find((x) => x.id === "outcome");
      outcome?.slots.push({
        key: "evaluation",
        label: "How answers are judged",
        hint: "How they would tell a right answer from a wrong one",
        cues: ["accuracy", "evaluate", "right answer", "hallucinat", "test set", "ground truth"],
        question: "How would you tell a good answer from a bad one?",
      });
      return w;
    },
  ),
  variant(
    "fractional-cto",
    "Fractional CTO",
    "Scoping an ongoing technology leadership engagement.",
    [
      "Find out which decisions they want owned versus advised on.",
      "Ask about the team's shape and who the CTO would manage.",
      "Pin down cadence and time commitment.",
    ],
    (d) => weigh(d, { people: 5, current_state: 5, commercials: 4 }),
  ),
  variant(
    "code-review",
    "Code review",
    "Scoping a code or architecture review.",
    [
      "Ask what decision the review will inform.",
      "Pin down the repositories, size, and who grants access.",
      "Ask who will read the report and what form helps them.",
    ],
    (d) => weigh(d, { data: 5, scope: 5, outcome: 4 }),
  ),
  variant(
    "fund-admin",
    "Fund administration",
    "Scoping fund administration technology or operations work.",
    [
      "Use fund-administration vocabulary: unit registry, NAV, custodian, responsible entity, AFSL.",
      "Ask which regulator obligations apply (ASIC, APRA, AML/CTF) and who carries them.",
      "Probe reconciliation volumes and month-end timing.",
    ],
    (d) => weigh(d, { constraints: 5, data: 4 }),
  ),
  {
    id: "interview",
    owner: OWNER,
    name: "Job interview",
    description: "Interviewing a candidate. Attach the position description and its requirements become a checklist.",
    documents: "requirements",
    brief: { title: "Interview notes", quoteHeading: "In their words", nextHeading: "Suggested next steps", followUp: "thanks" },
    promptHints: [
      "This is a job interview. ME is the interviewer and THEM is the candidate. Wherever these instructions say client, read candidate; ignore statement-of-work framing.",
      "Ask for a specific example: what they did themselves, how, and what happened. When they say 'we', ask what their own part was.",
      "A requirement from the position description is covered only by evidence from their own experience, not by them agreeing it matters.",
      "Keep questions open and neutral. Never ask about age, family or caring plans, health, disability, religion, ethnicity, sexuality, pregnancy or other protected characteristics.",
      "In the brief: the quote is the candidate's strongest example in their own words; open questions are what the panel still needs to know to decide, answered by the candidate or a referee; risks are gaps against the requirements. The engagement-shape field holds suggested next steps: what to probe in a next round or with referees. Never recommend hiring or rejecting. The follow-up email is a short, warm thank-you to the candidate with no assessment.",
    ],
    dimensions: [
      {
        id: "experience",
        name: "Relevant experience",
        mustKnow: "What they have actually done that matches this role, with their own part and results",
        exampleQuestion: "Tell me about a recent piece of work you're proud of. What was your part?",
        weight: 5,
        slots: [
          {
            key: "achievement",
            label: "A relevant achievement",
            hint: "A specific piece of work, their own part in it, and the result",
            cues: ["project", "delivered", "led ", "built", "achiev", "proud", "result"],
            question: "What's a piece of work you're proud of, and what was your part in it?",
          },
          {
            key: "scale",
            label: "Scale they've worked at",
            hint: "Team size, budget, users or other numbers for the work they've done",
            cues: ["team of", "people", "budget", "users", "million", "reports", "stakeholders"],
            question: "How big was that, in people, budget or users?",
          },
          {
            key: "current_role",
            label: "Current role",
            hint: "What they do now and what they are responsible for",
            cues: ["currently", "at the moment", "my role", "right now", "responsible for"],
            question: "What does your current role involve day to day?",
          },
        ],
      },
      {
        id: "ways_of_working",
        name: "How they work",
        mustKnow: "How they solve problems, work with others and handle setbacks",
        exampleQuestion: "Tell me about a time something went wrong. What did you do?",
        weight: 4,
        slots: [
          {
            key: "problem_solving",
            label: "Solving a hard problem",
            hint: "A specific hard problem and the steps they took",
            cues: ["problem", "challenge", "difficult", "figure out", "approach", "solved"],
            question: "Tell me about the hardest problem you've had to solve at work. How did you go about it?",
          },
          {
            key: "collaboration",
            label: "Working with others",
            hint: "How they handled a disagreement or a difficult stakeholder, with an example",
            cues: ["disagree", "conflict", "stakeholder", "colleague", "manager", "pushback", "together"],
            question: "Tell me about a time you disagreed with someone at work. What happened?",
          },
          {
            key: "learning",
            label: "Learning from a setback",
            hint: "Something that went wrong and what they changed afterwards",
            cues: ["mistake", "failed", "went wrong", "learned", "learnt", "differently"],
            question: "What's something that didn't go well, and what did you change afterwards?",
          },
        ],
      },
      {
        id: "motivation",
        name: "Motivation and fit",
        mustKnow: "Why they want this role and what they want next",
        exampleQuestion: "What made you apply for this role?",
        weight: 4,
        slots: [
          {
            key: "why_role",
            label: "Why this role",
            hint: "What specifically draws them to this role or organisation",
            cues: ["apply", "applied", "attract", "interest", "excit", "why this"],
            question: "What made you apply for this role?",
          },
          {
            key: "why_moving",
            label: "Why they're moving",
            hint: "Why they are leaving or have left their current role",
            cues: ["leaving", "left", "moving on", "looking for", "change", "redundan"],
            question: "What's prompting the move from your current role?",
          },
          {
            key: "next",
            label: "What they want next",
            hint: "The kind of work and environment they do best in",
            cues: ["want to", "next step", "career", "grow", "environment", "do my best"],
            question: "What kind of work and team do you do your best work in?",
          },
        ],
      },
      {
        id: "practicalities",
        name: "Practicalities",
        mustKnow: "Start date, pay expectations and working arrangements",
        exampleQuestion: "What's your notice period?",
        weight: 3,
        slots: [
          {
            key: "notice",
            label: "Notice period or start date",
            hint: "When they could start",
            cues: ["notice", "start date", "could start", "can start", "available from"],
            question: "What's your notice period, and when could you start?",
          },
          {
            key: "salary",
            label: "Salary expectations",
            hint: "A figure or range",
            cues: ["salary", "package", "pay ", "remuneration", "per year", "a year", "day rate"],
            question: "What salary range are you looking for?",
          },
          {
            key: "arrangements",
            label: "Working arrangements",
            hint: "Location, hybrid or remote needs, and right to work",
            cues: ["office", "remote", "hybrid", "location", "commute", "visa", "right to work", "days a week"],
            question: "What working arrangement suits you: office, hybrid or remote?",
          },
        ],
      },
      {
        id: "their_questions",
        name: "Their questions",
        mustKnow: "What they want to know about the role and team",
        exampleQuestion: "What would you like to know about us?",
        weight: 2,
        slots: [
          {
            key: "questions",
            label: "Their questions",
            hint: "The questions they asked, and whether they were answered",
            cues: ["can i ask", "my question", "i was wondering", "what does the team", "what would success"],
            question: "What would you like to know about the role or the team?",
          },
        ],
      },
    ],
  },
];

export function getTemplate(id: string, extra: Template[] = []): Template {
  const t = [...extra, ...BUILT_IN_TEMPLATES].find((x) => x.id === id);
  if (!t) throw new Error(`Unknown template "${id}"`);
  return t;
}

export function allSlots(template: Template): { dimension: Dimension; slot: Dimension["slots"][number] }[] {
  return template.dimensions.flatMap((dimension) => dimension.slots.map((slot) => ({ dimension, slot })));
}

// ---------------------------------------------------------------- user templates

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "item"
  );
}

function unique(base: string, taken: Set<string>): string {
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  taken.add(id);
  return id;
}

const clean = (s: unknown): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "");

/**
 * Check and tidy a template someone edited: trims text, drops empty rows, clamps weights to
 * 1-5, lower-cases keywords, and fills in missing or duplicate ids. Existing ids are kept so
 * coverage from earlier meetings still lines up. Throws with a readable message if it cannot
 * be used.
 */
export function validateTemplate(input: unknown): Template {
  const t = (input ?? {}) as Partial<Template>;
  const name = clean(t.name);
  if (!name) throw new Error("Give the template a name.");
  const dimIds = new Set<string>();
  const dimensions: Dimension[] = [];
  for (const [i, raw] of (Array.isArray(t.dimensions) ? t.dimensions : []).entries()) {
    const d = (raw ?? {}) as Partial<Dimension>;
    const dName = clean(d.name);
    const slotKeys = new Set<string>();
    const slots = (Array.isArray(d.slots) ? d.slots : [])
      .map((rs) => {
        const s = (rs ?? {}) as Partial<Dimension["slots"][number]>;
        const label = clean(s.label);
        if (!label) return undefined;
        const cues = (Array.isArray(s.cues) ? s.cues : [])
          // Lower-case but not trimmed: a trailing space ("gm ") marks a whole word.
          .map((c) => (typeof c === "string" ? c.toLowerCase().replace(/^\s+/, "") : ""))
          .filter((c) => c.trim());
        return {
          key: unique(clean(s.key) ? slugify(clean(s.key)) : slugify(label), slotKeys),
          label,
          hint: clean(s.hint) || label,
          ...(cues.length ? { cues } : {}),
          ...(clean(s.question) ? { question: clean(s.question) } : {}),
        };
      })
      .filter((s): s is NonNullable<typeof s> => !!s);
    if (!dName && slots.length === 0) continue; // an empty row
    if (!dName) throw new Error(`Area ${i + 1} needs a name.`);
    if (slots.length === 0) throw new Error(`"${dName}" needs at least one thing to find out.`);
    const w = Math.round(Number(d.weight));
    dimensions.push({
      id: unique(clean(d.id) ? slugify(clean(d.id)) : slugify(dName), dimIds),
      name: dName,
      mustKnow: clean(d.mustKnow) || dName,
      exampleQuestion: clean(d.exampleQuestion) || slots.find((s) => s.question)?.question || "",
      weight: Number.isFinite(w) ? Math.min(5, Math.max(1, w)) : 3,
      slots,
    });
  }
  if (dimensions.length === 0) throw new Error("Add at least one area to cover.");
  return {
    id: clean(t.id) || `custom_${slugify(name)}`,
    owner: clean(t.owner) || OWNER,
    name,
    description: clean(t.description),
    promptHints: (Array.isArray(t.promptHints) ? t.promptHints : []).map(clean).filter(Boolean),
    dimensions,
    ...(t.documents === "requirements" ? { documents: "requirements" as const } : {}),
    ...(t.brief && typeof t.brief === "object" ? { brief: cleanWording(t.brief) } : {}),
  };
}

/** Built-in templates with any edits applied, followed by the user's own. */
export function mergeTemplates(user: Template[]): Template[] {
  const byId = new Map(user.map((t) => [t.id, t]));
  const builtIn = BUILT_IN_TEMPLATES.map((t) => byId.get(t.id) ?? t);
  const custom = user.filter((t) => !BUILT_IN_TEMPLATES.some((b) => b.id === t.id));
  return [...builtIn, ...custom];
}

export function isBuiltInTemplate(id: string): boolean {
  return BUILT_IN_TEMPLATES.some((t) => t.id === id);
}

function cleanWording(w: BriefWording): BriefWording {
  const out: BriefWording = {};
  for (const k of ["title", "quoteHeading", "nextHeading"] as const) {
    const v = clean(w[k]);
    if (v) out[k] = v;
  }
  if (w.followUp === "thanks" || w.followUp === "questions") out.followUp = w.followUp;
  return out;
}
