import { useEffect, useState } from "react";
import { api, type ClientHistory, type ContextDoc } from "./api.js";
import { thisDevice } from "./platform.js";

interface Props {
  client: string;
  localOnly: boolean;
  docs: ContextDoc[];
  setDocs(docs: ContextDoc[]): void;
  usePrevious: boolean;
  setUsePrevious(v: boolean): void;
  /** The template treats documents as requirements to cover (e.g. a position description). */
  requirements: boolean;
}

/** What Derek reads before the meeting: earlier meetings with this client, and attached documents. */
export function MeetingContext({ client, localOnly, docs, setDocs, usePrevious, setUsePrevious, requirements }: Props) {
  const [history, setHistory] = useState<ClientHistory>();
  const [pasting, setPasting] = useState(false);
  const [pasteName, setPasteName] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [problems, setProblems] = useState<string[]>([]);

  useEffect(() => {
    const c = client.trim();
    if (!c) return setHistory(undefined);
    const t = setTimeout(() => void api().clientHistory(c).then(setHistory), 300);
    return () => clearTimeout(t);
  }, [client]);

  const attach = async () => {
    const got = await api().chooseContext();
    const ok = got.filter((d): d is ContextDoc => "text" in d);
    setProblems(got.filter((d): d is { name: string; error: string } => "error" in d).map((d) => d.error));
    const names = new Set(docs.map((d) => d.name));
    setDocs([...docs, ...ok.filter((d) => !names.has(d.name))]);
  };

  const addPaste = () => {
    const text = pasteText.trim();
    if (!text) return;
    setDocs([...docs, { name: pasteName.trim() || `Notes ${docs.length + 1}`, text }]);
    setPasteName("");
    setPasteText("");
    setPasting(false);
  };

  const last = history?.meetings[0];

  return (
    <div className="context">
      <div className="context-title">Before the meeting</div>

      {history && last && (
        <label className="prior">
          <input type="checkbox" checked={usePrevious} onChange={(e) => setUsePrevious(e.target.checked)} />
          <span>
            Pick up from <b>{last.title}</b> on {fmtDate(last.startedAt)}
            {history.meetings.length > 1 && ` and ${history.meetings.length - 1} earlier`}
            <span className="muted small block">
              {history.facts > 0 ? `${history.facts} ${history.facts === 1 ? "fact" : "facts"} already known` : "No facts recorded yet"}
              {history.briefs > 0 && ` · ${history.briefs === 1 ? "its brief" : `${history.briefs} briefs`} as background`}. Derek won't ask for these again.
            </span>
          </span>
        </label>
      )}

      {docs.length > 0 && (
        <ul className="docs">
          {docs.map((d, i) => (
            <li key={`${d.name}-${i}`}>
              <span className="doc-name">{d.name}</span>
              <span className="muted small">{words(d.text)}</span>
              <button className="icon-btn bad" title="Remove" aria-label={`Remove ${d.name}`} onClick={() => setDocs(docs.filter((_, j) => j !== i))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {problems.map((p) => (
        <p key={p} className="hint bad-text">
          {p}
        </p>
      ))}

      {pasting ? (
        <div className="paste">
          <input value={pasteName} placeholder="Name, e.g. Email from Sam" onChange={(e) => setPasteName(e.target.value)} />
          <textarea rows={6} value={pasteText} placeholder="Paste the client's brief, an email, or your own notes" onChange={(e) => setPasteText(e.target.value)} autoFocus />
          <div className="row">
            <button className="btn" disabled={!pasteText.trim()} onClick={addPaste}>
              Add
            </button>
            <button className="link" onClick={() => setPasting(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="row">
          <button className="btn" onClick={() => void attach()}>
            Attach documents…
          </button>
          <button className="btn" onClick={() => setPasting(true)}>
            Paste text
          </button>
        </div>
      )}
      <p className="muted small">
        {requirements
          ? "Attach the position description (PDF, Word or text). Derek turns its requirements into a checklist, and makes sure you get an example for each before the interview ends. Put the candidate's name in Client to link later interviews."
          : "A client's brief, an RFP, an email thread: PDF, Word or text. Derek reads it at the start, so it asks about what the document leaves open instead of what it already says."}
        {localOnly ? ` This name is local-only, so documents stay on ${thisDevice()}.` : " Documents go to your AI model with the meeting."}
      </p>
    </div>
  );
}

function fmtDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function words(text: string): string {
  const n = text.split(/\s+/).filter(Boolean).length;
  return n > 1000 ? `${(n / 1000).toFixed(1)}k words` : `${n} words`;
}
