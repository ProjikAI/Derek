/**
 * Persistence. All records are local, keyed by session, and carry an owner.
 * The engine writes through this interface; the fork backs it with OpenWhispr's SQLite database.
 */
export type RecordKind =
  | "session"
  | "participant"
  | "segment"
  | "template"
  | "map_slot"
  | "gap_signal"
  | "suggestion"
  | "prep_item"
  | "brief"
  | "rating"
  | "moment";

export interface StoredRecord<T = unknown> {
  kind: RecordKind;
  id: string;
  sessionId: string;
  owner: string;
  updatedAt: number;
  data: T;
}

export interface SessionStore {
  put<T>(kind: RecordKind, id: string, sessionId: string, owner: string, data: T): void | Promise<void>;
  list<T>(kind: RecordKind, sessionId: string): Promise<T[]>;
  get<T>(kind: RecordKind, id: string): Promise<T | undefined>;
  /** All sessions, newest first. */
  sessions<T>(): Promise<T[]>;
  /** Per-session delete. */
  deleteSession(sessionId: string): Promise<void>;
  /** Retention: delete every session last updated before `cutoff` (epoch ms). Returns sessions deleted. */
  purgeBefore(cutoff: number): Promise<number>;
}

/** Symmetric encryption for data at rest. The node package provides AES-256-GCM. */
export interface Cipher {
  encrypt(plain: string): string;
  decrypt(sealed: string): string;
}

export class MemoryStore implements SessionStore {
  private rows = new Map<string, StoredRecord>();

  constructor(private readonly now: () => number = Date.now) {}

  put<T>(kind: RecordKind, id: string, sessionId: string, owner: string, data: T): void {
    this.rows.set(`${kind}:${id}`, { kind, id, sessionId, owner, updatedAt: this.now(), data: structuredClone(data) });
  }
  async list<T>(kind: RecordKind, sessionId: string): Promise<T[]> {
    return [...this.rows.values()].filter((r) => r.kind === kind && r.sessionId === sessionId).map((r) => structuredClone(r.data) as T);
  }
  async get<T>(kind: RecordKind, id: string): Promise<T | undefined> {
    const r = this.rows.get(`${kind}:${id}`);
    return r ? (structuredClone(r.data) as T) : undefined;
  }
  async sessions<T>(): Promise<T[]> {
    return [...this.rows.values()]
      .filter((r) => r.kind === "session")
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((r) => structuredClone(r.data) as T);
  }
  async deleteSession(sessionId: string): Promise<void> {
    for (const [k, r] of this.rows) if (r.sessionId === sessionId) this.rows.delete(k);
  }
  async purgeBefore(cutoff: number): Promise<number> {
    const last = new Map<string, number>();
    for (const r of this.rows.values()) last.set(r.sessionId, Math.max(last.get(r.sessionId) ?? 0, r.updatedAt));
    let n = 0;
    for (const [sid, t] of last) {
      if (t < cutoff) {
        await this.deleteSession(sid);
        n++;
      }
    }
    return n;
  }
}

/** Open questions from earlier sessions with the same client, for per-client memory. */
export async function carriedOverQuestions(
  store: SessionStore,
  client: string,
  excludeSessionId?: string,
): Promise<{ open: string[]; asked: string[] }> {
  const sessions = (await store.sessions<{ id: string; client?: string }>()).filter(
    (s) => s.client && s.client.toLowerCase() === client.toLowerCase() && s.id !== excludeSessionId,
  );
  const open: string[] = [];
  const asked: string[] = [];
  for (const s of sessions) {
    const sugg = await store.list<{ text: string; state: string; answered?: boolean }>("suggestion", s.id);
    for (const q of sugg) {
      if (q.state === "asked" || q.state === "dismissed" || q.state === "shown") asked.push(q.text);
      if ((q.state === "pinned" || q.state === "asked") && !q.answered) open.push(q.text);
    }
  }
  return { open: [...new Set(open)], asked: [...new Set(asked)] };
}
