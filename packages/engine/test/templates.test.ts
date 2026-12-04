import { describe, expect, it } from "vitest";
import { BUILT_IN_TEMPLATES, getTemplate, mergeTemplates, validateTemplate } from "../src/templates.js";

describe("validateTemplate", () => {
  it("accepts every built-in template unchanged", () => {
    for (const t of BUILT_IN_TEMPLATES) expect(validateTemplate(structuredClone(t))).toEqual(t);
  });

  it("tidies a hand-made template", () => {
    const t = validateTemplate({
      name: "  Sales   discovery ",
      promptHints: ["Ask about budget early", "  "],
      dimensions: [
        { name: "Budget", weight: 9, slots: [{ label: "Budget range", cues: ["Budget", " spend "] }, { label: "" }] },
        { name: "", slots: [] },
        { name: "Budget", weight: 0, slots: [{ label: "Budget range" }, { label: "Budget range" }] },
      ],
    });
    expect(t.id).toBe("custom_sales_discovery");
    expect(t.name).toBe("Sales discovery");
    expect(t.promptHints).toEqual(["Ask about budget early"]);
    expect(t.dimensions.map((d) => [d.id, d.weight])).toEqual([
      ["budget", 5],
      ["budget_2", 1],
    ]);
    expect(t.dimensions[0]!.slots).toEqual([{ key: "budget_range", label: "Budget range", hint: "Budget range", cues: ["budget", "spend "] }]);
    expect(t.dimensions[1]!.slots.map((s) => s.key)).toEqual(["budget_range", "budget_range_2"]);
  });

  it("explains what is missing", () => {
    expect(() => validateTemplate({ name: "" })).toThrow(/name/);
    expect(() => validateTemplate({ name: "X", dimensions: [] })).toThrow(/at least one area/);
    expect(() => validateTemplate({ name: "X", dimensions: [{ name: "A", slots: [] }] })).toThrow(/"A" needs/);
  });

  it("keeps existing ids when a built-in is edited", () => {
    const edited = structuredClone(getTemplate("fund-admin"));
    edited.dimensions[0]!.name = "Why now";
    expect(validateTemplate(edited).dimensions[0]!.id).toBe("problem");
  });
});

describe("mergeTemplates", () => {
  it("applies edits to built-ins and appends custom templates", () => {
    const edited = { ...structuredClone(getTemplate("technical")), name: "Technical (mine)" };
    const custom = validateTemplate({ name: "Board prep", dimensions: [{ name: "Agenda", slots: [{ label: "Decisions needed" }] }] });
    const all = mergeTemplates([edited, custom]);
    expect(all).toHaveLength(BUILT_IN_TEMPLATES.length + 1);
    expect(all[0]!.name).toBe("Technical (mine)");
    expect(all.at(-1)!.id).toBe("custom_board_prep");
    expect(getTemplate("custom_board_prep", all).name).toBe("Board prep");
  });
});
