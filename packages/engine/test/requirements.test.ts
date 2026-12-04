import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderChecklist } from "../src/brief.js";
import { HeuristicRequirements } from "../src/heuristic.js";
import { getTemplate, validateTemplate } from "../src/templates.js";
import { setup } from "./helpers.js";

const pd = readFileSync(join(__dirname, "../../../fixtures/documents/senior-ba-position.txt"), "utf8");
const interview = getTemplate("interview");

describe("requirements from a position description", () => {
  it("offline: takes the bullets under requirement headings and skips benefits and how to apply", async () => {
    const reqs = await new HeuristicRequirements().extract({ template: interview, text: pd, max: 12 });
    const labels = reqs.map((r) => r.label);
    expect(labels).toContain("Writing clear user stories and acceptance criteria");
    expect(labels).toContain("SQL for data analysis");
    expect(labels.join(" ")).not.toMatch(/leave|learning budget|CV/);
    expect(reqs).toHaveLength(7);
    for (const r of reqs) {
      expect(r.question).toMatch(/\?$/);
      expect(r.cues!.length).toBeGreaterThan(0);
    }
  });

  it("adds the requirements as a new first area for this meeting only, without marking anything answered", async () => {
    const { engine, extractor } = setup({
      template: interview,
      prep: [{ id: "p1", sessionId: "s", owner: "local", kind: "document", name: "Senior BA position.pdf", text: pd }],
    });
    await engine.prepare();
    expect(extractor.calls).toBe(0);
    const area = engine.template.dimensions[0]!;
    expect(area.name).toBe("From Senior BA position");
    expect(area.weight).toBe(5);
    expect(area.slots.length).toBe(7);
    const map = engine.getMap().filter((m) => m.dimensionId === area.id);
    expect(map).toHaveLength(7);
    expect(map.every((m) => m.status === "untouched")).toBe(true);
    expect(engine.getState().coverage?.[0]?.name ?? area.name).toBe("From Senior BA position");
    // The shared template is untouched.
    expect(getTemplate("interview").dimensions[0]!.id).toBe("experience");
  });

  it("still reads documents as facts for other templates", async () => {
    const { engine, extractor } = setup({
      prep: [{ id: "p1", sessionId: "s", owner: "local", kind: "document", name: "brief.pdf", text: "Budget is 250k." }],
    });
    await engine.prepare();
    expect(extractor.calls).toBe(1);
    expect(engine.template.dimensions[0]!.id).toBe("problem");
  });

  it("keeps the documents setting when a template is saved", () => {
    expect(validateTemplate({ ...interview, id: "x" }).documents).toBe("requirements");
    expect(validateTemplate({ ...getTemplate("technical"), id: "y" }).documents).toBeUndefined();
  });

  it("the brief uses the template's wording and lists what was and wasn't covered", async () => {
    const { engine, them } = setup({
      template: interview,
      prep: [{ id: "p1", sessionId: "s", owner: "local", kind: "document", name: "Senior BA position.pdf", text: pd }],
    });
    await engine.prepare();
    await them("I have used SQL for data analysis every week for years.");
    const brief = await engine.generateBrief();
    expect(brief.markdown).toMatch(/^# Interview notes: /);
    expect(brief.markdown).toContain("## Suggested next steps");
    expect(brief.markdown).toContain("## Checklist");
    expect(brief.markdown).toContain("**From Senior BA position** —");
    expect(brief.markdown).toContain("- ☐ Writing clear user stories and acceptance criteria: not covered");
    expect(brief.markdown).not.toContain("budget range");
    expect(brief.followUpEmail).toMatch(/^Subject: Thank you/);
  });

  it("marks facts known before the meeting in the checklist", () => {
    const t = getTemplate("technical");
    const lines = renderChecklist(t, [
      { sessionId: "s", owner: "o", dimensionId: "problem", key: "pain", status: "answered", summary: "Slow month end", confidence: 1, evidence: [], fromPrep: true, updatedAt: 0 },
      { sessionId: "s", owner: "o", dimensionId: "problem", key: "trigger", status: "answered", summary: "Audit", confidence: 1, evidence: [4], updatedAt: 0 },
    ]);
    expect(lines[0]).toMatch(/^\*\*Problem.*\*\* — 2 of /);
    expect(lines).toContain("- ✓ The pain: Slow month end *(known before the meeting)*");
    expect(lines).toContain("- ✓ Why now: Audit ([L4](#L4))");
  });
});
