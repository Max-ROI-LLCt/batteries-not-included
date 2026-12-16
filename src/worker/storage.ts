import { checkRelease, recordEvent } from "./release-monitor";
import pkg from "../../package.json";
import { ReportOutbox } from "../telemetry/outbox";
import { sendReport, type TelemetryEnv } from "../telemetry/ms";
import { DurableObject } from "cloudflare:workers";
import { isMirrorKind, MIRROR_KINDS, type MirrorKind, type PublicTurn } from "./mirror";

export const SCHEMA_VERSION = 1;
const LATENCY_KEEP = 1000;

export interface KindStats { kind: string; count: number; ok: number; p50: number | null; p95: number | null; max: number | null }
export interface MetricsSummary { visionToday: number; lookupToday: number; checkToday: number; day: string; stats: KindStats[]; recent: Array<{ at: string; kind: string; ms: number; ok: boolean }> }

/**
 * Small aggregate storage object (SQLite-backed Durable Object).
 * Holds ONLY privacy-safe aggregates: a schema marker, the global daily vision budget counter, and
 * latency samples (kind, milliseconds, ok flag, timestamp). No user content, no identifiers.
 * (The privacy-safe public mirror events from CLAUDE.md are a later build step.)
 */
export class AggregateStore extends DurableObject<Env> {
  private outbox:ReportOutbox;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.outbox=new ReportOutbox(ctx.storage);
    ctx.blockConcurrencyWhile(async () => {
      const sql = this.ctx.storage.sql;
      sql.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
      sql.exec("INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', ?)", String(SCHEMA_VERSION));
      sql.exec("CREATE TABLE IF NOT EXISTS budget (day TEXT PRIMARY KEY, vision INTEGER NOT NULL)");
      sql.exec("CREATE TABLE IF NOT EXISTS budget_kind (day TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, kind))");
      sql.exec("CREATE TABLE IF NOT EXISTS mirror (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, kind TEXT NOT NULL, ms INTEGER)");
      sql.exec("CREATE TABLE IF NOT EXISTS reported (hash TEXT PRIMARY KEY, ts INTEGER NOT NULL)");
      this.outbox.initialize();
      sql.exec("CREATE TABLE IF NOT EXISTS webhook_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, outcome TEXT NOT NULL, kind TEXT NOT NULL, etype TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1)");
      sql.exec("CREATE TABLE IF NOT EXISTS check_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, ok INTEGER NOT NULL, reason TEXT NOT NULL, stage TEXT, mode TEXT NOT NULL, findings INTEGER NOT NULL, rejected INTEGER NOT NULL, total_ms INTEGER NOT NULL, vm_ms INTEGER, session_id TEXT, terminated TEXT NOT NULL, host TEXT NOT NULL, doc_sha12 TEXT)");
      sql.exec("CREATE TABLE IF NOT EXISTS photo_log (id INTEGER PRIMARY KEY, ts INTEGER, trace TEXT, stage TEXT, result TEXT, http INTEGER, ms INTEGER, attempt INTEGER)");
      sql.exec("CREATE TABLE IF NOT EXISTS latency (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, kind TEXT NOT NULL, ms INTEGER NOT NULL, ok INTEGER NOT NULL)");
    });
  }

  /** Per-job random trace. Only fixed stage labels and numeric counters cross this boundary. */
  async recordPhoto(trace: string, stage: string, result: string, http: number, ms: number, attempt: number): Promise<void> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(trace) ||
        !["declared","media","sniffed","size","budget","provider","provider_code","schema","persist"].includes(stage) ||
        !["jpeg","png","gif","webp","heic","heif","tiff","other","url","host","redirect","status","too_large","type","timeout","network","small","medium","large","admitted","exhausted","invalid_json","ok","http","bad_output","policy","image","rate","valid","invalid","added","processed","no_add"].includes(result)) return;
    const sql = this.ctx.storage.sql;
    sql.exec("INSERT INTO photo_log (ts,trace,stage,result,http,ms,attempt) VALUES (?,?,?,?,?,?,?)",
      Date.now(),trace,stage,result,Math.min(599, Math.max(0, Math.round(http))),Math.min(60000, Math.max(0, Math.round(ms))),Math.min(2, Math.max(0, Math.round(attempt))));
    sql.exec("DELETE FROM photo_log WHERE id <= (SELECT MAX(id) FROM photo_log) - 300 OR ts < ?", Date.now() - 7 * 86400_000);
  }

  async recentPhotos() {
    return this.ctx.storage.sql.exec("SELECT ts,trace,stage,result,http,ms,attempt FROM photo_log WHERE ts >= ? ORDER BY id DESC LIMIT 300", Date.now() - 7 * 86400_000).toArray();
  }

  /** Read-only round trip through SQLite storage. Throws if storage or the schema is unavailable. */
  async health(): Promise<{ schemaVersion: number }> {
    const row = this.ctx.storage.sql.exec<{ value: string }>("SELECT value FROM meta WHERE key = 'schema_version'").one();
    return { schemaVersion: Number(row.value) };
  }

  /** Atomically take one unit of today's (UTC) vision budget. false = cap reached. */
  async consumeVisionBudget(cap: number): Promise<boolean> {
    const sql = this.ctx.storage.sql;
    const day = new Date().toISOString().slice(0, 10);
    return this.ctx.storage.transactionSync(() => {
      const rows = [...sql.exec<{ vision: number }>("SELECT vision FROM budget WHERE day = ?", day)];
      const used = rows[0]?.vision ?? 0;
      if (used >= cap) return false;
      sql.exec("INSERT INTO budget (day, vision) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET vision = vision + 1", day);
      sql.exec("DELETE FROM budget WHERE day < date(?, '-7 days')", day);
      return true;
    });
  }

  /** Atomically take one unit of today's (UTC) budget for `kind` (e.g. "lookup", "brain", "brain-ip:<hash>"). false = cap reached. */
  async consumeBudget(kind: string, cap: number): Promise<boolean> {
    const sql = this.ctx.storage.sql;
    const day = new Date().toISOString().slice(0, 10);
    const k = kind.slice(0, 80);
    return this.ctx.storage.transactionSync(() => {
      const used = [...sql.exec<{ n: number }>("SELECT n FROM budget_kind WHERE day = ? AND kind = ?", day, k)][0]?.n ?? 0;
      if (used >= cap) return false;
      sql.exec("INSERT INTO budget_kind (day, kind, n) VALUES (?, ?, 1) ON CONFLICT(day, kind) DO UPDATE SET n = n + 1", day, k);
      sql.exec("DELETE FROM budget_kind WHERE day < date(?, '-3 days')", day);
      return true;
    });
  }

  /** Append one allowlisted, content-free activity line to the public feed (bounded to the newest 50). */
  async recordMirror(kind: string, ms: number | null = null): Promise<void> {
    if (!isMirrorKind(kind)) return; // unknown kinds are dropped, never stored
    const sql = this.ctx.storage.sql;
    sql.exec("INSERT INTO mirror (ts, kind, ms) VALUES (?, ?, ?)", Date.now(), kind, ms === null ? null : Math.max(0, Math.round(ms)));
    sql.exec("DELETE FROM mirror WHERE id <= (SELECT MAX(id) FROM mirror) - 50");
  }

  /** The newest `n` public lines, oldest first. Timestamps are rounded to the minute. */
  async recentTurns(n = 5): Promise<PublicTurn[]> {
    const rows = [...this.ctx.storage.sql.exec<{ ts: number; kind: string; ms: number | null }>("SELECT ts, kind, ms FROM mirror ORDER BY id DESC LIMIT ?", Math.min(20, Math.max(1, n)))];
    return rows.reverse().filter((r) => isMirrorKind(r.kind)).map((r) => {
      const def = MIRROR_KINDS[r.kind as MirrorKind];
      const text = r.kind === "reply_sent" && r.ms !== null ? `Replied in ${(r.ms / 1000).toFixed(1)} s` : def.text;
      return { at: new Date(Math.floor(r.ts / 60_000) * 60_000).toISOString(), side: def.side, text };
    });
  }

  /** Aggregate-only public numbers: how many replies, and receipt-to-first-reply latency. No per-user data. */
  async publicStats(): Promise<{ replies: number; medianReplyMs: number | null; p95ReplyMs: number | null }> {
    const rows = [...this.ctx.storage.sql.exec<{ ms: number }>("SELECT ms FROM latency WHERE kind IN ('photo','text') AND ok = 1 ORDER BY id DESC LIMIT 200")];
    const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
    const q = (p: number) => (ms.length ? ms[Math.min(ms.length - 1, Math.floor(p * ms.length))]! : null);
    return { replies: ms.length, medianReplyMs: q(0.5), p95ReplyMs: q(0.95) };
  }

  // Keep legacy acknowledgements intact. Old marks do not contain evidence that
  // could distinguish successful delivery from an interrupted legacy request.
  async markReported(hash:string,lease:string,project:string){
    if(!/^u_[0-9a-f]{24}$/.test(hash) || !lease || project!==this.env.MS_PROJECT_ID)return false;
    const claimed=this.outbox.claim(hash,project,lease,Date.now());
    await this.scheduleReports();
    if(!claimed && !this.ctx.storage.sql.exec("SELECT 1 FROM reported WHERE hash=?",hash).toArray().length)return "pending" as const;
    return claimed;
  }
  async acknowledgeReported(hash:string,lease:string){return this.outbox.acknowledge(hash,lease,Date.now());}
  async unmarkReported(hash:string,lease:string,retry:boolean){
    this.outbox.release(hash,lease,Date.now(),retry);
    await this.scheduleReports();
  }
  private async scheduleReports(){
    const next=this.outbox.next();
    if(next===null)return;
    const current=await this.ctx.storage.getAlarm();
    if(current===null || current>next)await this.ctx.storage.setAlarm(Math.max(Date.now()+50,next));
  }
  releaseIndex(force = false){return checkRelease(this.ctx.storage,this.env,pkg.version,force);}
  saveEventRelease(data:unknown){return recordEvent(this.ctx.storage,data);}
  override async alarm(){
    if(await this.ctx.storage.get("releaseRun")){await this.releaseIndex(true);return;}

    const env=this.env as TelemetryEnv;
    const key=env.MS_INGEST_KEY?.trim();
    if(env.TELEMETRY_ENABLED!=="1" || !key)return;
    for(const row of this.outbox.due(Date.now())){
      const lease=crypto.randomUUID();
      if(!this.outbox.claim(row.hash,row.project,lease,Date.now(),true))continue;
      if(row.project!==env.MS_PROJECT_ID){this.outbox.release(row.hash,lease,Date.now(),false);continue;}
      const result=await sendReport(row.project,key,row.hash,fetch);
      if(result==="accepted")this.outbox.acknowledge(row.hash,lease,Date.now());
      else this.outbox.release(row.hash,lease,Date.now(),result==="transient");
    }
    await this.scheduleReports();
  }

  /**
   * Content-free record of every webhook delivery that reached us: when, what happened, message kind, event type.
   * No identifiers. Invalid-signature noise is coalesced to one row per minute so it cannot push real deliveries out.
   */
  async recordWebhook(outcome: string, kind: string, etype: string): Promise<void> {
    const sql = this.ctx.storage.sql;
    const clean = (s: string, n: number) => s.replace(/[^a-z0-9_.:-]/gi, "").slice(0, n) || "none";
    const o = clean(outcome, 40), k = clean(kind, 10), e = clean(etype, 40), now = Date.now();
    if (o.startsWith("rejected") || o.startsWith("board_")) {
      const last = [...sql.exec<{ id: number; ts: number }>("SELECT id, ts FROM webhook_log WHERE outcome = ? ORDER BY id DESC LIMIT 1", o)][0];
      if (last && now - last.ts < 60_000) { sql.exec("UPDATE webhook_log SET n = n + 1 WHERE id = ?", last.id); return; }
    }
    sql.exec("INSERT INTO webhook_log (ts, outcome, kind, etype) VALUES (?, ?, ?, ?)", now, o, k, e);
    sql.exec("DELETE FROM webhook_log WHERE id <= (SELECT MAX(id) FROM webhook_log) - 500");
  }

  async recentWebhooks(n = 60): Promise<Array<{ at: string; outcome: string; kind: string; etype: string; count: number }>> {
    const rows = [...this.ctx.storage.sql.exec<{ ts: number; outcome: string; kind: string; etype: string; n: number }>("SELECT ts, outcome, kind, etype, n FROM webhook_log ORDER BY id DESC LIMIT ?", Math.min(200, Math.max(1, n)))];
    return rows.reverse().map((r) => ({ at: new Date(Math.floor(r.ts / 1000) * 1000).toISOString(), outcome: r.outcome, kind: r.kind, etype: r.etype, count: r.n }));
  }

  /** How many distinct people we have pinged the competition about, and when (minute resolution, never the hashes). */
  async reportedSummary(): Promise<{ count: number; at: string[]; awaitingAcknowledgement:number }> {
    const rows = [...this.ctx.storage.sql.exec<{ ts: number }>("SELECT ts FROM reported ORDER BY ts ASC LIMIT 200")];
    return { count:this.ctx.storage.sql.exec<{n:number}>("SELECT COUNT(*) AS n FROM reported").one().n, awaitingAcknowledgement:this.ctx.storage.sql.exec<{n:number}>("SELECT COUNT(*) AS n FROM report_pending").one().n, at: rows.map((r) => new Date(Math.floor(r.ts / 60_000) * 60_000).toISOString()) };
  }

  /**
   * One content-free record per sandbox CHECK: outcome, sanitized failure stage, timings, the Luxor session id and whether the
   * session was independently confirmed terminated, the maker's host and a hash prefix of the public document. No user, chat or gift data.
   */
  async recordCheck(r: { ok: boolean; reason: string; stage: string | null; mode: string; findings: number; rejected: number; totalMs: number; vmMs: number | null; sessionId: string | null; terminated: string; host: string; docSha12: string | null }): Promise<void> {
    const clean = (v: string | null, n: number) => (v === null ? null : v.replace(/[^a-z0-9_.:-]/gi, "").slice(0, n));
    const num = (v: number | null) => (v === null ? null : Math.max(0, Math.round(v)));
    const sql = this.ctx.storage.sql;
    sql.exec("INSERT INTO check_log (ts, ok, reason, stage, mode, findings, rejected, total_ms, vm_ms, session_id, terminated, host, doc_sha12) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      Date.now(), r.ok ? 1 : 0, clean(r.reason, 30) ?? "none", clean(r.stage, 60), clean(r.mode, 10) ?? "none", num(r.findings) ?? 0, num(r.rejected) ?? 0, num(r.totalMs) ?? 0, num(r.vmMs), clean(r.sessionId, 64), clean(r.terminated, 20) ?? "none", clean(r.host, 80) ?? "none", clean(r.docSha12, 12));
    sql.exec("DELETE FROM check_log WHERE id <= (SELECT MAX(id) FROM check_log) - 200");
  }

  async recentChecks(n = 20): Promise<Array<Record<string, unknown>>> {
    const rows = [...this.ctx.storage.sql.exec<Record<string, string | number | null>>("SELECT * FROM check_log ORDER BY id DESC LIMIT ?", Math.min(100, Math.max(1, n)))];
    return rows.reverse().map((r) => ({ at: new Date(Math.floor(Number(r["ts"]) / 1000) * 1000).toISOString(), ok: r["ok"] === 1, reason: r["reason"], stage: r["stage"], mode: r["mode"], findings: r["findings"], rejected: r["rejected"], totalMs: r["total_ms"], vmMs: r["vm_ms"], sessionId: r["session_id"], terminated: r["terminated"], host: r["host"], docSha12: r["doc_sha12"] }));
  }

  async recordLatency(kind: string, ms: number, ok: boolean): Promise<void> {
    const sql = this.ctx.storage.sql;
    const k = kind.slice(0, 20);
    sql.exec("INSERT INTO latency (ts, kind, ms, ok) VALUES (?, ?, ?, ?)", Date.now(), k, Math.max(0, Math.round(ms)), ok ? 1 : 0);
    sql.exec("DELETE FROM latency WHERE id <= (SELECT MAX(id) FROM latency) - ?", LATENCY_KEEP);
  }

  async metrics(): Promise<MetricsSummary> {
    const sql = this.ctx.storage.sql;
    const day = new Date().toISOString().slice(0, 10);
    const used = [...sql.exec<{ vision: number }>("SELECT vision FROM budget WHERE day = ?", day)][0]?.vision ?? 0;
    const kinds = [...sql.exec<{ kind: string }>("SELECT DISTINCT kind FROM latency")].map((r) => r.kind);
    const stats: KindStats[] = kinds.map((kind) => {
      const rows = [...sql.exec<{ ms: number; ok: number }>("SELECT ms, ok FROM latency WHERE kind = ? ORDER BY id DESC LIMIT 200", kind)];
      const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
      const q = (p: number) => (ms.length ? ms[Math.min(ms.length - 1, Math.floor(p * ms.length))]! : null);
      return { kind, count: rows.length, ok: rows.filter((r) => r.ok === 1).length, p50: q(0.5), p95: q(0.95), max: ms.length ? ms[ms.length - 1]! : null };
    });
    const lookups = [...sql.exec<{ n: number }>("SELECT n FROM budget_kind WHERE day = ? AND kind = 'lookup'", day)][0]?.n ?? 0;
    const checks = [...sql.exec<{ n: number }>("SELECT n FROM budget_kind WHERE day = ? AND kind = 'check'", day)][0]?.n ?? 0;
    const recent = [...sql.exec<{ ts: number; kind: string; ms: number; ok: number }>("SELECT ts, kind, ms, ok FROM latency ORDER BY id DESC LIMIT 30")]
      .reverse().map((r) => ({ at: new Date(Math.floor(r.ts / 1000) * 1000).toISOString(), kind: r.kind, ms: r.ms, ok: r.ok === 1 }));
    return { visionToday: used, lookupToday: lookups, checkToday: checks, day, stats, recent };
  }
}
