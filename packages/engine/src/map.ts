import type { Dimension, MapSlot, SlotStatus, Template } from "./types.js";

/** A model-proposed change to one slot. */
export interface SlotUpdate {
  dimensionId: string;
  slotKey: string;
  status: Exclude<SlotStatus, "untouched">;
  summary: string;
  confidence: number;
  evidence: number[];
}

export type CoverageStatus = "untouched" | "partial" | "answered";

export interface DimensionCoverage {
  dimensionId: string;
  name: string;
  status: CoverageStatus;
  contradicted: boolean;
  answered: number;
  total: number;
}

const RANK: Record<SlotStatus, number> = { untouched: 0, mentioned: 1, answered: 2, contradicted: 3 };

/**
 * The discovery map: one slot per template slot, keyed `dimension/slot`.
 * It is the single shared state the fast loop writes and the slow loop and panel read.
 */
export class DiscoveryMap {
  private slots = new Map<string, MapSlot>();

  constructor(
    readonly template: Template,
    readonly sessionId: string,
    readonly owner: string,
    initial: MapSlot[] = [],
  ) {
    for (const d of template.dimensions) {
      for (const s of d.slots) {
        this.slots.set(key(d.id, s.key), {
          sessionId,
          owner,
          dimensionId: d.id,
          key: s.key,
          status: "untouched",
          summary: "",
          confidence: 0,
          evidence: [],
          updatedAt: 0,
        });
      }
    }
    for (const s of initial) this.slots.set(key(s.dimensionId, s.key), { ...s });
  }

  /** Add slots for an area added after the meeting started (requirements read from a document). */
  addDimension(d: Dimension): void {
    for (const s of d.slots) {
      if (this.slots.has(key(d.id, s.key))) continue;
      this.slots.set(key(d.id, s.key), {
        sessionId: this.sessionId,
        owner: this.owner,
        dimensionId: d.id,
        key: s.key,
        status: "untouched",
        summary: "",
        confidence: 0,
        evidence: [],
        updatedAt: 0,
      });
    }
  }

  get(dimensionId: string, slotKey: string): MapSlot | undefined {
    return this.slots.get(key(dimensionId, slotKey));
  }

  all(): MapSlot[] {
    return [...this.slots.values()];
  }

  has(dimensionId: string, slotKey: string): boolean {
    return this.slots.has(key(dimensionId, slotKey));
  }

  /**
   * Apply an update. Returns the changed slot, or undefined when ignored.
   *
   * Rules: an unknown slot is ignored; "mentioned" never downgrades "answered";
   * "contradicted" always applies, since a contradiction is the most useful thing to surface;
   * "answered" over "contradicted" resolves the contradiction.
   * Low-confidence evidence (e.g. in-person speaker attribution) is scaled by `confidenceScale`.
   */
  apply(update: SlotUpdate, now: number, confidenceScale = 1): MapSlot | undefined {
    const slot = this.slots.get(key(update.dimensionId, update.slotKey));
    if (!slot) return undefined;
    const confidence = clamp01(update.confidence * confidenceScale);
    if (update.status === "mentioned" && RANK[slot.status] >= RANK.answered) {
      slot.evidence = merge(slot.evidence, update.evidence);
      slot.updatedAt = now;
      return slot;
    }
    if (update.status === "answered" && slot.status === "answered" && confidence <= slot.confidence) {
      // Already answered at least as confidently: keep the original fact, add the evidence.
      slot.evidence = merge(slot.evidence, update.evidence);
      slot.updatedAt = now;
      return slot;
    }
    slot.status = update.status;
    if (update.summary) slot.summary = update.summary;
    slot.confidence = confidence;
    slot.evidence = merge(slot.evidence, update.evidence);
    slot.updatedAt = now;
    return slot;
  }

  /** Mark facts already known from the prep pack, so the engine never asks for them. */
  seedFromPrep(dimensionId: string, slotKey: string, summary: string): void {
    const slot = this.slots.get(key(dimensionId, slotKey));
    if (!slot) return;
    slot.status = "answered";
    slot.summary = summary;
    slot.confidence = 0.8;
    slot.fromPrep = true;
  }

  isAnswered(dimensionId: string, slotKey: string): boolean {
    return this.get(dimensionId, slotKey)?.status === "answered";
  }

  coverage(): DimensionCoverage[] {
    return this.template.dimensions.map((d) => {
      const slots = d.slots.map((s) => this.get(d.id, s.key)!);
      const answered = slots.filter((s) => s.status === "answered").length;
      const touched = slots.filter((s) => s.status !== "untouched").length;
      const contradicted = slots.some((s) => s.status === "contradicted");
      const status: CoverageStatus = answered === slots.length ? "answered" : touched > 0 ? "partial" : "untouched";
      return { dimensionId: d.id, name: d.name, status, contradicted, answered, total: slots.length };
    });
  }

  /**
   * Open slots ranked by how much they matter: dimension weight, then untouched before mentioned.
   * Drives "before you leave" and the offline question model.
   */
  biggestGaps(limit = 5): { dimension: Dimension; slot: MapSlot }[] {
    const out: { dimension: Dimension; slot: MapSlot; score: number }[] = [];
    for (const d of this.template.dimensions) {
      for (const s of d.slots) {
        const slot = this.get(d.id, s.key)!;
        if (slot.status === "answered") continue;
        const statusBoost = slot.status === "contradicted" ? 1.5 : slot.status === "untouched" ? 1 : 0.6;
        out.push({ dimension: d, slot, score: d.weight * statusBoost });
      }
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  /** Compact text rendering for model prompts. */
  describe(): string {
    const lines: string[] = [];
    for (const d of this.template.dimensions) {
      lines.push(`## ${d.id}: ${d.name} (weight ${d.weight}) - must know: ${d.mustKnow}`);
      for (const s of d.slots) {
        const slot = this.get(d.id, s.key)!;
        const summary = slot.summary ? ` - "${slot.summary}"` : "";
        const ev = slot.evidence.length ? ` [lines ${slot.evidence.slice(-4).join(",")}]` : "";
        const prep = slot.fromPrep && !slot.evidence.length ? " (known before the call)" : "";
        lines.push(`- ${d.id}/${s.key} (${s.label}): ${slot.status}${prep}${summary}${ev}`);
      }
    }
    return lines.join("\n");
  }

  snapshot(): MapSlot[] {
    return this.all().map((s) => ({ ...s, evidence: [...s.evidence] }));
  }
}

function key(d: string, s: string): string {
  return `${d}/${s}`;
}

function merge(a: number[], b: number[]): number[] {
  return [...new Set([...a, ...b])].sort((x, y) => x - y);
}

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}
