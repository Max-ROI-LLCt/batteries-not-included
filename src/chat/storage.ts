import { reconcileStoredHousehold } from "../core/gifts";
import type { HouseholdState } from "../core";
import type { ChatMeta, ChatStorage, Job } from "./types";

/** In-memory storage: used by unit tests; mirrors the SQLite semantics exactly. */
export class MemoryChatStorage implements ChatStorage {
  state: HouseholdState | null = null;
  meta: ChatMeta | null = null;
  jobs = new Map<string, Job>();
  messages = new Map<string, number>();
  seenMessage(id: string, now: number) { return (this.messages.get(id) ?? -Infinity) >= now - 7 * 86400_000; }
  rememberMessage(id: string, now: number) { this.messages.set(id, now); }
  rate = new Map<number, number>();
  getState() { return this.state ? reconcileStoredHousehold(structuredClone(this.state)) : null; }
  putState(s: HouseholdState) { this.state = structuredClone(s); }
  getMeta() { return this.meta; }
  putMeta(m: ChatMeta) { this.meta = m; }
  insertJob(job: Job) {
    if (this.jobs.has(job.eventId)) return false;
    this.jobs.set(job.eventId, structuredClone(job));
    return true;
  }
  headJob() {
    let best: Job | null = null;
    for (const j of this.jobs.values()) if (!best || j.receivedAt < best.receivedAt) best = j;
    return best ? structuredClone(best) : null;
  }
  putJob(job: Job) { this.jobs.set(job.eventId, structuredClone(job)); }
  deleteJob(eventId: string) { this.jobs.delete(eventId); }
  purgeJobsBefore(cutoff: number) {
    let n = 0;
    for (const [k, j] of this.jobs) if (j.receivedAt < cutoff) { this.jobs.delete(k); n++; }
    return n;
  }
  bumpRate(h: number) { const n = (this.rate.get(h) ?? 0) + 1; this.rate.set(h, n); return n; }
  transaction<T>(fn: () => T): T { return fn(); }
}

/** Durable Object SQLite storage (synchronous API, transactional via transactionSync). */
export class SqlChatStorage implements ChatStorage {
  constructor(private readonly sql: SqlStorage, private readonly txn: <T>(fn: () => T) => T) {
    sql.exec("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS received_messages (id TEXT PRIMARY KEY, ts INTEGER NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS received_ts ON received_messages (ts)");
    sql.exec("CREATE TABLE IF NOT EXISTS jobs (event_id TEXT PRIMARY KEY, received_at INTEGER NOT NULL, json TEXT NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS jobs_received ON jobs (received_at)");
    sql.exec("CREATE TABLE IF NOT EXISTS rate (bucket INTEGER PRIMARY KEY, n INTEGER NOT NULL)");
  }
  seenMessage(id: string, now: number) {
    return [...this.sql.exec("SELECT 1 FROM received_messages WHERE id=? AND ts>=?", id, now - 7 * 86400_000)].length > 0;
  }
  rememberMessage(id: string, now: number) {
    this.sql.exec("DELETE FROM received_messages WHERE ts < ?", now - 7 * 86400_000);
    this.sql.exec("INSERT OR REPLACE INTO received_messages (id, ts) VALUES (?, ?)", id, now);
  }
  private kvGet(key: string): string | null {
    const rows = [...this.sql.exec<{ value: string }>("SELECT value FROM kv WHERE key = ?", key)];
    return rows.length ? rows[0]!.value : null;
  }
  private kvPut(key: string, value: string) {
    this.sql.exec("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value);
  }
  getState() { const v = this.kvGet("state"); return v ? reconcileStoredHousehold(JSON.parse(v) as HouseholdState) : null; }
  putState(s: HouseholdState) { this.kvPut("state", JSON.stringify(s)); }
  getBoard() { const v = this.kvGet("board"); return v ? (JSON.parse(v) as { hash: string; expiresAt: number }) : null; }
  putBoard(b: { hash: string; expiresAt: number }) { this.kvPut("board", JSON.stringify(b)); }
  clearBoard() { this.sql.exec("DELETE FROM kv WHERE key = 'board'"); }
  getMeta() { const v = this.kvGet("meta"); return v ? (JSON.parse(v) as ChatMeta) : null; }
  putMeta(m: ChatMeta) { this.kvPut("meta", JSON.stringify(m)); }
  insertJob(job: Job) {
    const r = this.sql.exec("INSERT OR IGNORE INTO jobs (event_id, received_at, json) VALUES (?, ?, ?)", job.eventId, job.receivedAt, JSON.stringify(job));
    return r.rowsWritten > 0;
  }
  headJob() {
    const rows = [...this.sql.exec<{ json: string }>("SELECT json FROM jobs ORDER BY received_at ASC, event_id ASC LIMIT 1")];
    return rows.length ? (JSON.parse(rows[0]!.json) as Job) : null;
  }
  putJob(job: Job) {
    this.sql.exec("INSERT INTO jobs (event_id, received_at, json) VALUES (?, ?, ?) ON CONFLICT(event_id) DO UPDATE SET json = excluded.json", job.eventId, job.receivedAt, JSON.stringify(job));
  }
  deleteJob(eventId: string) { this.sql.exec("DELETE FROM jobs WHERE event_id = ?", eventId); }
  purgeJobsBefore(cutoff: number) {
    return this.sql.exec("DELETE FROM jobs WHERE received_at < ?", cutoff).rowsWritten;
  }
  bumpRate(bucket: number) {
    this.sql.exec("INSERT INTO rate (bucket, n) VALUES (?, 1) ON CONFLICT(bucket) DO UPDATE SET n = n + 1", bucket);
    this.sql.exec("DELETE FROM rate WHERE bucket < ?", bucket - 48);
    const rows = [...this.sql.exec<{ n: number }>("SELECT n FROM rate WHERE bucket = ?", bucket)];
    return rows[0]?.n ?? 1;
  }
  transaction<T>(fn: () => T): T { return this.txn(fn); }
}
