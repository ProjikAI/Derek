import { useState } from "react";
import { api, type CalendarStatus, type EventSummary, type Settings } from "./api.js";
import { isMac, isWindows } from "./platform.js";

const APP_NAMES: Record<string, string> = { zoom: "Zoom", teams: "Teams", meet: "Google Meet", webex: "Webex" };

function time(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function day(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  if (d.toDateString() === today.toDateString()) return "";
  if (d.toDateString() === tomorrow.toDateString()) return "Tomorrow ";
  return `${d.toLocaleDateString([], { weekday: "short" })} `;
}

function ago(ms: number): string {
  const min = Math.round((Date.now() - ms) / 60_000);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
}

/** Upcoming meetings at the top of the New meeting card, to fill the form in with one click. */
export function UpNext({ cal, selected, onUse }: { cal?: CalendarStatus; selected?: string; onUse(e: EventSummary): void }) {
  if (!cal || !cal.sources.length) return null;
  // Today's and tomorrow's, up to four.
  const today = new Date();
  const endOfTomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 2).getTime();
  const list = cal.upcoming.filter((e) => e.start < endOfTomorrow).slice(0, 4);
  return (
    <div className="upnext">
      <div className="context-title">From your calendar</div>
      {list.length === 0 && <p className="muted small">No more meetings today or tomorrow.</p>}
      <ul className="upnext-list">
        {list.map((e) => {
          const now = e.start <= Date.now();
          return (
            <li key={e.id} className={selected === e.id ? "selected" : undefined}>
              <span className="upnext-time">{now ? "Now" : `${day(e.start)}${time(e.start)}`}</span>
              <span className="upnext-text">
                <span className="upnext-title">{e.title}</span>
                <span className="muted small">{[e.client, e.app && APP_NAMES[e.app], e.people.length ? `${e.people.length} ${e.people.length === 1 ? "other" : "others"}` : undefined].filter(Boolean).join(" · ")}</span>
              </span>
              <button className="link" onClick={() => onUse(e)}>
                {selected === e.id ? "Filled in" : "Use"}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface Props {
  cal?: CalendarStatus;
  setCal(c: CalendarStatus): void;
  settings: Settings;
  setSettings(s: Settings): void;
  run(fn: () => Promise<unknown>): Promise<void>;
  busy: boolean;
}

/** The Calendar card: which calendars Derek reads, and when he pops up. */
export function CalendarSettings({ cal, setCal, settings, setSettings, run, busy }: Props) {
  const [name, setName] = useState("");
  const [link, setLink] = useState("");
  const [adding, setAdding] = useState(false);
  const c = settings.calendar;
  // Send only what changed, so this window's copy of the settings can't undo anything else.
  const setC = (patch: Partial<Settings["calendar"]>) => void api().setSettings({ calendar: patch }).then(setSettings);
  // After a change to which calendars are read, pick up the saved settings too.
  const changed = async (next: Promise<CalendarStatus>) => {
    setCal(await next);
    setSettings(await api().getSettings());
  };
  const mac = isMac();

  const add = () =>
    run(async () => {
      setAdding(true);
      try {
        await changed(api().addCalendar(name, link));
        setName("");
        setLink("");
      } finally {
        setAdding(false);
      }
    });

  return (
    <>
      <p className="muted small">
        Derek can read your calendar to fill in each meeting's title, client and agenda, and pop up just before a meeting or when you join a call.
      </p>

      <div className="context-title">Calendars</div>
      {cal?.sources.length ? (
        <ul className="sessions">
          {cal.sources.map((s) => (
            <li key={s.id}>
              <span>
                <b>{s.name}</b>
                <span className={`small ${s.error ? "bad" : "muted"}`}>
                  {" · "}
                  {s.error ? s.error : s.checkedAt ? `${s.meetings ?? 0} events in the next two days · checked ${ago(s.checkedAt)}` : "checking…"}
                </span>
              </span>
              {s.kind === "link" ? (
                <button
                  className="link bad"
                  onClick={() =>
                    void run(async () => {
                      if (!confirm(`Stop reading "${s.name}"?`)) return;
                      await changed(api().removeCalendar(s.id));
                    })
                  }
                >
                  Remove
                </button>
              ) : (
                <button className="link" onClick={() => void run(() => changed(api().setMacCalendar(false)))}>
                  Turn off
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">None yet.</p>
      )}

      {mac && !c.useMac && (
        <div className="check">
          <div className="check-body">
            <div className="check-title">This Mac's Calendar app</div>
            <p className="muted small">
              Reads every calendar in the Calendar app, including Google, Outlook (Microsoft 365) and iCloud accounts you've added to it. New meetings show up straight away. macOS asks you to allow it.
            </p>
            <div className="row">
              <button className="btn" disabled={busy || !cal?.mac.available} onClick={() => void run(() => changed(api().setMacCalendar(true)))}>
                Use this Mac's calendars
              </button>
              {cal && !cal.mac.available && <span className="muted small">Not in this copy of Derek.</span>}
            </div>
          </div>
        </div>
      )}
      {mac && c.useMac && cal?.mac.access === "denied" && (
        <p className="hint">
          Derek isn't allowed to read your calendars. Allow <b>Derek</b> under Calendars, with Full Access, then click Check now.{" "}
          <button className="link" onClick={() => void api().openPrivacy("calendars")}>
            Open settings
          </button>
        </p>
      )}

      <div className="check">
        <div className="check-body">
          <div className="check-title">Add a calendar link</div>
          <p className="muted small">
            Paste your calendar's private iCal link. It works for Google, Outlook and Apple calendars on any computer, and Derek keeps it in {mac ? "your Keychain" : "your system's encrypted storage"}.
          </p>
          <label className="field">
            Link
            <input value={link} placeholder="https://… or webcal://…" spellCheck={false} onChange={(e) => setLink(e.target.value)} />
          </label>
          <label className="field">
            Name <span className="muted">(optional)</span>
            <input value={name} placeholder="Work" onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="row">
            <button className="btn" disabled={busy || !link.trim()} onClick={() => void add()}>
              {adding ? "Checking the link…" : "Add calendar"}
            </button>
          </div>
          <details className="help">
            <summary className="small">Where do I find the link?</summary>
            <dl className="small">
              <dt>Google Calendar</dt>
              <dd>
                On the web, open Settings, choose your calendar under <b>Settings for my calendars</b>, then copy <b>Secret address in iCal format</b>.
              </dd>
              <dt>Outlook or Microsoft 365</dt>
              <dd>
                In Outlook on the web, open Settings → Calendar → <b>Shared calendars</b>. Under <b>Publish a calendar</b>, choose your calendar and <b>Can view all details</b>, click Publish, then copy the <b>ICS</b> link. Some
                workplaces turn publishing off; ask IT, or use the Mac's Calendar app instead.
              </dd>
              <dt>Apple (iCloud)</dt>
              <dd>
                In the Calendar app, Control-click the calendar, choose <b>Share Calendar</b>, tick <b>Public Calendar</b>, and copy the link. Anyone with that link can see the calendar, so keep it private.
              </dd>
            </dl>
            <p className="muted small">Outlook can take a while to update a published calendar, so a meeting booked in the last few minutes may not show yet.</p>
          </details>
        </div>
      </div>

      <div className="context-title">Pop-ups</div>
      <label className="field">
        Remind me this many minutes before a meeting <span className="muted">(0 for never)</span>
        <input type="number" min={0} max={30} value={c.remindMinutes} onChange={(e) => setC({ remindMinutes: Math.min(30, Math.max(0, Number(e.target.value) || 0)) })} />
      </label>
      <label className="check-inline">
        <input type="checkbox" checked={c.popOnCall} onChange={(e) => setC({ popOnCall: e.target.checked })} />
        Pop up when I join a call in Zoom, Teams, Google Meet or another call app
      </label>
      {c.popOnCall && (
        <label className="check-inline indent">
          <input type="checkbox" checked={c.popUnscheduled} onChange={(e) => setC({ popUnscheduled: e.target.checked })} />
          Also for calls that aren't in my calendar
        </label>
      )}
      {c.popOnCall && cal && !cal.detection.available && <p className="hint">{cal.detection.reason ?? "Derek can't notice calls on this computer."}</p>}
      {c.popOnCall && (isMac() || isWindows()) && (
        <p className="muted small">Derek notices a call when a call app or browser starts using your microphone. He doesn't listen until you click Start Derek.</p>
      )}

      <label className="field">
        Your email addresses, one per line <span className="muted">(people from your organisation aren't treated as the client)</span>
        <textarea
          rows={2}
          defaultValue={c.myEmails.join("\n")}
          placeholder={cal?.me.guessed && cal.me.emails.length ? `Derek thinks: ${cal.me.emails.join(", ")}` : "you@yourcompany.com"}
          onBlur={(e) => setC({ myEmails: e.target.value.split(/[\n,]/).map((x) => x.trim().toLowerCase()).filter((x) => x.includes("@")) })}
        />
      </label>
      {Object.keys(c.clientDomains).length > 0 && (
        <details className="help">
          <summary className="small">Clients Derek recognises by email ({Object.keys(c.clientDomains).length})</summary>
          <ul className="sessions">
            {Object.entries(c.clientDomains).map(([d, client]) => (
              <li key={d}>
                <span>
                  {d} → <b>{client}</b>
                </span>
                <button
                  className="link bad"
                  onClick={() => void api().forgetClientDomain(d).then(setSettings)}
                >
                  Forget
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {cal?.sources.length ? (
        <div className="row">
          <button className="btn" disabled={busy} onClick={() => void run(async () => setCal(await api().refreshCalendar()))}>
            Check now
          </button>
        </div>
      ) : null}
    </>
  );
}
