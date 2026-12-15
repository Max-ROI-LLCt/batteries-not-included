import { currentGift, giftContext } from "../core/gift-context";
import { handlesShoppingHelp, type HelpReply } from "./shopping-help";
// Per-chat job processor. One instance runs inside each chat's Durable Object, strictly one job at a
// time in arrival order. Designed for at-least-once alarms:
//   * every external step is checkpointed (vision result, state+reply plan) before the next one starts;
//   * the readiness core applies each event's mutation exactly once, and replays only UNSENT replies
//     with the SAME idempotency keys, so a retry can never double-apply a gift or double-send a reply;
//   * failures are bounded (MAX_ATTEMPTS, backoff); an opt-out (Linq 2024) is honoured and never retried.
import { emptyState, handleEvent, markSent, parseExtraction, parseCommand, resolveCheckTarget, type HouseholdState, type InboundEvent, type LookupFinding, type Outbound } from "../core";
import type { CheckOutcome } from "../core";
import type { VisionResult } from "../azure/vision";
import type { MediaResult } from "../linq/media";
import type { LookupOutcome } from "../lookup/lookup";
import type { InboundMessage } from "../linq/events";
import type { Sender } from "../linq/sender";
import type { ChatStorage, EnqueueResult, Job } from "./types";
import { activityFor } from "./activity";

export const MAX_ATTEMPTS = 6;
export const JOB_TTL_MS = 60 * 60 * 1000;
export const RATE_PER_HOUR = 60;
const BACKOFF_MS = [2_000, 5_000, 15_000, 30_000, 60_000, 60_000];
const MEDIA_TRANSIENT_ATTEMPTS = 3;
const VISION_SECOND_TRY_BEFORE_MS = 6_000;

export interface ProcessorDeps {
  shoppingHelp?:{respond(text:string,event:string,household:HouseholdState):Promise<HelpReply>;revoke():Promise<void>};
  delegated?:{respond(text:string):Promise<string>;revoke():Promise<void>};
  storage: ChatStorage;
  now(): number;
  sender: Sender;
  fetchMedia(url: string): Promise<MediaResult>;
  /** Consume one unit of the global daily vision budget. false = exhausted. */
  visionBudget(): Promise<boolean>;
  vision(bytes: Uint8Array, mime: string): Promise<VisionResult>;
  observePhoto?(trace: string, stage: string, result: string, http: number, ms: number, attempt: number): Promise<void>;
  recordMetric(kind: string, ms: number, ok: boolean): Promise<void>;
  /** Automatic online lookup (web search + page verification). Absent = disabled: the user is asked instead. */
  lookup?: {
    budget(): Promise<boolean>;
    run(name: string, identifier: string | null): Promise<LookupOutcome>;
  };
  /**
   * Sandbox CHECK (Luxor). Absent = off. mode "owner" = only messages from the owner's own number (staged rollout before it is
   * advertised); "on" = everyone, bounded by the global and per-chat daily caps.
   */
  check?: {
    mode: "owner" | "on";
    perChatDaily: number;
    budget(): Promise<boolean>;
    run(url: string, host: string): Promise<CheckOutcome>;
  };
  /** Local test harness only. */
  testLoopbackPages?: boolean;
  /** Off unless the owner approves and configures a contact card: share it at most once per UTC day per chat, after our first reply. */
  shareContactCard?: boolean;
  /** Mention the provider's automatic sandbox notice in the welcome (remove when the line is no longer a test line). */
  providerNotice?: boolean;
  /** Christmas Eve Board capability links. Absent = the board is not open. `issue` rotates: the previous link stops working. */
  board?: { issue?: () => Promise<string>; revoke(): void };
  privacyUrl: string | null;
  /** Public activity feed: generic allowlisted keys only (see ./activity.ts). Failure never blocks a reply. */
  mirror?(kind: string, ms?: number | null): Promise<void>;
  /** Sanitised, identifier-free structured logging only. */
  log(event: string, fields?: Record<string, string | number | boolean>): void;
}

export class ChatProcessor {
  constructor(private readonly d: ProcessorDeps) {}
  /** Best-effort side effects (public feed) settled at the end of each step; a failure never affects a reply. */
  private bg: Promise<unknown>[] = [];

  /** Persist the minimum needed to reply later. Safe to call repeatedly for the same event. */
  enqueue(msg: InboundMessage): EnqueueResult {
    const { storage: s } = this.d;
    const now = this.d.now();
    return s.transaction(() => {
      const previous = s.getMeta();
      const threads = previous?.linqChatId === msg.linqChatId ? (previous.threads ?? []).filter(t => t.expires > now) : [];
      const state = s.getState();
      const freshControl = !state?.events.some(e => e.eventId === msg.eventId) && /^(?:STOP|DELETE)$/i.test(msg.text?.trim() ?? "");
      const meta = {...previous, linqChatId:msg.linqChatId, threads:freshControl ? [] : threads};
      s.putMeta(meta);
      const match = msg.media && /^PHOTO\s+(\d{1,6})$/i.exec(msg.text?.trim() ?? "");
      const indexed = match && state?.gifts.find(g => g.number === Number(match[1]));
      const thread = msg.replyTo && threads.find(t => t.message === msg.replyTo);
      const target = thread ? thread.target : !msg.replyTo && indexed ? giftContext(indexed) : undefined;
      const conflicting = thread && match && thread.target.giftNumber !== Number(match[1]);
      const job: Job = {
        eventId: msg.eventId, sourceChat:msg.linqChatId, target,
        invalidPhotoTarget:!!(msg.media && (msg.replyTo || match) && (!target || conflicting)),
        kind: msg.media ? "photo" : "text",
        receivedAt: now,
        nextAt: now,
        attempts: 0,
        ...(msg.media ? { photoTrace: crypto.randomUUID(), media: { id: msg.media.id, url: msg.media.url, declared: msg.media.mimeType } } : { text: msg.text ?? "" }),
        ...(msg.fromOwner ? { owner: true } : {}),
      };
      if (!s.insertJob(job)) return "duplicate"; // Linq redelivery: already queued or already handled
      if (s.bumpRate(Math.floor(now / 3_600_000)) > RATE_PER_HOUR) {
        s.deleteJob(msg.eventId);
        return "limited";
      }
      return "queued";
    });
  }

  /** Run ready jobs. Returns the epoch ms at which the DO alarm should fire next, or null if idle. */
  async process(): Promise<number | null> {
    const { storage: s } = this.d;
    const purged = s.purgeJobsBefore(this.d.now() - JOB_TTL_MS);
    if (purged) this.d.log("jobs_expired", { count: purged });

    for (let i = 0; i < 25; i++) {
      const job = s.headJob();
      if (!job) return null;
      if (job.nextAt > this.d.now()) return job.nextAt;
      const outcome = await this.step(job);
      await Promise.allSettled(this.bg.splice(0));
      if (outcome === "retry") return s.headJob()?.nextAt ?? null;
    }
    return this.d.now() + 1_000; // yield; more work remains
  }

  private backoff(job: Job): void {
    job.attempts += 1;
    job.nextAt = this.d.now() + (BACKOFF_MS[Math.min(job.attempts - 1, BACKOFF_MS.length - 1)] ?? 60_000);
    this.d.storage.putJob(job);
  }

  private async step(job: Job): Promise<"done" | "retry"> {
    const { storage: s, sender } = this.d;
    const meta = s.getMeta();
    if (!meta) { s.deleteJob(job.eventId); return "done"; } // cannot reply without a chat; nothing to do

    if (job.sourceChat && job.sourceChat !== meta.linqChatId) {s.deleteJob(job.eventId);return "done";}
    if (job.target && job.kind === "photo" && !currentGift(s.getState() ?? emptyState(),job.target)) job.invalidPhotoTarget=true;

    // 1. Typing indicator for photos (best effort, once).
    if (job.kind === "photo" && !job.typingSent) {
      await sender.typing(meta.linqChatId);
      job.typingSent = true;
      s.putJob(job);
    }

    // 2. Read the photo (checkpointed: a retry never repeats a paid vision call). A late redelivery of an
    //    event the chat already applied must not spend vision budget either: the core replays only unsent replies.
    const alreadyApplied = s.getState()?.events.some((e) => e.eventId === job.eventId) === true;
    if (job.kind === "photo" && !job.invalidPhotoTarget && !job.vision && !alreadyApplied) {
      const r = await this.readPhoto(job);
      if (r === "retry") return "retry";
    }

    // 3. Apply the event to chat state exactly once (duplicate-aware) and persist state + reply plan.
    const delegatedText=job.kind==="text" && /^(?:SHARE|CONFIRM) (?:p-)?[a-f0-9]{24}(?: |$)/i.test(job.text??"");
    if(delegatedText && !alreadyApplied && !s.getState()?.optedOut && !job.delegatedReply){
      job.delegatedReply=this.d.delegated?await this.d.delegated.respond(job.text!):"Job clarification is currently closed.";
      s.putJob(job);
    }
    const helping=job.kind==="text" && !!this.d.shoppingHelp && handlesShoppingHelp((job.text??"").trim());
    if(helping && !alreadyApplied && !job.shoppingReply && !s.getState()?.optedOut){
      job.shoppingReply=await this.d.shoppingHelp!.respond(job.text!.trim(),job.eventId,s.getState()??emptyState());s.putJob(job);
    }
    const event: InboundEvent =
      job.invalidPhotoTarget ? {kind:"delegated_reply",eventId:job.eventId,message:"I couldn’t match that photo to a current item. Text LIST, then send the photo in a new message with PHOTO and its item number."} :
      helping ? {kind:"shopping_help",eventId:job.eventId,message:job.shoppingReply?.message??"",stock:job.shoppingReply?.stock} : delegatedText ? {kind:"delegated_reply",eventId:job.eventId,message:job.delegatedReply??""} : job.kind === "text"
        ? { eventId: job.eventId, kind: "text", text: job.text ?? "" }
        : {
            eventId: job.eventId,
            kind: "photo", context: job.target,
            extraction: job.vision?.state === "done" ? job.vision.extraction : null,
            issue: job.vision?.state === "failed" ? job.vision.issue : undefined,
            unavailable: job.vision?.state === "failed" && job.vision.reason === "unavailable",
          };
    const checkOn = this.d.check !== undefined && (this.d.check.mode === "on" || job.owner === true);
    const opts: { privacyUrl: string | null; lookup: boolean; providerNotice: boolean; boardLink?: string; check: boolean; boardOpen?: boolean; testLoopbackPages?: boolean } = { privacyUrl: this.d.privacyUrl, lookup: this.d.lookup !== undefined, providerNotice: this.d.providerNotice === true, check: checkOn, ...(this.d.board?.issue ? { boardOpen: true } : {}), ...(this.d.testLoopbackPages ? { testLoopbackPages: true } : {}) };
    const cmd = job.kind === "text" ? parseCommand(job.text ?? "").type : null;
    if (cmd === "board" && !alreadyApplied && this.d.board?.issue && s.getState()?.optedOut !== true) {
      // Checkpointed: an at-least-once retry reuses the same link instead of rotating it again.
      if (!job.board) { job.board = { url: await this.d.board.issue() }; s.putJob(job); }
      opts.boardLink = job.board.url;
    }
    const apply = (ev: InboundEvent) => {
      const before = s.getState();
      const r = s.transaction(() => {
        const x = handleEvent(s.getState() ?? emptyState(), ev, opts);
        if (!x.duplicate && ev.kind === "text" && (cmd === "delete" || cmd === "stop")) this.d.board?.revoke();
        s.putState(x.state);
        return x;
      });
      // Public feed: once per genuinely new event (never for a redelivery), generic keys only, best effort.
      if (!r.duplicate && this.d.mirror) {
        for (const k of activityFor(before, r.state, ev)) this.bg.push(this.d.mirror(k));
      }
      return r;
    };
    const previousCount = job.kind === "photo" ? s.getState()?.gifts.length ?? 0 : 0;
    const result = apply(event);
    if (job.kind === "photo" && !result.duplicate)
      this.observe(job, "persist", result.state.gifts.length > previousCount ? "added" :
        job.vision?.state === "done" && parseExtraction(job.vision.extraction).ok && !result.state.optedOut ? "processed" : "no_add");

    // Revoke a shared answer even when delivery of the STOP/DELETE acknowledgment is delayed.
    let revokePending=false;
    if(this.d.shoppingHelp && (cmd==="stop" || cmd==="delete")){try{await this.d.shoppingHelp.revoke();}catch{revokePending=true;}}
    if(this.d.delegated && (cmd==="stop" || cmd==="delete")){
      try {await this.d.delegated.revoke();} catch {revokePending=true;}
    }
    let status = await this.sendAll(job, job.eventId, result.replies);
    if (status === "retry") return "retry";
    if (revokePending) {this.backoff(job);return "retry";}

    // 4b. Photo of a gift whose box did not settle its power needs: automatic online lookup (checkpointed; the result
    //     is a separate, duplicate-safe event with its own idempotency keys). Skipped if the user opted out or sends were dropped.
    if (status === "ok" && this.d.lookup && (job.kind === "photo" || job.kind === "text")) {
      const giftId =
        job.lookup?.giftId ?? s.getState()?.gifts.find((g) => g.lookup === "pending" && g.createdByEvent === job.eventId)?.id;
      if (giftId) {
        if (!job.lookup) await this.runLookup(job, giftId);
        const lres = apply({ eventId: `${job.eventId}:lookup`, kind: "lookup", giftId, finding: job.lookup?.finding ?? null });
        status = await this.sendAll(job, `${job.eventId}:lookup`, lres.replies);
        if (status === "retry") return "retry";
        if (status === "ok") await this.d.recordMetric("photo_done", this.d.now() - job.receivedAt, true);
      }
    }

    // 4b'. Sandbox CHECK (explicit command only). Checkpointed like the lookup: the outcome is a separate, duplicate-safe event
    //      with its own idempotency keys, and a VM is never started twice for one message.
    if (status === "ok" && job.kind === "text" && cmd === "check" && checkOn && s.getState()?.optedOut !== true) {
      const st = s.getState();
      const arg = (parseCommand(job.text ?? "") as { arg?: string }).arg ?? "";
      const target = st ? resolveCheckTarget(st, arg) : null;
      if (target?.kind === "gift") {
        // A late redelivery of a CHECK message that already completed must not spend a second sandbox: the result event is known.
        const checkEventId = `${job.eventId}:check`;
        const resultKnown = st?.events.some((e) => e.eventId === checkEventId) === true;
        if (!resultKnown && !job.check?.outcome) await this.runCheck(job, target.giftId);
        const cres = apply({ eventId: checkEventId, kind: "check", giftId: target.giftId, outcome: job.check?.outcome ?? { ok: false, reason: "unavailable" } });
        status = await this.sendAll(job, `${job.eventId}:check`, cres.replies);
        if (status === "retry") return "retry";
      }
    }

    // 4c. Optional branded contact card (default off). Only after at least one reply was accepted; once per day per chat.
    if (this.d.shareContactCard && job.firstReplyAt !== undefined && !s.getState()?.optedOut) await this.offerContactCard();

    // 5. Finished: delete the inbound attachment (best effort) and every temporary reference.
    if (job.media?.id) await sender.deleteAttachment(job.media.id);
    s.deleteJob(job.eventId);
    return "done";
  }

  private async offerContactCard(): Promise<void> {
    const { storage: s, sender } = this.d;
    const meta = s.getMeta();
    if (!meta) return;
    const day = new Date(this.d.now()).toISOString().slice(0, 10);
    if (meta.cardDay === day) return;
    s.putMeta({ ...meta, cardDay: day }); // mark first: a failure must never turn into a retry storm
    const r = await sender.shareContactCard(meta.linqChatId);
    this.d.log("contact_card", { result: r });
  }

  /** Send unsent replies in order. "dropped" = opt-out/permanent failure/gave up: the rest are discarded, not retried. */
  private async sendAll(job: Job, eventId: string, replies: Outbound[]): Promise<"ok" | "retry" | "dropped"> {
    const { storage: s, sender } = this.d;
    const meta = s.getMeta();
    if (!meta) return "dropped";
    for (const reply of replies) {
      const out = await sender.send(meta.linqChatId, reply.text, reply.idempotencyKey, reply.overrideOptout === true);
      if (out.ok) {
        const current = s.getMeta();
        if (out.messageId && reply.giftContext && current?.linqChatId === meta.linqChatId && !s.getState()?.optedOut) {
          const previous=(current.threads??[]).filter(t=>t.expires>this.d.now() && t.message!==out.messageId);
          current.threads=[...previous.slice(-7),{message:out.messageId,target:reply.giftContext,expires:this.d.now()+3600000}];
          s.putMeta(current);
        }
        this.markSent(eventId, reply.idempotencyKey);
        if (job.firstReplyAt === undefined) {
          job.firstReplyAt = this.d.now();
          s.putJob(job);
          await this.d.recordMetric(job.kind, job.firstReplyAt - job.receivedAt, true);
          const st = s.getState();
          if (this.d.mirror && st && !st.mirrorOptOut && !st.optedOut) this.bg.push(this.d.mirror("reply_sent", job.firstReplyAt - job.receivedAt));
        }
        continue;
      }
      if (out.kind === "optout") {
        this.d.log("send_optout", { status: out.status ?? 0 });
        this.dropRemaining(eventId, replies);
        return "dropped";
      }
      if (out.kind === "permanent") {
        this.d.log("send_permanent_failure", { status: out.status ?? 0, code: out.code ?? 0 });
        this.dropRemaining(eventId, replies);
        return "dropped";
      }
      if (job.attempts + 1 >= MAX_ATTEMPTS) {
        this.d.log("send_gave_up", { attempts: job.attempts + 1 });
        this.dropRemaining(eventId, replies);
        await this.d.recordMetric(job.kind, this.d.now() - job.receivedAt, false);
        return "dropped";
      }
      this.d.log("send_retry", { attempt: job.attempts + 1, status: out.status ?? 0 });
      this.backoff(job);
      return "retry";
    }
    return "ok";
  }

  private async runCheck(job: Job, giftId: string): Promise<void> {
    const { storage: s } = this.d;
    const check = this.d.check!;
    const finish = (outcome: CheckOutcome) => { job.check = { giftId, state: "done", outcome }; s.putJob(job); };
    if (job.check?.state === "started") {
      // An earlier attempt began and did not record a result (crash or restart). Never start a second sandbox for one message.
      this.d.log("check_interrupted");
      return finish({ ok: false, reason: "unavailable" });
    }
    const g = s.getState()?.gifts.find((x) => x.id === giftId);
    if (!g?.sourcePage) return finish({ ok: false, reason: "document" });
    const day = new Date(this.d.now()).toISOString().slice(0, 10);
    const meta = s.getMeta();
    const used = meta?.checkDay?.day === day ? meta.checkDay.n : 0;
    if (used >= check.perChatDaily) return finish({ ok: false, reason: "limit" });
    if (!(await check.budget())) { this.d.log("check_budget_exhausted"); return finish({ ok: false, reason: "budget" }); }
    // Checkpoint BEFORE the paid run; the per-chat count is consumed with it.
    s.transaction(() => {
      if (meta) s.putMeta({ ...meta, checkDay: { day, n: used + 1 } });
      job.check = { giftId, state: "started" };
      s.putJob(job);
    });
    const t0 = this.d.now();
    let outcome: CheckOutcome;
    try { outcome = await check.run(g.sourcePage.url, g.sourcePage.host); } catch { outcome = { ok: false, reason: "unavailable" }; }
    await this.d.recordMetric("check", this.d.now() - t0, outcome.ok);
    this.d.log("check", { ok: outcome.ok, reason: outcome.ok ? "ok" : outcome.reason, ms: this.d.now() - t0 });
    finish(outcome);
  }

  private async runLookup(job: Job, giftId: string): Promise<void> {
    const { storage: s } = this.d;
    const lookup = this.d.lookup!;
    const g = s.getState()?.gifts.find((x) => x.id === giftId);
    let finding: LookupFinding | null = null;
    if (g) {
      job.lookup = { giftId, finding: null };
      s.putJob(job);
      if (await lookup.budget()) {
        const t0 = this.d.now();
        let r = await lookup.run(g.name, g.identifier);
        if (!r.ok && r.retryable && this.d.now() - t0 < 6_000 && await lookup.budget()) r = await lookup.run(g.name, g.identifier);
        await this.d.recordMetric("lookup", r.ms, r.ok);
        this.d.log("lookup", { ok: r.ok, why: r.why, ms: r.ms });
        finding = r.ok ? r.finding : null;
      } else {
        this.d.log("lookup_budget_exhausted");
      }
    }
    job.lookup = { giftId, finding };
    s.putJob(job);
  }

  private observe(job: Job, stage: string, result: string, http = 0, ms = 0): void {
    if (this.d.observePhoto && job.photoTrace)
      this.bg.push(this.d.observePhoto(job.photoTrace, stage, result, http, ms, job.visionAttempts ?? 0).catch(() => {}));
  }

  private async readPhoto(job: Job): Promise<"ok" | "retry"> {
    const { storage: s } = this.d;
    const fail = (issue: import("../core/types").PhotoIssue) => {
      job.vision = { state: "failed", issue, reason: issue === "budget" || issue === "reader" ? "unavailable" : "unreadable" };
      if (job.media) job.media.url = null;
      s.putJob(job);
      return "ok" as const;
    };
    const url = job.media?.url ?? null;
    if (!url) return fail("download");

    const mime = (value?: string) => /^(?:image\/(?:jpeg|png|gif|webp|heic|heif|tiff))$/.test(value ?? "") ? value!.slice(6) : "other";
    this.observe(job, "declared", mime(job.media?.declared));
    const start = this.d.now();
    const m = await this.d.fetchMedia(url);
    if (!m.ok) {
      this.observe(job, "media", m.reason, m.status, this.d.now() - start);
      const transient = m.reason === "timeout" || m.reason === "network" || m.reason === "status";
      if (transient && job.attempts + 1 < MEDIA_TRANSIENT_ATTEMPTS) {
        this.d.log("media_retry", { reason: m.reason });
        this.backoff(job);
        return "retry";
      }
      this.d.log("media_rejected", { reason: m.reason });
      return fail(m.reason === "too_large" ? "size" : m.reason === "type" ? "format" : "download");
    }

    this.observe(job, "sniffed", mime(m.mime), 0, this.d.now() - start);
    this.observe(job, "size", m.bytes.length <= 256 * 1024 ? "small" : m.bytes.length <= 2 ** 20 ? "medium" : "large");
    if (!(await this.d.visionBudget())) {
      this.observe(job, "budget", "exhausted");
      this.d.log("vision_budget_exhausted");
      return fail("budget");
    }

    this.observe(job, "budget", "admitted");
    const read = async () => {
      job.visionAttempts = (job.visionAttempts ?? 0) + 1;
      const v = await this.d.vision(m.bytes, m.mime);
      this.observe(job, "provider", v.ok ? "ok" : v.kind, v.ok ? 200 : v.status ?? 0, v.ms);
      if (!v.ok && (v.kind === "http" || v.detail === "invalid_json"))
        this.observe(job, "provider_code", ["policy","image","rate","invalid_json"].includes(v.detail) ? v.detail : "other", v.status ?? 0);
      return v;
    };
    const t0 = this.d.now();
    let v = await read();
    if (!v.ok && v.retryable && this.d.now() - t0 < VISION_SECOND_TRY_BEFORE_MS) {
      this.d.log("vision_second_try", { kind: v.kind, status: v.status ?? 0 });
      v = await read();
    }
    await this.d.recordMetric("vision", v.ms, v.ok);
    if (v.ok) {
      this.observe(job, "schema", parseExtraction(v.extraction).ok ? "valid" : "invalid");
      job.vision = { state: "done", extraction: v.extraction };
      if (job.media) job.media.url = null; // bytes consumed: drop the reference
      s.putJob(job);
      return "ok";
    }
    this.d.log("vision_failed", { kind: v.kind, status: v.status ?? 0 });
    return fail(v.kind === "bad_output" ? "unreadable" : "reader");
  }

  private markSent(eventId: string, key: string): void {
    const { storage: s } = this.d;
    s.transaction(() => {
      const st = s.getState();
      if (st) s.putState(markSent(st, eventId, key));
    });
  }

  private dropRemaining(eventId: string, replies: Outbound[]): void {
    for (const r of replies) this.markSent(eventId, r.idempotencyKey);
  }
}

export type { HouseholdState };
