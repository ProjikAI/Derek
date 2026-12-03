import type { Cipher, RecordKind, SessionStore } from "../store.js";
import { plainCipher } from "./cipher.js";

/**
 * The subset of a better-sqlite3 Database this store uses. Typed structurally, so the engine
 * has no native dependency: the fork passes in OpenWhispr's own database handle.
 */
export interface SqliteDatabase {
  exec(sql: string): unknown;
  prepare(sql: string): {
    run(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
  };
}

/** Tables added to OpenWhispr's database. One row per record; the payload is encrypted JSON. */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS qp_records (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  owner TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (kind, id)
);
CREATE INDEX IF NOT EXISTS qp_records_session ON qp_records (session_id, kind);
CREATE INDEX IF NOT EXISTS qp_records_updated ON qp_records (kind, updated_at);
`;

export class SqliteStore implements SessionStore {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly cipher: Cipher = plainCipher,
    private readonly now: () => number = Date.now,
  ) {
    db.exec(SCHEMA_SQL);
  }

  put<T>(kind: RecordKind, id: string, sessionId: string, owner: string, data: T): void {
    this.db
      .prepare(
        `INSERT INTO qp_records (kind, id, session_id, owner, updated_at, data) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(kind, id) DO UPDATE SET session_id = excluded.session_id, owner = excluded.owner,
         updated_at = excluded.updated_at, data = excluded.data`,
      )
      .run(kind, id, sessionId, owner, this.now(), this.cipher.encrypt(JSON.stringify(data)));
  }

  async list<T>(kind: RecordKind, sessionId: string): Promise<T[]> {
    const rows = this.db.prepare(`SELECT data FROM qp_records WHERE kind = ? AND session_id = ? ORDER BY rowid`).all(kind, sessionId) as { data: string }[];
    return rows.map((r) => JSON.parse(this.cipher.decrypt(r.data)) as T);
  }

  async get<T>(kind: RecordKind, id: string): Promise<T | undefined> {
    const row = this.db.prepare(`SELECT data FROM qp_records WHERE kind = ? AND id = ?`).get(kind, id) as { data: string } | undefined;
    return row ? (JSON.parse(this.cipher.decrypt(row.data)) as T) : undefined;
  }

  async sessions<T>(): Promise<T[]> {
    const rows = this.db.prepare(`SELECT data FROM qp_records WHERE kind = 'session' ORDER BY updated_at DESC`).all() as { data: string }[];
    return rows.map((r) => JSON.parse(this.cipher.decrypt(r.data)) as T);
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.db.prepare(`DELETE FROM qp_records WHERE session_id = ?`).run(sessionId);
  }

  async purgeBefore(cutoff: number): Promise<number> {
    const stale = this.db
      .prepare(`SELECT session_id FROM qp_records GROUP BY session_id HAVING MAX(updated_at) < ?`)
      .all(cutoff) as { session_id: string }[];
    for (const r of stale) await this.deleteSession(r.session_id);
    return stale.length;
  }
}
