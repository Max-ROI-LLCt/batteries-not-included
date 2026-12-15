import type { HouseholdState } from "../core";

export interface Job {
  sourceChat?: string;
  target?: import("../core/gift-context").GiftContext;
  invalidPhotoTarget?: boolean;
  delegatedReply?:string;
  shoppingReply?:import("./shopping-help").HelpReply;
  eventId: string;
  kind: "text" | "photo";
  /** Webhook arrival (ms epoch). Basis of the receipt-to-reply latency measurement. */
  receivedAt: number;
  /** Earliest time this job may run (retry backoff). */
  nextAt: number;
  attempts: number;
  /** Temporary: deleted with the job. Never logged. */
  text?: string;
  /** Temporary media reference. The URL is cleared as soon as the bytes were consumed. */
  media?: { id: string; url: string | null; declared?: string } | null;
  typingSent?: boolean;
  photoTrace?: string;
  visionAttempts?: number;
  /** Checkpoint so a retry never repeats a (paid) vision call. */
  vision?: { state: "done"; extraction: unknown } | { state: "failed"; reason: "unreadable" | "unavailable"; issue?: import("../core/types").PhotoIssue };
  /** Checkpoint of the online lookup so a retry never repeats a (paid) search. */
  lookup?: { giftId: string; finding: import("../core").LookupFinding | null };
  /** The message came from the owner's own number (set by the webhook; used only to stage CHECK). */
  owner?: boolean;
  /** CHECK checkpoint: "started" is written BEFORE the sandbox runs, so a crash/retry can never start a second VM. */
  check?: { giftId: string; state: "started" | "done"; outcome?: import("../core").CheckOutcome };
  firstReplyAt?: number;
  /** The board link issued for this BOARD message (a capability: deleted with the job, never logged). */
  board?: { url: string };
}

export interface ChatMeta {
  linqChatId: string;
  threads?: Array<{ message: string; target: import("../core/gift-context").GiftContext; expires: number }>;
  /** UTC day (YYYY-MM-DD) on which we last offered the contact card in this chat (at most once a day). */
  cardDay?: string;
  /** Sandbox CHECKs started in this chat today (UTC), for the per-chat cap. */
  checkDay?: { day: string; n: number };
}

/** Everything the processor needs from persistence. Backed by Durable Object SQLite in production. */
export interface ChatStorage {
  getState(): HouseholdState | null;
  putState(s: HouseholdState): void;
  getMeta(): ChatMeta | null;
  putMeta(m: ChatMeta): void;
  /** false if a job with this event id already exists. */
  insertJob(job: Job): boolean;
  /** Oldest job by receivedAt. */
  headJob(): Job | null;
  putJob(job: Job): void;
  deleteJob(eventId: string): void;
  /** Drop jobs received before `cutoff`; returns how many. */
  purgeJobsBefore(cutoff: number): number;
  /** Increment and return the inbound counter for an hour bucket. */
  bumpRate(hourBucket: number): number;
  transaction<T>(fn: () => T): T;
}

export type EnqueueResult = "queued" | "duplicate" | "limited";
