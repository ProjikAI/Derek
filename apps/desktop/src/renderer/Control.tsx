import { useCallback, useEffect, useRef, useState } from "react";
import type { Template } from "@just-the-ba/engine";
import {
  api,
  type AppStatus,
  type CalendarStatus,
  type ContextDoc,
  type MeetingPrefill,
  type SessionRow,
  type Settings,
  type TemplateEntry,
  type WhisperModelId,
} from "./api.js";
import { CalendarSettings, UpNext } from "./Calendar.js";
import { MeetingContext } from "./MeetingContext.js";
import { AiModels } from "./AiModels.js";
import { hotkeyLabel, setPlatform, thisDevice } from "./platform.js";
import { blankTemplate, TemplateEditor } from "./TemplateEditor.js";

const MODELS: { id: WhisperModelId; label: string }[] = [
  { id: "base.en", label: "base.en · 148 MB · fast" },
  { id: "small.en", label: "small.en · 488 MB · more accurate" },
  { id: "medium.en", label: "medium.en · 1.5 GB · most accurate, slow" },
  { id: "small", label: "small · 488 MB · other languages" },
];

function mb(n: number): string {
  return `${Math.round(n / 1_000_000)} MB`;
}

function elapsed(since: number): string {
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function Dot({ ok, warn }: { ok: boolean; warn?: boolean }) {
  return <span className={`dot ${ok ? "dot-ok" : warn ? "dot-warn" : "dot-bad"}`} aria-hidden />;
}

function Meter({ level, label, state }: { level: number; label: string; state: string }) {
  const pct = Math.min(100, Math.round(Math.sqrt(level) * 220));
  const on = state === "on";
  return (
    <div className="meter-row">
      <span className="meter-label">{label}</span>
      <div className="meter" role="meter" aria-label={`${label} level`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="meter-fill" style={{ width: on ? `${pct}%` : "0%" }} />
      </div>
      <span className={`meter-state ${on ? "" : "bad"}`}>{state === "on" ? "" : state}</span>
    </div>
  );
}

export function Control() {
  const [st, setSt] = useState<AppStatus>();
  const [settings, setSettings] = useState<Settings>();
  const [templates, setTemplates] = useState<TemplateEntry[]>([]);
  const [editing, setEditing] = useState<{ template: Template; isNew: boolean; source?: TemplateEntry["source"] }>();
  const [sessions, setSessions] = useState<SessionRow[] | undefined>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [client, setClient] = useState("");
  const [templateId, setTemplateId] = useState<string>();
  const [docs, setDocs] = useState<ContextDoc[]>([]);
  const [usePrevious, setUsePrevious] = useState(true);
  const [aiOpen, setAiOpen] = useState(false);
  const [cal, setCal] = useState<CalendarStatus>();
  const [eventId, setEventId] = useState<string>();
  const [, tick] = useState(0);

  // Documents taken off the form when it switched to another meeting, one batch per earlier
  // draft, kept until you put them back or discard them (starting a meeting doesn't clear them).
  const [setAside, setSetAside] = useState<{ id: number; from: string; docs: ContextDoc[] }[]>([]);
  // The form as it is now, for applyPrefill (which is set up once).
  const draft = useRef({ title, client, eventId, docs });
  draft.current = { title, client, eventId, docs };

  /**
   * Fill the new-meeting form in from a calendar meeting. Documents you attached stay only if
   * they're for this meeting: the same calendar meeting, or a form that was empty apart from
   * them. Otherwise they're set aside, so one client's documents don't go into another's meeting.
   */
  const applyPrefill = useCallback((p: MeetingPrefill | null | undefined) => {
    if (!p) return;
    const cur = draft.current;
    const mine = cur.docs.filter((x) => x.name !== "Calendar invite");
    const forThisMeeting = cur.eventId === p.eventId || (!cur.eventId && !cur.title.trim() && !cur.client.trim());
    const invite = p.doc ? [p.doc] : [];
    setTitle(p.title);
    setClient(p.client ?? "");
    setEventId(p.eventId);
    if (forThisMeeting || mine.length === 0) {
      setDocs([...mine, ...invite]);
    } else {
      setDocs(invite);
      const from = cur.client.trim() || cur.title.trim();
      setSetAside((b) => [...b, { id: Date.now() + Math.random(), from, docs: mine }]);
    }
  }, []);

  useEffect(() => {
    void api().status().then(setSt);
    void api().getSettings().then(setSettings);
    void api().templates().then(setTemplates);
    void api().calendar().then(setCal);
    const offS = api().onStatus(setSt);
    const offE = api().onError(setError);
    const offC = api().onCalendar(setCal);
    const offP = api().onPrefill(applyPrefill);
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => {
      offS();
      offE();
      offC();
      offP();
      clearInterval(t);
    };
  }, [applyPrefill]);

  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setError(undefined);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(err));
    } finally {
      setBusy(false);
    }
  }, []);

  const save = (patch: Partial<Settings>) => void api().setSettings(patch).then(setSettings);

  if (!st || !settings) return <p className="muted pad">Loading…</p>;

  if (editing) {
    return (
      <TemplateEditor
        initial={editing.template}
        isNew={editing.isNew}
        source={editing.source}
        onCancel={() => setEditing(undefined)}
        onSave={async (t) => {
          const saved = await api().saveTemplate(editing.isNew ? { ...t, id: "" } : t);
          setTemplates(await api().templates());
          if (editing.isNew) setTemplateId(saved.id);
          setEditing(undefined);
        }}
      />
    );
  }

  const strip = ({ source: _s, ...t }: TemplateEntry): Template => structuredClone(t);
  const w = st.whisper;
  const whisperOk = !!w.binary && w.modelPresent;
  const live = st.session;
  setPlatform(st.platform);
  const isMac = st.platform === "darwin";
  const isWin = st.platform === "win32";

  const start = (simulate?: string) =>
    run(async () => {
      await api().start({
        title: title || (simulate ? "Test with a recording" : ""),
        client,
        templateId: templateId ?? settings.defaultTemplate,
        simulate,
        context: docs,
        usePrevious,
        calendarEventId: simulate ? undefined : eventId,
      });
      setDocs([]);
      setEventId(undefined);
    });
  const localOnly = !!client.trim() && settings.localOnlyClients.some((c) => c.toLowerCase() === client.trim().toLowerCase());

  return (
    <main className="control">
      <header className="top">
        <img className="avatar" src="./derek.png" alt="" width={44} height={44} />
        <div>
          <h1>Derek</h1>
          <p className="muted">One good question at a time, then the brief.</p>
        </div>
      </header>

      {error && (
        <div className="error" role="alert">
          {error}
          <button className="link" onClick={() => setError(undefined)}>
            Dismiss
          </button>
        </div>
      )}

      {live ? (
        <section className="card live">
          <div className="row between">
            <div>
              <div className="eyebrow">{live.paused ? "Paused" : "In a meeting"}</div>
              <h2>{live.title}</h2>
            </div>
            <div className="clock">{elapsed(live.startedAt)}</div>
          </div>
          <Meter label="You" level={st.stats?.level.mic ?? 0} state={st.capture.mic} />
          <Meter label={live.simulate ? `Call (${live.simulate})` : "Call"} level={st.stats?.level.system ?? 0} state={st.capture.system} />
          {st.capture.system !== "on" && st.capture.system !== "starting" && isMac && (
            <p className="hint">
              No call audio. Allow Derek under <b>Screen &amp; System Audio Recording</b>, then start again.{" "}
              <button className="link" onClick={() => void api().openPrivacy("screen")}>
                Open settings
              </button>
            </p>
          )}
          {st.capture.system !== "on" && st.capture.system !== "starting" && !isMac && (
            <p className="hint">No call audio. Derek hears what plays on your default speakers or headset: check your call app uses that device, then start again.</p>
          )}
          {st.stats && (
            <p className="muted small">
              {st.stats.utterances} lines transcribed
              {st.stats.lastLatencyMs !== undefined && ` · Whisper ${(st.stats.lastLatencyMs / 1000).toFixed(1)} s`}
              {st.stats.queue > 1 && ` · ${st.stats.queue} waiting`}
              {st.stats.dropped.echo > 0 && ` · ${st.stats.dropped.echo} echoes removed`}
            </p>
          )}
          <div className="row">
            <button className="btn primary" disabled={st.ending || busy} onClick={() => void run(() => api().end())}>
              {st.ending ? "Writing the brief…" : "End and write brief"}
            </button>
          </div>
        </section>
      ) : (
        <section className="card">
          <h2>New meeting</h2>
          <UpNext cal={cal} selected={eventId} onUse={(e) => void run(async () => applyPrefill(await api().calendarPrefill(e.id)))} />
          <label className="field">
            Title
            <input value={title} placeholder="Discovery call" onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="field">
            Client <span className="muted">(Derek remembers earlier meetings with the same client)</span>
            <input value={client} placeholder="Acme" onChange={(e) => setClient(e.target.value)} />
          </label>
          <label className="field">
            Template
            <select value={templateId ?? settings.defaultTemplate} onChange={(e) => setTemplateId(e.target.value)}>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          {setAside.map((batch) => (
            <p className="hint" key={batch.id}>
              {batch.docs.length === 1 ? `"${batch.docs[0]!.name}"` : `${batch.docs.length} documents`} {batch.from ? `from your ${batch.from} draft` : "from an earlier draft"}{" "}
              {batch.docs.length === 1 ? "was taken off, so it doesn't" : "were taken off, so they don't"} go into this meeting.{" "}
              <button
                className="link"
                onClick={() => {
                  setDocs((d) => [...d, ...batch.docs]);
                  setSetAside((all) => all.filter((x) => x.id !== batch.id));
                }}
              >
                Put back
              </button>{" "}
              <button
                className="link bad"
                onClick={() => {
                  if (confirm(`Discard ${batch.docs.length === 1 ? `"${batch.docs[0]!.name}"` : `these ${batch.docs.length} documents`}? Anything you pasted can't be got back.`))
                    setSetAside((all) => all.filter((x) => x.id !== batch.id));
                }}
              >
                Discard
              </button>
            </p>
          ))}
          <MeetingContext
            client={client}
            localOnly={localOnly}
            docs={docs}
            setDocs={setDocs}
            usePrevious={usePrevious}
            setUsePrevious={setUsePrevious}
            requirements={templates.find((t) => t.id === (templateId ?? settings.defaultTemplate))?.documents === "requirements"}
          />
          <div className="row">
            <button className="btn primary" disabled={!whisperOk || busy || st.ending} onClick={() => void start()}>
              {w.state === "starting" ? "Starting Whisper…" : "Start meeting"}
            </button>
            <button
              className="btn"
              disabled={!whisperOk || busy || st.ending}
              title="Plays an audio file as the other side of the call, to try the app without a meeting"
              onClick={() =>
                void (async () => {
                  const file = await api().chooseRecording();
                  if (file) await start(file);
                })()
              }
            >
              Try with a recording…
            </button>
          </div>
          {!whisperOk && (
            <p className="hint">
              {!w.binary
                ? "Before your first meeting, install Whisper (see Setup below)."
                : st.download
                  ? "Downloading the speech model. Start meeting turns on when it finishes."
                  : "Before your first meeting, download the speech model: click Download under Setup below."}
            </p>
          )}
          <p className="muted small">
            Or press {hotkeyLabel(settings.hotkeys.start ?? "")} anywhere. Use headphones if you can: the app removes your speakers' echo, but headphones are cleaner.
          </p>
        </section>
      )}

      {/* Open until the app can run a meeting; after that, folded away with a one-line summary. */}
      <details className="card setup" open={!whisperOk || undefined}>
        <summary>
          <h2>Setup</h2>
          {whisperOk && (
            <span className="setup-summary small">
              <Dot ok /> Ready
              <span className="muted">
                {" · "}
                {settings.whisper.model}
                {" · "}
                {st.ai.summary}
              </span>
            </span>
          )}
        </summary>

        <div className="check">
          <Dot ok={!!w.binary} />
          <div className="check-body">
            <div className="check-title">Whisper (speech to text, on {thisDevice()})</div>
            {w.binary ? (
              <div className="muted small mono">{w.binary}</div>
            ) : (
              <>
                {isMac ? (
                  <p className="small">
                    Speech to text comes with Derek but is missing from this copy. Download Derek again, or in Terminal run: <code>brew install whisper-cpp</code>
                  </p>
                ) : isWin ? (
                  <p className="small">Speech to text comes with Derek but is missing from this copy. Reinstall Derek, or choose whisper-server.exe.</p>
                ) : (
                  <p className="small">Install whisper.cpp, then choose its whisper-server program.</p>
                )}
                <div className="row">
                  <button className="btn" onClick={() => void api().status().then(setSt)}>
                    Check again
                  </button>
                  <button className="btn" onClick={() => void api().chooseWhisperServer().then(setSettings)}>
                    Choose whisper-server…
                  </button>
                </div>
              </>
            )}
            {w.state === "error" && <p className="bad small">{w.error}</p>}
          </div>
        </div>

        <div className="check">
          <Dot ok={w.modelPresent} warn={!!st.download} />
          <div className="check-body">
            <div className="check-title">Speech model</div>
            <div className="row">
              <select
                value={settings.whisper.model}
                disabled={!!st.download || !!live}
                onChange={(e) => save({ whisper: { ...settings.whisper, model: e.target.value as WhisperModelId } })}
              >
                {MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              {!w.modelPresent && !st.download && (
                <button className="btn primary" onClick={() => void run(() => api().downloadModel(settings.whisper.model))}>
                  Download ({MODELS.find((m) => m.id === settings.whisper.model)?.label.split(" · ")[1]})
                </button>
              )}
            </div>
            {st.download && (
              <div className="progress-row">
                <progress max={st.download.total || 1} value={st.download.received} />
                <span className="small muted">
                  {mb(st.download.received)} of {mb(st.download.total)}
                </span>
                <button className="link" onClick={() => void api().cancelDownload()}>
                  Cancel
                </button>
              </div>
            )}
            {st.downloadError && <p className="bad small">Download failed: {st.downloadError}</p>}
            {w.modelPresent && <div className="muted small">Downloaded. Audio never leaves {thisDevice()}.</div>}
          </div>
        </div>

        <div className="check">
          <Dot ok={st.ai.ready} warn={!st.ai.none} />
          <div className="check-body">
            <div className="check-title">AI models (for the questions and brief)</div>
            <div className="row small">
              <span className="muted">{st.ai.summary}</span>
              <button
                className="link"
                onClick={() => {
                  setAiOpen(true);
                  setTimeout(() => document.getElementById("ai-models")?.scrollIntoView({ behavior: "smooth" }), 50);
                }}
              >
                {st.ai.none ? "Set up" : "Change"}
              </button>
            </div>
            {st.ai.none && <p className="muted small">Without a model Derek uses its offline rules, which are much less specific.</p>}
          </div>
        </div>

        {isWin && (
          <div className="check">
            <Dot ok={st.capture.mic === "on"} warn />
            <div className="check-body">
              <div className="check-title">Permissions</div>
              <p className="muted small">
                If Derek can't hear you, turn on <b>Microphone access</b> and <b>Let desktop apps access your microphone</b> in Windows settings, then start again.
              </p>
              <div className="row">
                <button className="btn" onClick={() => void api().openPrivacy("microphone")}>
                  Microphone settings
                </button>
              </div>
            </div>
          </div>
        )}
        {isMac && (
          <div className="check">
            <Dot ok={st.capture.mic === "on" && st.capture.system === "on"} warn />
            <div className="check-body">
              <div className="check-title">Permissions</div>
              <p className="muted small">
                macOS asks the first time you start a meeting. If you said no, allow <b>Derek</b> under Microphone and under Screen &amp; System Audio Recording, then quit and reopen the app.
              </p>
              <div className="row">
                <button className="btn" onClick={() => void api().openPrivacy("microphone")}>
                  Microphone settings
                </button>
                <button className="btn" onClick={() => void api().openPrivacy("screen")}>
                  System audio settings
                </button>
              </div>
            </div>
          </div>
        )}
      </details>

      <details className="card">
        <summary>
          <h2>Calendar</h2>
          <span className="setup-summary small muted">
            {cal?.sources.length ? `${cal.sources.length} ${cal.sources.length === 1 ? "calendar" : "calendars"}` : "Not set up"}
          </span>
        </summary>
        <CalendarSettings cal={cal} setCal={setCal} settings={settings} setSettings={setSettings} run={run} busy={busy} />
      </details>

      <details className="card" id="ai-models" open={aiOpen} onToggle={(e) => setAiOpen((e.target as HTMLDetailsElement).open)}>
        <summary>
          <h2>AI models</h2>
          <span className="setup-summary small muted">{st.ai.summary}</span>
        </summary>
        {/* Only while open: loading model lists reads keys, and a Keychain prompt must never appear unasked. */}
        {aiOpen && <AiModels ai={st.ai} busy={busy} run={run} />}
      </details>

      <details className="card">
        <summary>
          <h2>Settings</h2>
        </summary>
        <label className="field">
          Default template
          <select value={settings.defaultTemplate} onChange={(e) => save({ defaultTemplate: e.target.value })}>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Delete meetings after (days)
          <input type="number" min={1} value={settings.retentionDays} onChange={(e) => save({ retentionDays: Math.max(1, Number(e.target.value) || 1) })} />
        </label>
        <label className="field">
          End a meeting after this many minutes of silence
          <input type="number" min={1} value={settings.idleEndMinutes} onChange={(e) => save({ idleEndMinutes: Math.max(1, Number(e.target.value) || 1) })} />
        </label>
        <label className="field">
          Local-only clients, one per line <span className="muted">(only models on {thisDevice()} are used)</span>
          <textarea
            rows={3}
            defaultValue={settings.localOnlyClients.join("\n")}
            onBlur={(e) => save({ localOnlyClients: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) })}
          />
        </label>
        <label className="check-inline">
          <input type="checkbox" checked={settings.recordSegments} onChange={(e) => save({ recordSegments: e.target.checked })} />
          Save transcripts for the replay harness
        </label>
        <p className="muted small">Briefs are saved to {st.exportDir}.</p>
      </details>

      <details className="card">
        <summary>
          <h2>Templates</h2>
        </summary>
        <p className="muted small">
          A template is the checklist Derek works through: the areas to cover, how much each matters, and guidance for the AI. Edit the built-in ones or make your own.
        </p>
        <ul className="templates">
          {templates.map((t) => (
            <li key={t.id}>
              <div className="tpl-text">
                <div className="tpl-name">
                  {t.name}
                  <span className={`badge badge-${t.source}`}>{t.source === "built-in" ? "Built-in" : t.source === "edited" ? "Edited" : "Yours"}</span>
                  {settings.defaultTemplate === t.id && <span className="badge">Default</span>}
                </div>
                <div className="muted small">
                  {t.dimensions.length} areas · {t.dimensions.reduce((n, d) => n + d.slots.length, 0)} things to find out
                  {t.description ? ` · ${t.description}` : ""}
                </div>
              </div>
              <div className="tpl-actions">
                <button className="link" disabled={!!live} onClick={() => setEditing({ template: strip(t), isNew: false, source: t.source })}>
                  Edit
                </button>
                <button className="link" onClick={() => setEditing({ template: { ...strip(t), id: "", name: `${t.name} (copy)` }, isNew: true })}>
                  Duplicate
                </button>
                {t.source === "edited" && (
                  <button
                    className="link"
                    onClick={() =>
                      void run(async () => {
                        if (!confirm(`Reset "${t.name}" to the original? Your changes to it will be lost.`)) return;
                        await api().deleteTemplate(t.id);
                        setTemplates(await api().templates());
                      })
                    }
                  >
                    Reset
                  </button>
                )}
                {t.source === "custom" && (
                  <button
                    className="link bad"
                    onClick={() =>
                      void run(async () => {
                        if (!confirm(`Delete "${t.name}"? Past meetings keep their briefs.`)) return;
                        await api().deleteTemplate(t.id);
                        setTemplates(await api().templates());
                        setSettings(await api().getSettings());
                        if (templateId === t.id) setTemplateId(undefined);
                      })
                    }
                  >
                    Delete
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
        <div className="row">
          <button className="btn" onClick={() => setEditing({ template: blankTemplate(), isNew: true })}>
            + New template
          </button>
        </div>
      </details>

      <details
        className="card"
        onToggle={(e) => {
          if ((e.target as HTMLDetailsElement).open && !sessions) void run(async () => setSessions(await api().sessions()));
        }}
      >
        <summary>
          <h2>Past meetings</h2>
        </summary>
        {sessions?.length === 0 && <p className="muted small">None yet.</p>}
        <ul className="sessions">
          {sessions?.map((s) => (
            <li key={s.id}>
              <span>
                {new Date(s.startedAt).toLocaleDateString()} · {s.title}
                {s.client ? ` · ${s.client}` : ""}
              </span>
              <button
                className="link bad"
                onClick={() =>
                  void run(async () => {
                    await api().deleteSession(s.id);
                    setSessions((x) => x?.filter((r) => r.id !== s.id));
                  })
                }
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
        <div className="row">
          <button className="btn" onClick={() => void api().openBriefs()}>
            Open briefs folder
          </button>
          <button className="btn" onClick={() => void api().openLog()}>
            Open log
          </button>
        </div>
      </details>
    </main>
  );
}
