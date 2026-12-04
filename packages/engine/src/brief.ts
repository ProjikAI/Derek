import type { BriefContent } from "./models.js";
import type { Brief, MapSlot, Participant, Segment, Session, Template } from "./types.js";

function fmtTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

function cite(seqs: number[]): string {
  const uniq = [...new Set(seqs)].filter((n) => Number.isFinite(n) && n > 0);
  return uniq.length ? ` (${uniq.map((n) => `[L${n}](#L${n})`).join(", ")})` : "";
}

export interface BriefContext {
  session: Session;
  segments: Segment[];
  participants: Participant[];
  generatedAt: number;
  templateName?: string;
  /** With the map, adds a checklist of every area and what was covered. */
  template?: Template;
  map?: MapSlot[];
}

/** Every area's items: covered (with evidence), touched on, known before the meeting, or not covered. */
export function renderChecklist(template: Template, map: MapSlot[]): string[] {
  const lines: string[] = [];
  const byKey = new Map(map.map((m) => [`${m.dimensionId}/${m.key}`, m]));
  for (const d of template.dimensions) {
    const items = d.slots.map((s) => ({ def: s, slot: byKey.get(`${d.id}/${s.key}`) }));
    const done = items.filter((i) => i.slot?.status === "answered").length;
    lines.push(`**${d.name}** — ${done} of ${items.length}`, "");
    for (const { def, slot } of items) {
      const said = slot?.evidence.length ? cite(slot.evidence.slice(0, 3)) : "";
      const summary = slot?.summary ? `: ${slot.summary}` : "";
      if (slot?.status === "answered" && slot.fromPrep && !slot.evidence.length) lines.push(`- ✓ ${def.label}${summary} *(known before the meeting)*`);
      else if (slot?.status === "answered") lines.push(`- ✓ ${def.label}${summary}${said}`);
      else if (slot?.status === "contradicted") lines.push(`- ⚠ ${def.label}: conflicting answers${said}`);
      else if (slot?.status === "mentioned") lines.push(`- ◐ ${def.label}: touched on, not settled${said}`);
      else lines.push(`- ☐ ${def.label}: not covered`);
    }
    lines.push("");
  }
  return lines;
}

/** Render the brief as Markdown. Facts link to their transcript lines in the appendix. */
export function renderBriefMarkdown(
  content: BriefContent,
  ctx: BriefContext,
): string {
  const { session, segments, participants } = ctx;
  const names = new Map(participants.map((p) => [p.id, p.isMe ? "Me" : p.label]));
  const date = new Date(session.startedAt).toISOString().slice(0, 10);
  const lines: string[] = [];
  const wording = ctx.template?.brief ?? {};
  lines.push(`# ${wording.title ?? "Discovery brief"}: ${session.title}`, "");
  lines.push(`${date}${session.client ? ` · ${session.client}` : ""} · template: ${ctx.templateName ?? session.templateId}`, "");
  lines.push(`## ${wording.quoteHeading ?? "The problem in their words"}`, "");
  lines.push(`> ${content.problemInTheirWords.quote}${content.problemInTheirWords.segment ? cite([content.problemInTheirWords.segment]) : ""}`, "");
  lines.push("## Confirmed facts", "");
  if (content.confirmedFacts.length === 0) lines.push("None confirmed on the call.");
  for (const f of content.confirmedFacts) lines.push(`- ${f.fact}${cite(f.segments)}`);
  lines.push("", "## Open questions", "");
  if (content.openQuestions.length === 0) lines.push("None.");
  for (const q of content.openQuestions) lines.push(`- ${q.question} — *${q.whoShouldAnswer}*`);
  if (ctx.template && ctx.map) lines.push("", "## Checklist", "", ...renderChecklist(ctx.template, ctx.map));
  lines.push("", "## Assumptions", "");
  if (content.assumptions.length === 0) lines.push("None recorded.");
  for (const a of content.assumptions) lines.push(`- ${a}`);
  lines.push("", "## Risks", "");
  if (content.risks.length === 0) lines.push("None recorded.");
  for (const r of content.risks) lines.push(`- ${r}`);
  lines.push("", `## ${wording.nextHeading ?? "Suggested shape for the engagement"}`, "", content.engagementShape, "");
  lines.push("## Transcript", "");
  for (const s of segments) {
    lines.push(`<a id="L${s.seq}"></a>**L${s.seq}** \`${fmtTime(s.start)}\` **${names.get(s.speaker) ?? (s.isMe ? "Me" : "Them")}:** ${s.text}  `);
  }
  lines.push("");
  return lines.join("\n");
}

export function renderFollowUpEmail(content: BriefContent): string {
  return `Subject: ${content.followUpEmail.subject}\n\n${content.followUpEmail.body.trim()}\n`;
}

export function buildBrief(
  content: BriefContent,
  ctx: BriefContext,
): Brief {
  return {
    sessionId: ctx.session.id,
    owner: ctx.session.owner,
    markdown: renderBriefMarkdown(content, ctx),
    followUpEmail: renderFollowUpEmail(content),
    generatedAt: ctx.generatedAt,
  };
}
