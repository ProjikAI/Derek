import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { Cipher, RecordKind, SessionStore, StoredRecord } from "../store.js";
import { plainCipher } from "./cipher.js";

/**
 * A store with one encrypted JSON file per session. Used by the replay harness and as a
 * dependency-free option outside the fork.
 */
export class FileStore implements SessionStore {
  private cache = new Map<string, Map<string, StoredRecord>>();
  private dirty = new Set<string>();
  /** Session files that could not be decrypted: left alone, and skipped by every read. */
  private unreadable = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly dir: string,
    private readonly cipher: Cipher = plainCipher,
    private readonly now: () => number = Date.now,
  ) {
    mkdirSync(dir, { recursive: true });
  }

  private file(sessionId: string): string {
    return join(this.dir, `${sessionId.replace(/[^\w.-]/g, "_")}.qp`);
  }

  private load(sessionId: string): Map<string, StoredRecord> {
    let m = this.cache.get(sessionId);
    if (m) return m;
    m = new Map();
    const f = this.file(sessionId);
    if (existsSync(f)) {
      let rows: StoredRecord[];
      try {
        rows = JSON.parse(this.cipher.decrypt(readFileSync(f, "utf8"))) as StoredRecord[];
      } catch {
        // Sealed with another key (e.g. a lost Keychain item) or damaged. Skip it rather than
        // break every listing, and never overwrite it.
        this.unreadable.add(sessionId);
        return new Map();
      }
      for (const r of rows) m.set(`${r.kind}:${r.id}`, r);
    }
    this.cache.set(sessionId, m);
    return m;
  }

  put<T>(kind: RecordKind, id: string, sessionId: string, owner: string, data: T): void {
    const rows = this.load(sessionId);
    if (this.unreadable.has(sessionId)) throw new Error(`Session ${sessionId} is stored under another key and cannot be changed.`);
    rows.set(`${kind}:${id}`, { kind, id, sessionId, owner, updatedAt: this.now(), data: JSON.parse(JSON.stringify(data)) });
    this.dirty.add(sessionId);
    this.timer ??= setTimeout(() => this.flush(), 250);
  }

  /** Write pending changes now. */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    for (const sid of this.dirty) {
      const rows = [...this.load(sid).values()];
      const tmp = `${this.file(sid)}.tmp`;
      writeFileSync(tmp, this.cipher.encrypt(JSON.stringify(rows)), { mode: 0o600 });
      renameSync(tmp, this.file(sid));
    }
    this.dirty.clear();
  }

  async list<T>(kind: RecordKind, sessionId: string): Promise<T[]> {
    return [...this.load(sessionId).values()].filter((r) => r.kind === kind).map((r) => r.data as T);
  }

  async get<T>(kind: RecordKind, id: string): Promise<T | undefined> {
    for (const sid of this.sessionIds()) {
      const r = this.load(sid).get(`${kind}:${id}`);
      if (r) return r.data as T;
    }
    return undefined;
  }

  private sessionIds(): string[] {
    const onDisk = readdirSync(this.dir)
      .filter((f) => f.endsWith(".qp"))
      .map((f) => f.slice(0, -3));
    return [...new Set([...onDisk, ...this.cache.keys()])].filter((sid) => !this.unreadable.has(sid));
  }

  async sessions<T>(): Promise<T[]> {
    const out: StoredRecord[] = [];
    for (const sid of this.sessionIds()) {
      for (const r of this.load(sid).values()) if (r.kind === "session") out.push(r);
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt).map((r) => r.data as T);
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.cache.delete(sessionId);
    this.dirty.delete(sessionId);
    this.unreadable.delete(sessionId);
    rmSync(this.file(sessionId), { force: true });
  }

  async purgeBefore(cutoff: number): Promise<number> {
    let n = 0;
    for (const sid of new Set([...this.sessionIds(), ...this.unreadable])) {
      const rows = [...this.load(sid).values()];
      const last = rows.length ? Math.max(...rows.map((r) => r.updatedAt)) : existsSync(this.file(sid)) ? statSync(this.file(sid)).mtimeMs : 0;
      if (last < cutoff) {
        await this.deleteSession(sid);
        n++;
      }
    }
    return n;
  }
}
