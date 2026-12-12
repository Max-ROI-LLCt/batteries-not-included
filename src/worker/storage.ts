import { DurableObject } from "cloudflare:workers";

export const SCHEMA_VERSION = 1;

/**
 * Small aggregate storage object (SQLite-backed Durable Object).
 *
 * Reserved by CLAUDE.md for privacy-safe public mirror events and the global demo budget.
 * In this package it holds only a schema marker, which /api/health round-trips so that
 * "healthy" really means "storage responded". It stores NO user content.
 * Per-chat state objects are a later build step and are deliberately not defined yet.
 */
export class AggregateStore extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
      this.ctx.storage.sql.exec(
        "INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', ?)",
        String(SCHEMA_VERSION),
      );
    });
  }

  /** Read-only round trip through SQLite storage. Throws if storage or the schema is unavailable. */
  async health(): Promise<{ schemaVersion: number }> {
    const row = this.ctx.storage.sql
      .exec<{ value: string }>("SELECT value FROM meta WHERE key = 'schema_version'")
      .one();
    return { schemaVersion: Number(row.value) };
  }
}
