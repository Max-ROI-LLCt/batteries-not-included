import {ShoppingLink,ShoppingScope} from "./shopping-link";
import type {Supply} from "./shopping-help";
import { BOARD_ORIGIN, PUBLIC_ORIGIN } from "../site";
import { DurableObject } from "cloudflare:workers";
import { readBox } from "../azure/vision";
import { DEFAULT_ALLOWED_HOSTS, DEFAULT_MAX_BYTES, fetchMedia } from "../linq/media";
import type { InboundMessage } from "../linq/events";
import { createSender } from "../linq/sender";
import { lookupGift } from "../lookup/lookup";
import { performCheck } from "../luxor/service";
import { checkAccess } from "../luxor/access";
import { DEFAULT_PAGE_LIMITS } from "../lookup/page";
import { AGGREGATE_NAME } from "../worker/handler";
import { ChatProcessor } from "./processor";
import { applyBoardAction, boardView, emptyState, type BoardAction, type BoardView } from "../core";
import { BOARD_TTL_MS, boardLinkLive, newSecret, sha256Hex } from "../board/session";
import { SqlChatStorage } from "./storage";
import type { EnqueueResult } from "./types";

export const DEFAULT_VISION_CAP = 300;
export const DEFAULT_VISION_TIMEOUT_MS = 9000;
export const DEFAULT_LOOKUP_CAP = 150;
export const LOOKUP_SEARCH_TIMEOUT_MS = 9000;
export const DEFAULT_CHECK_CAP = 20;
export const DEFAULT_CHECK_PER_CHAT = 3;
const PRIVACY_URL = `${PUBLIC_ORIGIN}/privacy`;

/** Per-chat Durable Object (SQLite). One per direct chat, named by a salted HMAC of the sender. */
export class ChatStore extends DurableObject<Env> {
  private readonly storage: SqlChatStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.storage = new SqlChatStorage(ctx.storage.sql, (fn) => ctx.storage.transactionSync(fn));
  }

  private shoppingLink(){
    const ns=(this.env as unknown as {CHAT:DurableObjectNamespace<ChatStore>}).CHAT;
    return new ShoppingLink(this.ctx.storage,this.ctx.id.toString(),code=>ns.getByName("shopping-scope:"+code));
  }
  async createShoppingScope(owner:string,lines:Supply[],expires:number){return new ShoppingScope(this.ctx.storage).create(owner,lines,expires);}
  async useShoppingScope(actor:string,event:string,text:string){return new ShoppingScope(this.ctx.storage).use(actor,event,text);}
  async refreshShoppingScope(actor:string,lines:Supply[]){new ShoppingScope(this.ctx.storage).refresh(actor,lines);}
  async revokeShoppingScope(actor:string){new ShoppingScope(this.ctx.storage).revoke(actor);}
  private processor(): ChatProcessor | null {
    const e = this.env as Env & Record<string, string | undefined>;
    if (!e["LINQ_API_KEY"] || !e["AZURE_OPENAI_API_KEY"] || !e["AZURE_OPENAI_BASE_URL"] || !e["AZURE_OPENAI_DEPLOYMENT"]) return null;
    const testMode = e["LOCAL_TEST_MODE"] === "1"; // only ever passed as a local `--var`, never in config
    const hosts = testMode && e["LOCAL_MEDIA_HOSTS"] ? e["LOCAL_MEDIA_HOSTS"].split(",") : [...DEFAULT_ALLOWED_HOSTS];
    const cap = Number(e["VISION_DAILY_CAP"] ?? DEFAULT_VISION_CAP) || DEFAULT_VISION_CAP;
    const visionTimeout = Number(e["VISION_TIMEOUT_MS"] ?? DEFAULT_VISION_TIMEOUT_MS) || DEFAULT_VISION_TIMEOUT_MS;
    const effort = e["AZURE_REASONING_EFFORT"] as "minimal" | "low" | "medium" | "high" | undefined;
    const agg = (this.env as unknown as { AGGREGATE: DurableObjectNamespace<import("../worker/storage").AggregateStore> }).AGGREGATE.getByName(AGGREGATE_NAME);
    const bridge=(this.env as unknown as {READINESS_HUMAN?:{respond(chat:string,text:string):Promise<string>;revoke(chat:string):Promise<void>}}).READINESS_HUMAN;
    return new ChatProcessor({
      ...(bridge?{delegated:{respond:(text:string)=>bridge.respond(this.ctx.id.toString(),text),revoke:()=>bridge.revoke(this.ctx.id.toString())}}:{}),
      shoppingHelp:this.shoppingLink(),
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
      observePhoto: (trace, stage, result, http, ms, attempt) => agg.recordPhoto(trace, stage, result, http, ms, attempt),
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
      // Sandbox CHECK: off unless a way to reach Luxor AND CHECK_MODE ("owner" first, "on" once proven) are configured.
      // Preferred: the full-Node executor (CHECK_EXECUTOR_URL + CHECK_EXEC_SECRET). Fallback: the Worker's own fetch client with LUXOR_API_KEY.
      ...(checkAccess(e) && ((e["CHECK_MODE"] as string | undefined) === "owner" || (e["CHECK_MODE"] as string | undefined) === "on")
        ? {
            check: {
              mode: e["CHECK_MODE"] as "owner" | "on",
              perChatDaily: Number(e["CHECK_PER_CHAT_DAILY"] ?? DEFAULT_CHECK_PER_CHAT) || DEFAULT_CHECK_PER_CHAT,
              budget: () => agg.consumeBudget("check", Number(e["CHECK_DAILY_CAP"] ?? DEFAULT_CHECK_CAP) || DEFAULT_CHECK_CAP),
              run: (url: string, host: string) =>
                performCheck(url, host, {
                  ...(e["CHECK_EXECUTOR_URL"]
                    ? { executor: { url: e["CHECK_EXECUTOR_URL"], secret: e["CHECK_EXEC_SECRET"]!, ...(e["CHECK_AWS_KEY_ID"] && e["CHECK_AWS_SECRET"] ? { aws: { accessKeyId: e["CHECK_AWS_KEY_ID"], secretAccessKey: e["CHECK_AWS_SECRET"] } } : {}), ...(testMode ? { allowLocal: true } : {}) }, ...(testMode ? { testHosts: hosts } : {}) }
                    : { apiKey: e["LUXOR_API_KEY"]! }),
                  ...(testMode && e["LOCAL_LUXOR_BASE_URL"] ? { baseUrl: e["LOCAL_LUXOR_BASE_URL"], allowLocalHttp: true, testHosts: hosts } : {}),
                  record: (r) => agg.recordCheck(r),
                }),
            },
          }
        : {}),
      board: {
        revoke: () => this.storage.clearBoard(),
        // Off unless BOARD_ENABLED=1 (the page itself is the Shelled-built UI; see handoff/SHELLED-BRIEF.md).
        ...(e["BOARD_ENABLED"] === "1" ? { issue: () => this.boardIssue() } : {}),
      },
      ...(testMode ? { testLoopbackPages: true } : {}),
      shareContactCard: e["CONTACT_CARD_SHARE"] === "1",
      providerNotice: e["PROVIDER_NOTICE"] === "1",
      privacyUrl: PRIVACY_URL,
      log: (event, fields) => console.log(JSON.stringify({ event, ...fields })),
    });
  }

  // ---- Christmas Eve Board (private, capability-based; see src/board/session.ts) ----

  /** Issues a fresh link and replaces any earlier one. Returns the full URL (a secret: never logged). */
  private async boardIssue(): Promise<string> {
    const name = this.ctx.id.name;
    if (!name) throw new Error("chat has no name");
    const secret = newSecret();
    this.storage.putBoard({ hash: await sha256Hex(secret), expiresAt: Date.now() + BOARD_TTL_MS });
    return `${BOARD_ORIGIN}/b/#${name}.${secret}`;
  }

  /** The stored link expiry if `secretHash` is the current, unexpired link; otherwise null (invalid, rotated, expired or deleted). */
  async boardCheck(secretHash: string): Promise<number | null> {
    const b = this.storage.getBoard();
    if (!boardLinkLive(b, secretHash, Date.now())) return null;
    return b.expiresAt;
  }

  async boardRead(secretHash: string): Promise<BoardView | null> {
    if ((await this.boardCheck(secretHash)) === null) return null;
    const st = this.storage.getState();
    return boardView(st && !st.optedOut ? st : emptyState());
  }

  async boardWrite(secretHash: string, action: BoardAction): Promise<{ ok: true; view: BoardView } | { ok: false; error: string }> {
    if ((await this.boardCheck(secretHash)) === null) return { ok: false, error: "unauthorized" };
    const result=this.storage.transaction(() => {
      const st = this.storage.getState() ?? emptyState();
      const r = applyBoardAction(st, action);
      if (!r.ok) return r;
      this.storage.putState(st);
      return { ok: true as const, view: boardView(st) };
    });
    if(result.ok)await this.refreshHelper();
    return result;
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
      shoppingHelp:this.shoppingLink(),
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

  private async refreshHelper(){
    try{await this.shoppingLink().refresh(this.storage.getState()??emptyState());}
    catch{await this.ctx.storage.setAlarm(Date.now()+5000);}
  }
  override async alarm(): Promise<void> {
    if(this.ctx.id.name?.startsWith("shopping-scope:") ||
       this.ctx.storage.sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='shopping_scope'").toArray().length){
      await this.ctx.storage.deleteAll();return;
    }
    const p = this.processor();
    if (!p) {
      console.log(JSON.stringify({ event: "processor_unconfigured" }));
      await this.ctx.storage.setAlarm(Date.now() + 60_000);
      return;
    }
    const next = await p.process();
    await this.refreshHelper();
    if (next !== null) await this.ctx.storage.setAlarm(Math.max(next, Date.now() + 250));
  }
}
