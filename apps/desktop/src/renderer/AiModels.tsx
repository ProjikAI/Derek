import { useEffect, useState } from "react";
import { api, type AiStatus, type ProviderStatus, type Role } from "./api.js";
import { keyStore, thisDevice } from "./platform.js";

const ROLES: { role: Role; title: string; help: string }[] = [
  { role: "fast", title: "Live notes", help: "Reads every turn as it is said. Pick a fast, cheap model." },
  { role: "slow", title: "Questions", help: "Picks what to ask next, about every 30 seconds. Needs good judgement." },
  { role: "brief", title: "Brief", help: "Writes the brief and email after the meeting. Your best model." },
];

type Test = { state: "running" } | { state: "ok"; ms: number } | { state: "error"; error: string };

interface Props {
  ai: AiStatus;
  busy: boolean;
  run(fn: () => Promise<unknown>): Promise<void>;
}

/** Which provider and model does each job, and the providers' keys and addresses. */
export function AiModels({ ai, busy, run }: Props) {
  const [models, setModels] = useState<Record<string, string[] | { error: string }>>({});
  const [tests, setTests] = useState<Partial<Record<Role, Test>>>({});
  const [adding, setAdding] = useState("");

  const load = async (id: string) => {
    setModels((m) => ({ ...m, [id]: [] }));
    try {
      const list = await api().listModels(id);
      setModels((m) => ({ ...m, [id]: list }));
    } catch (err) {
      setModels((m) => ({ ...m, [id]: { error: clean(err) } }));
    }
  };

  // Fetch each usable provider's model list once, for the pickers.
  useEffect(() => {
    for (const p of ai.providers) {
      const usable = p.keyState !== "none" && (p.kind === "anthropic" || p.url);
      if (usable && !(p.id in models)) void load(p.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ai.providers.map((p) => `${p.id}:${p.keyState}:${p.url}`).join(",")]);

  const test = async (role: Role) => {
    setTests((t) => ({ ...t, [role]: { state: "running" } }));
    const r = await api().testRole(role);
    setTests((t) => ({ ...t, [role]: r.ok ? { state: "ok", ms: r.ms } : { state: "error", error: r.error } }));
  };

  const setRole = (role: Role, provider: string, model: string) => {
    setTests((t) => ({ ...t, [role]: undefined }));
    void run(() => api().setRole(role, { provider, model }));
  };

  return (
    <div className="ai">
      <div className="ai-roles">
        {ROLES.map(({ role, title, help }) => {
          const r = ai.roles[role];
          const p = ai.providers.find((x) => x.id === r.provider);
          const list = models[r.provider];
          const t = tests[role];
          return (
            <div className="ai-role" key={role}>
              <div className="ai-role-head">
                <b>{title}</b>
                <span className="muted small">{help}</span>
              </div>
              <div className="row">
                <select
                  aria-label={`${title} provider`}
                  value={r.provider}
                  onChange={(e) => {
                    const np = ai.providers.find((x) => x.id === e.target.value);
                    setRole(role, e.target.value, np?.defaults?.[role] ?? "");
                  }}
                >
                  {!p && <option value={r.provider}>Choose a provider</option>}
                  {ai.providers.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
                <ModelInput
                  key={`${role}:${r.provider}:${r.model}`}
                  id={`models-${role}`}
                  value={r.model}
                  options={Array.isArray(list) ? list : []}
                  onCommit={(m) => m !== r.model && setRole(role, r.provider, m)}
                />
                <button className="btn" disabled={!!r.problem || t?.state === "running"} onClick={() => void test(role)}>
                  {t?.state === "running" ? "Testing…" : "Test"}
                </button>
              </div>
              {r.problem ? (
                <p className="small warn-text">{r.problem}. Until then this uses the offline rules.</p>
              ) : t?.state === "ok" ? (
                <p className="small ok-text">Works · answered in {(t.ms / 1000).toFixed(1)} s</p>
              ) : t?.state === "error" ? (
                <p className="small bad-text">{t.error}</p>
              ) : r.local ? (
                <p className="small muted">Runs on {thisDevice()}.</p>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="ai-providers">
        <div className="context-title">Providers</div>
        {ai.providers.map((p) => (
          <ProviderCard key={p.id} p={p} models={models[p.id]} reload={() => void load(p.id)} busy={busy} run={run} inUse={ROLES.some(({ role }) => ai.roles[role].provider === p.id)} />
        ))}
        <div className="row">
          <select aria-label="Add a provider" value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">Add a provider…</option>
            {ai.presets.map((x) => (
              <option key={x.kind} value={x.kind}>
                {x.label}
              </option>
            ))}
          </select>
          <button
            className="btn"
            disabled={!adding || busy}
            onClick={() =>
              void run(async () => {
                await api().addProvider(adding);
                setAdding("");
              })
            }
          >
            Add
          </button>
        </div>
        <p className="muted small">
          Ollama and LM Studio run models on {thisDevice()}, so nothing leaves it. Clients on the local-only list use only those; jobs set to a
          cloud provider fall back to the offline rules for them. Keys are kept in {keyStore()}.
        </p>
      </div>
    </div>
  );
}

/** A free-text model id with the provider's list as suggestions. Saves on blur or Enter. */
function ModelInput({ id, value, options, onCommit }: { id: string; value: string; options: string[]; onCommit(v: string): void }) {
  const [v, setV] = useState(value);
  return (
    <>
      <input
        className="grow"
        list={id}
        value={v}
        placeholder="Model id"
        aria-label="Model"
        onChange={(e) => setV(e.target.value)}
        onBlur={() => onCommit(v.trim())}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      <datalist id={id}>
        {options.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
    </>
  );
}

function ProviderCard({
  p,
  models,
  reload,
  busy,
  run,
  inUse,
}: {
  p: ProviderStatus;
  models?: string[] | { error: string };
  reload(): void;
  busy: boolean;
  run(fn: () => Promise<unknown>): Promise<void>;
  inUse: boolean;
}) {
  const [key, setKey] = useState("");
  const [url, setUrl] = useState(p.baseUrl);
  const compatible = p.kind !== "anthropic";
  const keyOptional = !p.needsKey;
  return (
    <div className="provider">
      <div className="row between">
        <div>
          <b>{p.name}</b> {p.local && <span className="badge yours">On {thisDevice()}</span>}
          {p.name !== p.label && <span className="muted small"> · {p.label}</span>}
        </div>
        <button
          className="link bad"
          disabled={busy || inUse}
          title={inUse ? "Choose another provider for its jobs first" : undefined}
          onClick={() => confirm(`Remove ${p.name}${p.keyState === "saved" ? " and its saved key" : ""}?`) && void run(() => api().removeProvider(p.id))}
        >
          Remove
        </button>
      </div>

      {compatible && (
        <label className="field small-field">
          Server address
          <input
            value={url}
            placeholder={p.url || "https://example.com/v1"}
            onChange={(e) => setUrl(e.target.value)}
            onBlur={() => url !== p.baseUrl && void run(() => api().updateProvider(p.id, { baseUrl: url }))}
          />
        </label>
      )}

      {p.keyState === "saved" ? (
        <div className="row small">
          <span className="muted">Key saved in {keyStore()}.</span>
          <button className="link" onClick={() => void run(() => api().clearProviderKey(p.id))}>
            Remove key
          </button>
        </div>
      ) : p.keyState === "env" ? (
        <div className="small muted">Using the key from the environment.</div>
      ) : (
        <div className="row">
          <input
            className="grow"
            type="password"
            value={key}
            placeholder={keyOptional ? "API key (optional)" : "API key"}
            aria-label={`${p.name} API key`}
            onChange={(e) => setKey(e.target.value)}
          />
          <button
            className="btn"
            disabled={!key.trim()}
            onClick={() =>
              void run(async () => {
                await api().setProviderKey(p.id, key);
                setKey("");
              })
            }
          >
            Save key
          </button>
        </div>
      )}
      {p.keyState === "none" && p.keyUrl && <div className="muted small">Get a key at {p.keyUrl}</div>}

      <div className="row small">
        {models === undefined ? null : Array.isArray(models) ? (
          <span className="muted">{models.length ? `${models.length} models available` : "Loading models…"}</span>
        ) : (
          <span className="bad-text">{models.error}</span>
        )}
        {(models !== undefined || p.keyState !== "none") && (
          <button className="link" onClick={reload}>
            {models === undefined ? "Load models" : "Refresh"}
          </button>
        )}
      </div>
    </div>
  );
}

function clean(err: unknown): string {
  return err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(err);
}
