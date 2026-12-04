import { useState } from "react";
import type { Dimension, SlotDef, Template } from "@just-the-ba/engine";
import type { TemplateEntry } from "./api.js";

const WEIGHTS: [number, string][] = [
  [5, "5 · Essential"],
  [4, "4 · Important"],
  [3, "3 · Useful"],
  [2, "2 · Nice to know"],
  [1, "1 · Only if time"],
];

export function blankTemplate(): Template {
  return {
    id: "",
    owner: "local",
    name: "",
    description: "",
    promptHints: [],
    dimensions: [blankArea()],
  };
}

function blankArea(): Dimension {
  return { id: "", name: "", mustKnow: "", exampleQuestion: "", weight: 3, slots: [blankFact()] };
}

function blankFact(): SlotDef {
  return { key: "", label: "", hint: "", question: "", cues: [] };
}

interface Props {
  initial: Template;
  isNew: boolean;
  source?: TemplateEntry["source"];
  onSave(t: Template): Promise<void>;
  onCancel(): void;
}

export function TemplateEditor({ initial, isNew, source, onSave, onCancel }: Props) {
  const [t, setT] = useState<Template>(() => structuredClone(initial));
  const [hints, setHints] = useState(initial.promptHints.join("\n"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const setArea = (i: number, patch: Partial<Dimension>) =>
    setT((x) => ({ ...x, dimensions: x.dimensions.map((d, j) => (j === i ? { ...d, ...patch } : d)) }));
  const setFact = (i: number, k: number, patch: Partial<SlotDef>) =>
    setArea(i, { slots: t.dimensions[i]!.slots.map((s, j) => (j === k ? { ...s, ...patch } : s)) });
  const moveArea = (i: number, by: number) =>
    setT((x) => {
      const d = [...x.dimensions];
      const [a] = d.splice(i, 1);
      d.splice(Math.max(0, Math.min(d.length, i + by)), 0, a!);
      return { ...x, dimensions: d };
    });

  const save = async () => {
    setError(undefined);
    setSaving(true);
    try {
      await onSave({ ...t, promptHints: hints.split("\n").map((h) => h.trim()).filter(Boolean) });
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(err));
      setSaving(false);
    }
  };

  return (
    <main className="control editor">
      <header className="editor-bar">
        <button className="link" onClick={onCancel}>
          ‹ Back
        </button>
        <h1>{isNew ? "New template" : `Edit ${initial.name}`}</h1>
        <button className="btn primary" disabled={saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save"}
        </button>
      </header>

      {source && source !== "custom" && (
        <p className="hint">This is a built-in template. Your changes replace it; Reset in the template list brings back the original.</p>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}

      <section className="card">
        <label className="field">
          Name
          <input value={t.name} placeholder="e.g. Sales discovery" onChange={(e) => setT({ ...t, name: e.target.value })} />
        </label>
        <label className="field">
          What kind of meeting is this for?
          <input value={t.description} placeholder="Scoping a new data platform with a mid-size insurer" onChange={(e) => setT({ ...t, description: e.target.value })} />
        </label>
        <label className="field">
          Guidance for the AI <span className="muted">(one per line: vocabulary, what to probe, what to avoid)</span>
          <textarea rows={4} value={hints} placeholder={"Use their terms: NAV, unit registry, custodian.\nAsk who carries each regulatory obligation."} onChange={(e) => setHints(e.target.value)} />
        </label>
        <label className="field">
          Documents attached before a meeting are
          <select
            value={t.documents ?? "facts"}
            onChange={(e) => setT({ ...t, documents: e.target.value === "requirements" ? "requirements" : undefined })}
          >
            <option value="facts">Background: what they say counts as already known (e.g. a client's brief)</option>
            <option value="requirements">A checklist: each requirement becomes something to cover (e.g. a position description)</option>
          </select>
        </label>
      </section>

      <div className="section-head">
        <h2>Areas to cover</h2>
        <p className="muted small">Derek tracks each area's facts as the meeting goes, and asks about the most important gaps first.</p>
      </div>

      {t.dimensions.map((d, i) => (
        <section className="card area" key={i}>
          <div className="area-head">
            <input className="area-name" value={d.name} placeholder="Area name, e.g. Budget" aria-label="Area name" onChange={(e) => setArea(i, { name: e.target.value })} />
            <select value={d.weight} aria-label="Importance" onChange={(e) => setArea(i, { weight: Number(e.target.value) })}>
              {WEIGHTS.map(([w, label]) => (
                <option key={w} value={w}>
                  {label}
                </option>
              ))}
            </select>
            <div className="area-tools">
              <button className="icon-btn" title="Move up" aria-label="Move up" disabled={i === 0} onClick={() => moveArea(i, -1)}>
                ↑
              </button>
              <button className="icon-btn" title="Move down" aria-label="Move down" disabled={i === t.dimensions.length - 1} onClick={() => moveArea(i, 1)}>
                ↓
              </button>
              <button
                className="icon-btn bad"
                title="Remove area"
                aria-label="Remove area"
                disabled={t.dimensions.length === 1}
                onClick={() => setT({ ...t, dimensions: t.dimensions.filter((_, j) => j !== i) })}
              >
                ×
              </button>
            </div>
          </div>
          <label className="field">
            What you must come away knowing
            <input value={d.mustKnow} placeholder="Budget range, and who controls it" onChange={(e) => setArea(i, { mustKnow: e.target.value })} />
          </label>
          <label className="field">
            A good example question
            <input value={d.exampleQuestion} placeholder="Is a budget set aside, or do we shape one?" onChange={(e) => setArea(i, { exampleQuestion: e.target.value })} />
          </label>

          <div className="facts">
            <div className="facts-title">Things to find out</div>
            {d.slots.map((s, k) => (
              <div className="fact" key={k}>
                <div className="fact-row">
                  <input value={s.label} placeholder="Fact, e.g. Budget range" aria-label="Fact" onChange={(e) => setFact(i, k, { label: e.target.value })} />
                  <button
                    className="icon-btn bad"
                    title="Remove"
                    aria-label="Remove fact"
                    disabled={d.slots.length === 1}
                    onClick={() => setArea(i, { slots: d.slots.filter((_, j) => j !== k) })}
                  >
                    ×
                  </button>
                </div>
                <div className="fact-grid">
                  <label className="field small-field">
                    Answered when
                    <input value={s.hint} placeholder="They give a number or a range" onChange={(e) => setFact(i, k, { hint: e.target.value })} />
                  </label>
                  <label className="field small-field">
                    Question that would fill it
                    <input value={s.question ?? ""} placeholder="What range are you working with?" onChange={(e) => setFact(i, k, { question: e.target.value })} />
                  </label>
                  <label className="field small-field wide">
                    Keywords <span className="muted">(comma-separated; used only by the offline rules)</span>
                    <input
                      value={(s.cues ?? []).join(", ")}
                      placeholder="budget, spend, cost"
                      onChange={(e) => setFact(i, k, { cues: e.target.value.split(",").map((c) => c.replace(/^\s+/, "")) })}
                    />
                  </label>
                </div>
              </div>
            ))}
            <button className="link" onClick={() => setArea(i, { slots: [...d.slots, blankFact()] })}>
              + Add a thing to find out
            </button>
          </div>
        </section>
      ))}

      <div className="row">
        <button className="btn" onClick={() => setT({ ...t, dimensions: [...t.dimensions, blankArea()] })}>
          + Add area
        </button>
        <span className="grow" />
        <button className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn primary" disabled={saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save template"}
        </button>
      </div>
    </main>
  );
}
