import { useEffect, useState } from "react";
import { api, type PromptInfo } from "./api.js";

/** "in 2 min", "now", "started 3 min ago". */
export function startsIn(start: number, now = Date.now()): string {
  const min = Math.round((start - now) / 60_000);
  if (min > 0) return `Starts in ${min} min`;
  if (min === 0) return "Starting now";
  return `Started ${-min} min ago`;
}

/** The small pop-up shown before a meeting or when a call starts. */
export function PromptWindow() {
  const [info, setInfo] = useState<PromptInfo>();
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);

  useEffect(() => {
    void api().prompt().then((p) => p && setInfo(p));
    const off = api().onPrompt(setInfo);
    const t = setInterval(() => tick((x) => x + 1), 15_000);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") void api().promptAction("dismiss");
    };
    window.addEventListener("keydown", key);
    return () => {
      off();
      clearInterval(t);
      window.removeEventListener("keydown", key);
    };
  }, []);

  if (!info) return null;
  const act = (a: "start" | "details" | "dismiss") => {
    setBusy(true);
    void api().promptAction(a);
  };
  const eyebrow =
    info.kind === "call"
      ? `Call started${info.app ? ` in ${info.app}` : ""}`
      : info.start !== undefined
        ? `${startsIn(info.start)}${info.app ? ` · ${info.app}` : ""}`
        : "Meeting";
  const who = [info.client, info.people.length ? peopleLine(info.people) : undefined].filter(Boolean).join(" · ");

  return (
    <main className="prompt">
      <div className="drag prompt-drag" />
      <button className="prompt-close icon-btn" aria-label="Not now" title="Not now (Esc)" onClick={() => act("dismiss")}>
        ×
      </button>
      <div className="eyebrow">{eyebrow}</div>
      <h1 className="prompt-title">{info.title}</h1>
      {who && <p className="muted small prompt-who">{who}</p>}
      <div className="row">
        <button className="btn primary" disabled={busy} onClick={() => act("start")}>
          {info.checkFirst ? "Check and start…" : "Start Derek"}
        </button>
        {!info.checkFirst && (
          <button className="btn" disabled={busy} onClick={() => act("details")}>
            Change details…
          </button>
        )}
      </div>
    </main>
  );
}

function peopleLine(people: string[]): string {
  if (people.length <= 2) return `with ${people.join(" and ")}`;
  return `with ${people[0]} and ${people.length - 1} others`;
}
