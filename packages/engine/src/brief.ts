import type { BriefContent } from "./models.js";
import type { Brief, Participant, Segment, Session } from "./types.js";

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

/** Render the brief as Markdown. Facts link to their transcript lines in the appendix. */
export function renderBriefMarkdown(
  content: BriefContent,
  ctx: { session: Session; segments: Segment[]; participants: Participant[]; generatedAt: number; templateName?: string },
): string {
  const { session, segments, participants } = ctx;
  const names = new Map(participants.map((p) => [p.id, p.isMe ? "Me" : p.label]));
  const date = new Date(session.startedAt).toISOString().slice(0, 10);
  const lines: string[] = [];
  lines.push(`# Discovery brief: ${session.title}`, "");
  lines.push(`${date}${session.client ? ` · ${session.client}` : ""} · template: ${ctx.templateName ?? session.templateId}`, "");
  lines.push("## The problem in their words", "");
  lines.push(`> ${content.problemInTheirWords.quote}${content.problemInTheirWords.segment ? cite([content.problemInTheirWords.segment]) : ""}`, "");
  lines.push("## Confirmed facts", "");
  if (content.confirmedFacts.length === 0) lines.push("None confirmed on the call.");
  for (const f of content.confirmedFacts) lines.push(`- ${f.fact}${cite(f.segments)}`);
  lines.push("", "## Open questions", "");
  if (content.openQuestions.length === 0) lines.push("None.");
  for (const q of content.openQuestions) lines.push(`- ${q.question} — *${q.whoShouldAnswer}*`);
  lines.push("", "## Assumptions", "");
  if (content.assumptions.length === 0) lines.push("None recorded.");
  for (const a of content.assumptions) lines.push(`- ${a}`);
  lines.push("", "## Risks", "");
  if (content.risks.length === 0) lines.push("None recorded.");
  for (const r of content.risks) lines.push(`- ${r}`);
  lines.push("", "## Suggested shape for the engagement", "", content.engagementShape, "");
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
  ctx: { session: Session; segments: Segment[]; participants: Participant[]; generatedAt: number; templateName?: string },
): Brief {
  return {
    sessionId: ctx.session.id,
    owner: ctx.session.owner,
    markdown: renderBriefMarkdown(content, ctx),
    followUpEmail: renderFollowUpEmail(content),
    generatedAt: ctx.generatedAt,
  };
}
