import { describe, expect, it } from "vitest";
import { prepChunks } from "../src/engine.js";
import { MemoryStore, priorContext } from "../src/store.js";
import { setup } from "./helpers.js";

describe("context before the call", () => {
  it("picks up facts and briefs from earlier meetings with the same client, newest first", async () => {
    const s = new MemoryStore();
    s.put("session", "old", "old", "me", { id: "old", title: "Intro", client: "Acme", startedAt: 1000 });
    s.put("session", "new", "new", "me", { id: "new", title: "Follow-up", client: "acme", startedAt: 2000 });
    s.put("session", "other", "other", "me", { id: "other", title: "Other", client: "Globex", startedAt: 3000 });
    s.put("map_slot", "o1", "old", "me", { dimensionId: "problem", key: "pain", status: "answered", summary: "old pain" });
    s.put("map_slot", "o2", "old", "me", { dimensionId: "outcome", key: "success", status: "answered", summary: "faster close" });
    s.put("map_slot", "n1", "new", "me", { dimensionId: "problem", key: "pain", status: "answered", summary: "month-end takes 9 days" });
    s.put("map_slot", "n2", "new", "me", { dimensionId: "problem", key: "trigger", status: "mentioned", summary: "audit" });
    s.put("brief", "new", "new", "me", { markdown: "# Follow-up brief" });

    const c = await priorContext(s, " ACME ", "current");
    expect(c.meetings.map((m) => m.id)).toEqual(["new", "old"]);
    expect(c.meetings.map((m) => m.hasBrief)).toEqual([true, false]);
    expect(c.facts).toEqual([
      { dimensionId: "problem", key: "pain", summary: "month-end takes 9 days" },
      { dimensionId: "outcome", key: "success", summary: "faster close" },
    ]);
    expect(c.briefs).toHaveLength(1);
    expect(c.briefs[0]!.name).toMatch(/^Follow-up, /);
    expect(c.briefs[0]!.text).toBe("# Follow-up brief");
  });

  it("marks earlier facts as known from the start, and ignores slots the template lacks", () => {
    const { engine } = setup({
      priorFacts: [
        { dimensionId: "problem", key: "pain", summary: "month-end takes 9 days" },
        { dimensionId: "nope", key: "missing", summary: "x" },
      ],
    });
    const slot = engine.getMap().find((m) => m.dimensionId === "problem" && m.key === "pain");
    expect(slot?.status).toBe("answered");
    expect(slot?.fromPrep).toBe(true);
  });

  it("reads documents in chunks and fills only gaps", async () => {
    const { engine, extractor } = setup({
      prep: [{ id: "p1", sessionId: "s", owner: "local", kind: "document", name: "brief.pdf", text: `${"a".repeat(5000)}\n\n${"b".repeat(5000)}` }],
      priorFacts: [{ dimensionId: "problem", key: "pain", summary: "from before" }],
    });
    extractor.queue.push(
      { slotUpdates: [{ dimensionId: "problem", slotKey: "pain", status: "answered", summary: "from the doc", confidence: 0.9 }], gapSignals: [] },
      { slotUpdates: [{ dimensionId: "outcome", slotKey: "success", status: "answered", summary: "close in 3 days", confidence: 0.9 }], gapSignals: [] },
    );
    await engine.prepare();
    expect(extractor.calls).toBe(2);
    const map = engine.getMap();
    expect(map.find((m) => m.key === "pain")?.summary).toBe("from before");
    expect(map.find((m) => m.key === "success")?.summary).toBe("close in 3 days");
  });

  it("splits long text on paragraph breaks and caps the number of pieces", () => {
    expect(prepChunks("one\n\ntwo", 100)).toEqual(["one\n\ntwo"]);
    expect(prepChunks(`${"x".repeat(60)}\n\n${"y".repeat(60)}`, 100)).toHaveLength(2);
    expect(prepChunks("z".repeat(1000), 100, 4)).toHaveLength(4);
  });
});
