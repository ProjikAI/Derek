import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BUILT_IN_TEMPLATES,
  QuestionEngine,
  ScaledClock,
  getTemplate,
  guessMe,
  linesToEvents,
  newSession,
  parseTranscript,
  type Brief,
  type PanelAction,
  type PanelState,
} from "@just-the-ba/engine";
import { BriefView, Panel } from "../src/index.js";
import "../src/panel.css";
import "./demo.css";
import aiOnboarding from "../../../fixtures/transcripts/ai-onboarding.txt?raw";
import fractionalCto from "../../../fixtures/transcripts/fractional-cto.txt?raw";
import fundAdmin from "../../../fixtures/transcripts/fund-admin.vtt?raw";

const FIXTURES = [
  { id: "ai-onboarding.txt", label: "Insurer wants 'an AI agent'", template: "ai-delivery", src: aiOnboarding },
  { id: "fractional-cto.txt", label: "Founder needs a fractional CTO", template: "fractional-cto", src: fractionalCto },
  { id: "fund-admin.vtt", label: "Fund registry reconciliation", template: "fund-admin", src: fundAdmin },
  { id: "custom.txt", label: "Paste your own transcript", template: "technical", src: "" },
];

type Phase = "setup" | "live" | "brief";

function App() {
  const [fixtureId, setFixtureId] = useState(FIXTURES[0]!.id);
  const fixture = FIXTURES.find((f) => f.id === fixtureId)!;
  const [templateId, setTemplateId] = useState(fixture.template);
  const [custom, setCustom] = useState("Me: What prompted the call?\nSam: We need to modernise the platform soon.\n");
  const [speed, setSpeed] = useState(4);
  const [phase, setPhase] = useState<Phase>("setup");
  const [state, setState] = useState<PanelState>();
  const [caption, setCaption] = useState<{ speaker: string; text: string }>();
  const [brief, setBrief] = useState<Brief>();
  const [writing, setWriting] = useState(false);
  const engineRef = useRef<QuestionEngine | undefined>(undefined);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => setTemplateId(fixture.template), [fixture.template]);

  const src = fixture.id === "custom.txt" ? custom : fixture.src;
  const parsed = useMemo(() => parseTranscript(src, fixture.id), [src, fixture.id]);

  const stopTimers = () => {
    for (const t of timers.current) clearTimeout(t);
    timers.current = [];
  };

  const finish = useCallback(async () => {
    stopTimers();
    const engine = engineRef.current;
    if (!engine) return;
    setWriting(true);
    await engine.end();
    setBrief(await engine.generateBrief());
    setWriting(false);
    setPhase("brief");
  }, []);

  const start = () => {
    stopTimers();
    const me = guessMe(parsed.speakers);
    const events = linesToEvents(parsed.lines, me);
    const lastAt = events.at(-1)?.at ?? 0;
    const startedAt = Date.now();
    const clock = new ScaledClock(speed, startedAt);
    // Schedule the meeting so "before you leave" starts a minute before the transcript ends.
    const session = newSession({ title: fixture.label, templateId, startedAt, scheduledEnd: startedAt + lastAt + 9 * 60_000 }, startedAt);
    const engine = new QuestionEngine({ session, template: getTemplate(templateId), clock });
    engineRef.current = engine;
    engine.subscribe(setState);
    for (const e of events) {
      timers.current.push(
        setTimeout(() => {
          engine.ingest(e.event);
          if (e.event.kind === "final") setCaption({ speaker: e.event.channel === "mic" ? me : e.event.speakerTag ?? "Them", text: e.event.text });
        }, e.at / speed),
      );
    }
    timers.current.push(setTimeout(() => void finish(), lastAt / speed + 2500));
    setBrief(undefined);
    setCaption(undefined);
    setPhase("live");
  };

  useEffect(() => () => stopTimers(), []);

  const onAction = useCallback((a: PanelAction) => engineRef.current?.action(a), []);

  // Tick so the elapsed clock and "before you leave" update between events.
  useEffect(() => {
    if (phase !== "live") return;
    const t = setInterval(() => engineRef.current && setState(engineRef.current.getState()), 1000);
    return () => clearInterval(t);
  }, [phase]);

  return (
    <div className="demo">
      <header className="demo-head">
        <h1>Question Prompter</h1>
        <p>
          Plays a recorded discovery call through the real question engine, with the offline models (no API key in the browser). Use{" "}
          <code>npm run replay -- --models claude</code> for Claude.
        </p>
      </header>

      {phase === "setup" && (
        <section className="demo-setup">
          <label>
            Meeting
            <select value={fixtureId} onChange={(e) => setFixtureId(e.target.value)}>
              {FIXTURES.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Template
            <select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              {BUILT_IN_TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Speed
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
              {[1, 2, 4, 8, 16].map((s) => (
                <option key={s} value={s}>
                  {s}× {s === 1 ? "(real time)" : ""}
                </option>
              ))}
            </select>
          </label>
          {fixture.id === "custom.txt" && (
            <label className="demo-wide">
              Transcript (one "Name: text" per line; the speaker called "Me" is you)
              <textarea rows={8} value={custom} onChange={(e) => setCustom(e.target.value)} />
            </label>
          )}
          <p className="demo-note">
            {parsed.lines.length} lines · speakers: {parsed.speakers.join(", ") || "none"}
          </p>
          <button className="qp-btn demo-primary" onClick={start} disabled={parsed.lines.length === 0}>
            Start meeting
          </button>
        </section>
      )}

      {phase === "live" && state && (
        <div className="demo-live">
          <section className="demo-call" aria-label="Call">
            <div className="demo-video">
              {caption ? (
                <p className="demo-caption">
                  <b>{caption.speaker}</b> {caption.text}
                </p>
              ) : (
                <p className="demo-caption demo-muted">Waiting for the first words…</p>
              )}
            </div>
            <div className="demo-controls">
              <button className="qp-btn" onClick={() => void finish()} disabled={writing}>
                {writing ? "Writing brief…" : "End meeting and write brief"}
              </button>
              <span className="demo-muted">
                Shown {state.stats.shown} · asked {state.stats.asked} · dismissed {state.stats.dismissed}
                {state.stats.medianLatencyMs !== undefined ? ` · median ${(state.stats.medianLatencyMs / 1000).toFixed(1)} s from turn end` : ""}
              </span>
            </div>
          </section>
          <Panel state={state} onAction={onAction} />
        </div>
      )}

      {phase === "brief" && brief && (
        <section>
          <button className="qp-btn" onClick={() => setPhase("setup")}>
            New meeting
          </button>
          <BriefView markdown={brief.markdown} email={brief.followUpEmail} onCopy={(t) => void navigator.clipboard?.writeText(t)} />
        </section>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
