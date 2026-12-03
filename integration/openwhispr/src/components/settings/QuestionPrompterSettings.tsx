// Settings section for the question prompter, rendered inside OpenWhispr's SettingsPage.
// Talks to the main process through the qp* methods added to OpenWhispr's preload.
import { useEffect, useState } from "react";

interface Settings {
  enabled: boolean;
  defaultTemplate: string;
  models: { fast: string; slow: string; brief: string };
  retentionDays: number;
  keepAudioByDefault: boolean;
  recordSegments: boolean;
  localOnlyClients: string[];
  exportDir: string | null;
  idleEndMinutes: number;
}

interface SessionRow {
  id: string;
  title: string;
  client?: string;
  startedAt: number;
}

type QpApi = {
  qpGetSettings(): Promise<Settings>;
  qpSetSettings(patch: Partial<Settings>): Promise<Settings>;
  qpSetApiKey(key: string): Promise<void>;
  qpListSessions(): Promise<SessionRow[]>;
  qpDeleteSession(id: string): Promise<void>;
  qpStartSession(opts: { title?: string; templateId?: string; client?: string }): Promise<unknown>;
};

const api = (window as unknown as { electronAPI: QpApi }).electronAPI;

const TEMPLATES = [
  ["technical", "Technical engagement"],
  ["ai-delivery", "AI delivery"],
  ["fractional-cto", "Fractional CTO"],
  ["code-review", "Code review"],
  ["fund-admin", "Fund administration"],
] as const;

export default function QuestionPrompterSettings() {
  const [s, setS] = useState<Settings>();
  const [key, setKey] = useState("");
  const [keySaved, setKeySaved] = useState(false);
  const [sessions, setSessions] = useState<SessionRow[]>([]);

  useEffect(() => {
    void api.qpGetSettings().then(setS);
    void api.qpListSessions().then(setSessions);
  }, []);

  if (!s) return null;
  const update = (patch: Partial<Settings>) => void api.qpSetSettings(patch).then(setS);

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold">Question prompter</h3>
        <p className="text-xs text-muted-foreground">
          Shows one well-timed question during meetings and writes a discovery brief afterwards. Audio is never kept unless you turn it on for a session.
        </p>
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={s.enabled} onChange={(e) => update({ enabled: e.target.checked })} />
        Prompt questions during meetings
      </label>

      <label className="flex flex-col gap-1 text-sm">
        Default template
        <select className="rounded border px-2 py-1" value={s.defaultTemplate} onChange={(e) => update({ defaultTemplate: e.target.value })}>
          {TEMPLATES.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>

      <div className="flex flex-col gap-1 text-sm">
        Anthropic API key (stored in the macOS Keychain)
        <div className="flex gap-2">
          <input className="flex-1 rounded border px-2 py-1" type="password" value={key} placeholder={keySaved ? "Saved" : "sk-ant-…"} onChange={(e) => setKey(e.target.value)} />
          <button
            className="rounded border px-3 py-1"
            disabled={!key}
            onClick={() =>
              void api.qpSetApiKey(key).then(() => {
                setKey("");
                setKeySaved(true);
              })
            }
          >
            Save
          </button>
        </div>
        <span className="text-xs text-muted-foreground">Without a key the prompter uses its offline rules, which are much less specific.</span>
      </div>

      <div className="grid grid-cols-3 gap-2 text-sm">
        {(["fast", "slow", "brief"] as const).map((k) => (
          <label key={k} className="flex flex-col gap-1">
            {k === "fast" ? "Fast loop model" : k === "slow" ? "Question model" : "Brief model"}
            <input className="rounded border px-2 py-1" value={s.models[k]} onChange={(e) => update({ models: { ...s.models, [k]: e.target.value } })} />
          </label>
        ))}
      </div>

      <label className="flex flex-col gap-1 text-sm">
        Delete sessions after (days)
        <input className="w-24 rounded border px-2 py-1" type="number" min={1} value={s.retentionDays} onChange={(e) => update({ retentionDays: Math.max(1, Number(e.target.value)) })} />
      </label>

      <label className="flex flex-col gap-1 text-sm">
        Local-only clients (one per line): never sent to cloud models
        <textarea
          className="rounded border px-2 py-1"
          rows={3}
          value={s.localOnlyClients.join("\n")}
          onChange={(e) => update({ localOnlyClients: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) })}
        />
      </label>

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={s.keepAudioByDefault} onChange={(e) => update({ keepAudioByDefault: e.target.checked })} />
        Keep meeting audio by default (off: audio is streamed and discarded)
      </label>

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={s.recordSegments} onChange={(e) => update({ recordSegments: e.target.checked })} />
        Record live transcript events for the replay harness
      </label>

      <div className="text-sm">
        <div className="mb-1 font-medium">Saved sessions</div>
        {sessions.length === 0 && <div className="text-xs text-muted-foreground">None yet.</div>}
        <ul className="space-y-1">
          {sessions.map((row) => (
            <li key={row.id} className="flex items-center justify-between gap-2">
              <span>
                {new Date(row.startedAt).toLocaleDateString()} · {row.title}
                {row.client ? ` · ${row.client}` : ""}
              </span>
              <button className="text-xs text-red-600" onClick={() => void api.qpDeleteSession(row.id).then(() => setSessions((x) => x.filter((r) => r.id !== row.id)))}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
