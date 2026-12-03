import { useEffect, useState } from "react";
import type { PanelAction, PanelState, SuggestionView, DimensionCoverage, TranscriptLine } from "@just-the-ba/engine";

/**
 * The ask-next panel. It only renders state and reports actions: no logic lives here,
 * so the same component serves the Electron window, the browser demo and a later phone view.
 */
export interface PanelProps {
  state: PanelState;
  onAction: (a: PanelAction) => void;
  /** Labels for the global hotkeys, shown as hints. */
  hotkeys?: Partial<Record<HotkeyAction, string>>;
  /** Bind single-key shortcuts while the panel has focus. Default true. */
  localShortcuts?: boolean;
}

export type HotkeyAction = "next" | "dismiss" | "dig_deeper" | "pin" | "mark_moment" | "pause";

export const DEFAULT_HOTKEYS: Record<HotkeyAction, string> = {
  next: "⌃⌥N",
  dismiss: "⌃⌥D",
  dig_deeper: "⌃⌥G",
  pin: "⌃⌥P",
  mark_moment: "⌃⌥M",
  pause: "⌃⌥Space",
};

const LOCAL_KEYS: Record<string, HotkeyAction> = { n: "next", d: "dismiss", g: "dig_deeper", p: "pin", m: "mark_moment", " ": "pause" };

export function Panel({ state, onAction, hotkeys, localShortcuts = true }: PanelProps) {
  const keys = { ...DEFAULT_HOTKEYS, ...hotkeys };
  const [transcriptOpen, setTranscriptOpen] = useState(false);

  useEffect(() => {
    if (!localShortcuts) return;
    const h = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const a = LOCAL_KEYS[e.key.toLowerCase()];
      if (!a) return;
      e.preventDefault();
      onAction(a === "pause" ? { type: state.paused ? "resume" : "pause" } : ({ type: a } as PanelAction));
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [localShortcuts, onAction, state.paused]);

  const leaving = state.mode === "before_you_leave";

  return (
    <div className={`qp-panel${state.paused ? " qp-paused" : ""}`} role="complementary" aria-label="Question prompter">
      <Header state={state} onAction={onAction} pauseKey={keys.pause} />

      {leaving ? (
        <BeforeYouLeave items={state.beforeYouLeave} remainingMs={state.remainingMs} />
      ) : (
        <AskNext state={state} onAction={onAction} keys={keys} />
      )}

      {state.meetingMode === "in_person" && state.speakerTags.length > 0 && (
        <SpeakerPicker tags={state.speakerTags} onPick={(tag) => onAction({ type: "set_my_tag", tag })} />
      )}

      <Coverage coverage={state.coverage} />

      {state.pinned.length > 0 && !leaving && (
        <section className="qp-zone qp-pinned" aria-label="Pinned for the end">
          <h2 className="qp-label">Pinned for the end</h2>
          <ul>
            {state.pinned.map((p) => (
              <li key={p.id}>
                <span>{p.text}</span>
                <button className="qp-link" onClick={() => onAction({ type: "pin", id: p.id })} title="Unpin">
                  Unpin
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Transcript lines={state.transcript} open={transcriptOpen} onToggle={() => setTranscriptOpen((o) => !o)} onMark={() => onAction({ type: "mark_moment" })} markKey={keys.mark_moment} />

      {state.notice && <div className="qp-notice" role="status">{state.notice}</div>}
    </div>
  );
}

function fmt(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function Header({ state, onAction, pauseKey }: { state: PanelState; onAction: PanelProps["onAction"]; pauseKey: string }) {
  const status = state.ended ? "Ended" : state.paused ? "Paused" : "Listening";
  return (
    <header className="qp-header">
      <span className={`qp-dot ${state.listening ? "qp-dot-on" : "qp-dot-off"}`} aria-hidden="true" />
      <span className="qp-status" aria-live="polite">
        {status}
      </span>
      <span className="qp-title" title={state.title}>
        {state.title}
      </span>
      <span className="qp-time">
        {fmt(state.elapsedMs)}
        {state.remainingMs !== undefined && state.remainingMs > 0 ? ` · ${fmt(state.remainingMs)} left` : ""}
      </span>
      {!state.ended && (
        <button
          className="qp-btn qp-btn-quiet"
          onClick={() => onAction({ type: state.paused ? "resume" : "pause" })}
          title={`${state.paused ? "Resume" : "Pause"} (${pauseKey})`}
        >
          {state.paused ? "Resume" : "Pause"}
        </button>
      )}
    </header>
  );
}

function AskNext({ state, onAction, keys }: { state: PanelState; onAction: PanelProps["onAction"]; keys: Record<HotkeyAction, string> }) {
  const cur = state.current;
  return (
    <section className="qp-zone qp-ask" aria-label="Ask next">
      <h2 className="qp-label">Ask next</h2>
      {cur ? (
        <div className="qp-question" key={cur.id}>
          <p className="qp-q" aria-live="polite">
            {cur.text}
          </p>
          <p className="qp-quote">{cur.quote ? <>“{cur.quote}”</> : <>Gap: {cur.dimensionName}</>}</p>
          <p className="qp-meta">
            {cur.dimensionName} · {cur.type.replace(/_/g, " ")}
            {cur.origin === "dig_deeper" ? " · deeper" : ""}
          </p>
        </div>
      ) : (
        <p className="qp-empty">{state.paused ? "Paused. Nothing is being captured." : state.thinking ? "Thinking…" : "Listening. A question appears when they finish a turn."}</p>
      )}
      <div className="qp-actions">
        <Action label="Next" hint={keys.next} onClick={() => onAction({ type: "next" })} />
        <Action label="Dismiss" hint={keys.dismiss} onClick={() => onAction({ type: "dismiss" })} disabled={!cur} />
        <Action label="Dig deeper" hint={keys.dig_deeper} onClick={() => onAction({ type: "dig_deeper" })} />
        <Action label="Pin" hint={keys.pin} onClick={() => onAction({ type: "pin" })} disabled={!cur} />
      </div>
      {state.queue.length > 0 && (
        <ol className="qp-queue" aria-label="Waiting">
          {state.queue.map((s) => (
            <QueueItem key={s.id} s={s} />
          ))}
        </ol>
      )}
    </section>
  );
}

function QueueItem({ s }: { s: SuggestionView }) {
  return (
    <li>
      <span className="qp-queue-text">{s.text}</span>
    </li>
  );
}

function Action({ label, hint, onClick, disabled }: { label: string; hint: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button className="qp-btn" onClick={onClick} disabled={disabled} title={`${label} (${hint})`}>
      {label}
    </button>
  );
}

function BeforeYouLeave({ items, remainingMs }: { items: SuggestionView[]; remainingMs?: number }) {
  return (
    <section className="qp-zone qp-ask qp-leave" aria-label="Before you leave">
      <h2 className="qp-label">Before you leave{remainingMs !== undefined && remainingMs > 0 ? ` · ${fmt(remainingMs)}` : ""}</h2>
      {items.length === 0 ? (
        <p className="qp-empty">Everything on the map is covered.</p>
      ) : (
        <ol className="qp-leave-list">
          {items.map((s) => (
            <li key={s.id}>
              <span className="qp-q-small">{s.text}</span>
              <span className="qp-meta">{s.quote || s.dimensionName}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const CHIP_LABEL: Record<DimensionCoverage["status"], string> = { untouched: "untouched", partial: "partial", answered: "answered" };

function Coverage({ coverage }: { coverage: DimensionCoverage[] }) {
  const answered = coverage.filter((c) => c.status === "answered").length;
  return (
    <section className="qp-zone" aria-label="Coverage">
      <h2 className="qp-label">
        Coverage · {answered}/{coverage.length}
      </h2>
      <ul className="qp-chips">
        {coverage.map((c) => (
          <li
            key={c.dimensionId}
            className={`qp-chip qp-chip-${c.status}${c.contradicted ? " qp-chip-contradicted" : ""}`}
            title={`${c.name}: ${CHIP_LABEL[c.status]} (${c.answered}/${c.total} slots)${c.contradicted ? ", contradiction" : ""}`}
          >
            <span className="qp-chip-mark" aria-hidden="true" />
            {c.name}
            <span className="qp-sr"> {CHIP_LABEL[c.status]}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SpeakerPicker({ tags, onPick }: { tags: string[]; onPick: (tag: string) => void }) {
  return (
    <section className="qp-zone" aria-label="Which voice is you">
      <h2 className="qp-label">Which voice is you?</h2>
      <div className="qp-actions">
        {tags.map((t) => (
          <button key={t} className="qp-btn" onClick={() => onPick(t)}>
            {t.replace(/^speaker_/, "Speaker ")}
          </button>
        ))}
      </div>
    </section>
  );
}

function Transcript({ lines, open, onToggle, onMark, markKey }: { lines: TranscriptLine[]; open: boolean; onToggle: () => void; onMark: () => void; markKey: string }) {
  return (
    <section className="qp-zone qp-transcript" aria-label="Transcript">
      <div className="qp-transcript-head">
        <button className="qp-link" onClick={onToggle} aria-expanded={open}>
          {open ? "Hide transcript" : "Show transcript"}
        </button>
        <button className="qp-link" onClick={onMark} title={`Mark moment (${markKey})`}>
          Mark moment
        </button>
      </div>
      {open && (
        <ol className="qp-lines">
          {lines.slice(-8).map((l) => (
            <li key={l.seq} className={`${l.isMe ? "qp-me" : "qp-them"}${l.marked ? " qp-marked" : ""}`}>
              <b>{l.speaker}:</b> {l.text}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
