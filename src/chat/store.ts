import { DurableObject } from "cloudflare:workers";
import { readBox } from "../azure/vision";
import { DEFAULT_ALLOWED_HOSTS, DEFAULT_MAX_BYTES, fetchMedia } from "../linq/media";
import type { InboundMessage } from "../linq/events";
import { createSender } from "../linq/sender";
import { lookupGift } from "../lookup/lookup";
import { DEFAULT_PAGE_LIMITS } from "../lookup/page";
import { AGGREGATE_NAME } from "../worker/handler";
import { ChatProcessor } from "./processor";
import { SqlChatStorage } from "./storage";
import type { EnqueueResult } from "./types";

export const DEFAULT_VISION_CAP = 300;
export const DEFAULT_VISION_TIMEOUT_MS = 9000;
export const DEFAULT_LOOKUP_CAP = 150;
export const LOOKUP_SEARCH_TIMEOUT_MS = 9000;
const PRIVACY_URL = "https://batteries.kinganlogic.com/privacy";

/** Per-chat Durable Object (SQLite). One per direct chat, named by a salted HMAC of the sender. */
export class ChatStore extends DurableObject<Env> {
  private readonly storage: SqlChatStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.storage = new SqlChatStorage(ctx.storage.sql, (fn) => ctx.storage.transactionSync(fn));
  }

  private processor(): ChatProcessor | null {
    const e = this.env as Env & Record<string, string | undefined>;
    if (!e["LINQ_API_KEY"] || !e["AZURE_OPENAI_API_KEY"] || !e["AZURE_OPENAI_BASE_URL"] || !e["AZURE_OPENAI_DEPLOYMENT"]) return null;
    const testMode = e["LOCAL_TEST_MODE"] === "1"; // only ever passed as a local `--var`, never in config
    const hosts = testMode && e["LOCAL_MEDIA_HOSTS"] ? e["LOCAL_MEDIA_HOSTS"].split(",") : [...DEFAULT_ALLOWED_HOSTS];
    const cap = Number(e["VISION_DAILY_CAP"] ?? DEFAULT_VISION_CAP) || DEFAULT_VISION_CAP;
    const visionTimeout = Number(e["VISION_TIMEOUT_MS"] ?? DEFAULT_VISION_TIMEOUT_MS) || DEFAULT_VISION_TIMEOUT_MS;
    const effort = e["AZURE_REASONING_EFFORT"] as "minimal" | "low" | "medium" | "high" | undefined;
    const agg = (this.env as unknown as { AGGREGATE: DurableObjectNamespace<import("../worker/storage").AggregateStore> }).AGGREGATE.getByName(AGGREGATE_NAME);
    return new ChatProcessor({
      storage: this.storage,
      now: () => Date.now(),
      sender: createSender({ apiKey: e["LINQ_API_KEY"]!, ...(testMode && e["LOCAL_LINQ_BASE_URL"] ? { baseURL: e["LOCAL_LINQ_BASE_URL"] } : {}) }),
      fetchMedia: (url) => fetchMedia(url, { allowedHosts: hosts, maxBytes: DEFAULT_MAX_BYTES, timeoutMs: 4000, allowHttp: testMode }),
      visionBudget: () => agg.consumeVisionBudget(cap),
      vision: (bytes, mime) =>
        readBox(
          { baseUrl: e["AZURE_OPENAI_BASE_URL"]!, apiKey: e["AZURE_OPENAI_API_KEY"]!, deployment: e["AZURE_OPENAI_DEPLOYMENT"]!, timeoutMs: visionTimeout, reasoningEffort: effort ?? null },
          bytes,
          mime,
        ),
      recordMetric: (kind, ms, ok) => agg.recordLatency(kind, ms, ok),
      mirror: (kind, ms) => agg.recordMirror(kind, ms ?? null),
      ...(e["LOOKUP_ENABLED"] === "0"
        ? {}
        : {
            lookup: {
              budget: () => agg.consumeBudget("lookup", Number(e["LOOKUP_DAILY_CAP"] ?? DEFAULT_LOOKUP_CAP) || DEFAULT_LOOKUP_CAP),
              run: (name: string, identifier: string | null) =>
                lookupGift(
                  {
                    baseUrl: e["AZURE_OPENAI_BASE_URL"]!, apiKey: e["AZURE_OPENAI_API_KEY"]!, deployment: e["AZURE_OPENAI_DEPLOYMENT"]!,
                    searchTimeoutMs: LOOKUP_SEARCH_TIMEOUT_MS,
                    page: testMode ? { ...DEFAULT_PAGE_LIMITS, testHosts: hosts } : DEFAULT_PAGE_LIMITS,
                  },
                  { name, identifier },
                ),
            },
          }),
      privacyUrl: PRIVACY_URL,
      log: (event, fields) => console.log(JSON.stringify({ event, ...fields })),
    });
  }

  /** Operator diagnostics: structural summary of this chat's state (admin route only; counts the owner's own test data). */
  async inspect(): Promise<unknown> {
    const st = this.storage.getState();
    return {
      state: st && {
        optedOut: st.optedOut, pending: st.pending, nextGiftNumber: st.nextGiftNumber, inventory: st.inventory, eventsRecorded: st.events.length,
        unsentReplies: st.events.reduce((n, e) => n + e.outbound.filter((o) => !e.sentKeys.includes(o.idempotencyKey)).length, 0),
        gifts: st.gifts.map((g) => ({
          number: g.number, name: g.name, identifier: g.identifier, identified: g.identified, question: g.question, estimatedPrepMinutes: g.estimatedPrepMinutes,
          requirements: g.requirements.map((r) => ({ kind: r.kind, name: r.name, count: r.count, included: r.included, source: r.source, resolution: r.resolution, done: r.done, evidence: r.evidence })),
        })),
      },
      jobsPending: this.storage.headJob() !== null,
    };
  }

  async enqueue(msg: InboundMessage): Promise<EnqueueResult> {
    // Enqueue needs no external credentials: it only persists the minimal job.
    const p = new ChatProcessor({
      storage: this.storage,
      now: () => Date.now(),
      sender: undefined as never,
      fetchMedia: undefined as never,
      visionBudget: undefined as never,
      vision: undefined as never,
      recordMetric: undefined as never,
      privacyUrl: null,
      log: (event, fields) => console.log(JSON.stringify({ event, ...fields })),
    });
    const r = p.enqueue(msg);
    if (r === "queued") await this.ctx.storage.setAlarm(Date.now());
    return r;
  }

  override async alarm(): Promise<void> {
    const p = this.processor();
    if (!p) {
      console.log(JSON.stringify({ event: "processor_unconfigured" }));
      await this.ctx.storage.setAlarm(Date.now() + 60_000);
      return;
    }
    const next = await p.process();
    if (next !== null) await this.ctx.storage.setAlarm(Math.max(next, Date.now() + 250));
  }
}
