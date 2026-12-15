import { beforeEach, describe, expect, it } from "vitest";
import { ChatProcessor, JOB_TTL_MS, MAX_ATTEMPTS, RATE_PER_HOUR, type ProcessorDeps } from "../../src/chat/processor";
import { MemoryChatStorage } from "../../src/chat/storage";
import type { SendOutcome } from "../../src/linq/sender";
import type { InboundMessage } from "../../src/linq/events";
import type { MediaResult } from "../../src/linq/media";
import type { VisionResult } from "../../src/azure/vision";
import { kidTablet, roboPup } from "../fixtures/extractions";
import type { LookupOutcome } from "../../src/lookup/lookup";
import type { LookupFinding } from "../../src/core";

// Everything here is a fake: no network, no Linq, no Azure. These prove the delivery/idempotency logic,
// not live behaviour.
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const visionOk = (extraction: unknown = roboPup): VisionResult => ({ ok: true, extraction, ms: 900, inputTokens: 1700, outputTokens: 120 });

const NO_INFO = {
  product_name: "Zeta Widget Brian", model_or_identifier_if_visible: null, identified: true, batteries: [], tools: [], other_items: [],
  charge_needed: "unknown", account_or_app_setup: "unknown", assembly: "unknown", estimated_prep_minutes: null, question_for_user: null,
};
const FOUND: LookupFinding = {
  source: "manufacturer", host: "zeta.example", url: "https://zeta.example/products/zeta-brain-rot-brian", canonicalName: "Zeta Widget Brain Rot Brian",
  extraction: { ...NO_INFO, batteries: [{ type: "AA", count: 3, included: "yes", evidence: "Batteries 3 x AA required, included" }] },
};

class Harness {
  storage = new MemoryChatStorage();
  t = 1_000_000;
  sends: { chatId: string; text: string; key: string; override: boolean }[] = [];
  sendScript: SendOutcome[] = []; // consumed one per send call; empty = ok
  typings = 0;
  cardShares = 0;
  deletedAttachments: string[] = [];
  mediaCalls = 0;
  mediaResult: MediaResult = { ok: true, bytes: JPEG, mime: "image/jpeg" };
  visionCalls = 0;
  visionScript: VisionResult[] = [];
  budgetLeft = 100;
  metrics: { kind: string; ms: number; ok: boolean }[] = [];
  logs: string[] = [];
  /** Advance fake time by this much per send (simulates latency). */
  sendLatency = 0;
  lookupCalls = 0;
  lookupScript: LookupOutcome[] = [];
  lookupBudgetLeft = 100;
  lookupEnabled = true;

  deps: ProcessorDeps = {
    storage: this.storage,
    now: () => this.t,
    sender: {
      send: async (chatId, text, key, override) => {
        this.t += this.sendLatency;
        const out = this.sendScript.shift() ?? { ok: true as const };
        if (out.ok) this.sends.push({ chatId, text, key, override });
        return out;
      },
      typing: async () => { this.typings++; },
      deleteAttachment: async (id) => { this.deletedAttachments.push(id); },
      shareContactCard: async () => { this.cardShares++; return "shared" as const; },
    },
    fetchMedia: async () => { this.mediaCalls++; return this.mediaResult; },
    visionBudget: async () => this.budgetLeft-- > 0,
    vision: async () => { this.visionCalls++; return this.visionScript.shift() ?? visionOk(); },
    recordMetric: async (kind, ms, ok) => { this.metrics.push({ kind, ms, ok }); },
    lookup: {
      budget: async () => this.lookupBudgetLeft-- > 0,
      run: async () => { this.lookupCalls++; return this.lookupScript.shift() ?? { ok: true as const, finding: FOUND, ms: 800, why: "manufacturer" }; },
    },
    privacyUrl: "https://example.test/#privacy",
    log: (e) => { this.logs.push(e); },
  };
  p = new ChatProcessor(this.deps);
  disableLookup() { delete this.deps.lookup; }

  text(eventId: string, text: string): InboundMessage {
    return { eventId, linqChatId: "chat_1", sender: "+447700900123", text, media: null };
  }
  photo(eventId: string, url = "https://cdn.linqapp.com/a.jpg"): InboundMessage {
    return { eventId, linqChatId: "chat_1", sender: "+447700900123", text: null, media: { id: `att_${eventId}`, url, mimeType: "image/jpeg", sizeBytes: 10 } };
  }
  /** Run until idle, advancing the fake clock to each requested wake-up. */
  async drain(maxRounds = 20): Promise<void> {
    for (let i = 0; i < maxRounds; i++) {
      const next = await this.p.process();
      if (next === null) return;
      this.t = Math.max(this.t, next);
    }
    throw new Error("did not go idle");
  }
}

let h: Harness;
beforeEach(() => { h = new Harness(); });

describe("enqueue", () => {
  it("queues once and reports duplicates for a redelivered event", () => {
    expect(h.p.enqueue(h.text("e1", "LIST"))).toBe("queued");
    expect(h.p.enqueue(h.text("e1", "LIST"))).toBe("duplicate");
    expect(h.storage.jobs.size).toBe(1);
  });
  it("rate-limits a chat after RATE_PER_HOUR inbound messages and does not keep the rejected job", () => {
    for (let i = 0; i < RATE_PER_HOUR; i++) expect(h.p.enqueue(h.text(`e${i}`, "LIST"))).toBe("queued");
    expect(h.p.enqueue(h.text("over", "LIST"))).toBe("limited");
    expect(h.storage.jobs.has("over")).toBe(false);
  });
});

describe("text flow", () => {
  it("START: welcomes, sends with stable idempotency keys derived from the event, then deletes the job", async () => {
    h.p.enqueue(h.text("evt_start", "START"));
    await h.drain();
    expect(h.sends.length).toBeGreaterThanOrEqual(1);
    expect(h.sends.every((s) => s.chatId === "chat_1")).toBe(true);
    expect(h.sends.every((s) => s.key.includes("evt_start"))).toBe(true);
    expect(new Set(h.sends.map((s) => s.key)).size).toBe(h.sends.length);
    expect(h.storage.jobs.size).toBe(0);
    expect(h.metrics.filter((m) => m.kind === "text")).toHaveLength(1);
  });

  it("a redelivered, already-completed event sends nothing further", async () => {
    h.p.enqueue(h.text("e1", "START"));
    await h.drain();
    const n = h.sends.length;
    // Linq redelivers after the job was deleted: it is re-queued, but the core knows the event.
    h.p.enqueue(h.text("e1", "START"));
    await h.drain();
    expect(h.sends.length).toBe(n);
  });
});

describe("photo flow", () => {
  async function startThenPhoto() {
    h.p.enqueue(h.text("e0", "START"));
    await h.drain();
    h.sends.length = 0;
  }

  it("fetches, reads, adds the gift, replies, deletes the attachment, and clears every temporary reference", async () => {
    await startThenPhoto();
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(h.typings).toBe(1);
    expect(h.mediaCalls).toBe(1);
    expect(h.visionCalls).toBe(1);
    expect(h.sends.map((s) => s.text).join("\n")).toMatch(/Robo-Pup/i);
    expect(h.deletedAttachments).toEqual(["att_e1"]);
    expect(h.storage.jobs.size).toBe(0);
    expect(h.storage.getState()?.gifts).toHaveLength(1);
    expect(h.metrics.some((m) => m.kind === "photo" && m.ok)).toBe(true);
    expect(h.metrics.some((m) => m.kind === "vision" && m.ok)).toBe(true);
  });

  it("a redelivered photo event after completion neither re-reads the photo nor adds a second gift", async () => {
    await startThenPhoto();
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    h.sends.length = 0;
    h.p.enqueue(h.photo("e1")); // late Linq redelivery
    await h.drain();
    expect(h.visionCalls).toBe(1);
    expect(h.mediaCalls).toBe(1);
    expect(h.storage.getState()?.gifts).toHaveLength(1);
    expect(h.sends).toHaveLength(0);
  });

  it("two DIFFERENT events with the same picture are two gifts (intentional duplicates are allowed)", async () => {
    await startThenPhoto();
    h.p.enqueue(h.photo("e1"));
    h.p.enqueue(h.photo("e2"));
    await h.drain();
    expect(h.visionCalls).toBe(2);
  });

  it("partial send then retryable failure: retry resends only the unsent replies with identical keys, applies the gift once, never repeats vision", async () => {
    await startThenPhoto();
    h.sendScript = [{ ok: true }, { ok: false, kind: "retryable", status: 503, code: 4004 }]; // 1st reply sent, 2nd fails
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    const keys = h.sends.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length); // no key sent twice
    expect(h.visionCalls).toBe(1);
    expect(h.mediaCalls).toBe(1);
    expect(h.storage.getState()?.gifts).toHaveLength(1);
    expect(h.sends.length).toBeGreaterThanOrEqual(2);
    expect(h.storage.jobs.size).toBe(0);
  });

  it("an ambiguous failure (connection error) retries with the SAME key so Linq can de-duplicate", async () => {
    await startThenPhoto();
    const seenKeys: string[] = [];
    const real = h.deps.sender.send;
    let first = true;
    h.deps.sender.send = async (c, t, k, o) => {
      seenKeys.push(k);
      if (first) { first = false; return { ok: false, kind: "retryable", status: null, code: null }; }
      return real(c, t, k, o);
    };
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(seenKeys[0]).toBe(seenKeys[1]); // identical key on the retry of the same reply
  });

  it("backs off between attempts and gives up after MAX_ATTEMPTS without a retry storm, dropping the job", async () => {
    await startThenPhoto();
    let attempts = 0;
    h.deps.sender.send = async () => { attempts++; return { ok: false, kind: "retryable", status: 503, code: null }; };
    h.p.enqueue(h.photo("e1"));
    await h.drain(40);
    expect(attempts).toBe(MAX_ATTEMPTS);
    expect(h.storage.jobs.size).toBe(0);
    expect(h.metrics.some((m) => m.kind === "photo" && !m.ok)).toBe(true);
    expect(h.visionCalls).toBe(1);
  });

  it("the retry is scheduled in the future, not immediately", async () => {
    await startThenPhoto();
    h.deps.sender.send = async () => ({ ok: false, kind: "retryable", status: 503, code: null });
    h.p.enqueue(h.photo("e1"));
    const next = await h.p.process();
    expect(next).toBeGreaterThan(h.t);
  });

  it("an opt-out (2024) is honoured: nothing is retried and the pending replies are dropped", async () => {
    await startThenPhoto();
    let attempts = 0;
    h.deps.sender.send = async () => { attempts++; return { ok: false, kind: "optout", status: 403, code: 2024 }; };
    h.p.enqueue(h.text("e1", "LIST"));
    await h.drain();
    expect(attempts).toBe(1);
    expect(h.storage.jobs.size).toBe(0);
  });

  it("a permanent send failure drops the replies without retrying", async () => {
    await startThenPhoto();
    let attempts = 0;
    h.deps.sender.send = async () => { attempts++; return { ok: false, kind: "permanent", status: 400, code: 1000 }; };
    h.p.enqueue(h.text("e1", "LIST"));
    await h.drain();
    expect(attempts).toBe(1);
    expect(h.storage.jobs.size).toBe(0);
  });

  it("an unsafe or rejected media URL becomes a helpful 'send it again' reply and adds nothing", async () => {
    await startThenPhoto();
    h.mediaResult = { ok: false, reason: "host" };
    h.p.enqueue(h.photo("e1", "https://evil.example/a.jpg"));
    await h.drain();
    expect(h.visionCalls).toBe(0);
    expect(h.storage.getState()?.gifts).toHaveLength(0);
    expect(h.sends.length).toBeGreaterThan(0);
  });

  it("a transient media failure is retried a bounded number of times, then answered", async () => {
    await startThenPhoto();
    h.mediaResult = { ok: false, reason: "network" };
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(h.mediaCalls).toBe(3);
    expect(h.visionCalls).toBe(0);
    expect(h.sends.length).toBeGreaterThan(0);
    expect(h.storage.jobs.size).toBe(0);
  });

  it("budget exhausted: no vision call, an honest 'can't read photos right now', nothing added", async () => {
    await startThenPhoto();
    h.budgetLeft = 0;
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(h.visionCalls).toBe(0);
    expect(h.storage.getState()?.gifts).toHaveLength(0);
    expect(h.sends.map((s) => s.text).join(" ")).toMatch(/can't read photos right now/i);
  });

  it("a retryable vision failure gets one more try inside the time budget, and the result is checkpointed", async () => {
    await startThenPhoto();
    h.visionScript = [{ ok: false, kind: "timeout", status: null, retryable: true, ms: 500, detail: "t" }, visionOk()];
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(h.visionCalls).toBe(2);
    expect(h.storage.getState()?.gifts).toHaveLength(1);
  });

  it("bad model output is treated as unreadable, not retried, nothing added", async () => {
    await startThenPhoto();
    h.visionScript = [{ ok: false, kind: "bad_output", status: null, retryable: false, ms: 400, detail: "x" }];
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(h.visionCalls).toBe(1);
    expect(h.storage.getState()?.gifts).toHaveLength(0);
    expect(h.sends.length).toBeGreaterThan(0);
  });

  it("model output that fails core validation (e.g. invented structure) adds nothing", async () => {
    await startThenPhoto();
    h.visionScript = [visionOk({ product_name: 5, batteries: "lots" })];
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(h.storage.getState()?.gifts).toHaveLength(0);
    expect(h.sends.length).toBeGreaterThan(0);
  });

  it("the media URL reference is cleared once the bytes were consumed", async () => {
    await startThenPhoto();
    h.deps.sender.send = async () => ({ ok: false, kind: "retryable", status: 503, code: null });
    h.p.enqueue(h.photo("e1"));
    await h.p.process(); // reads photo, first send fails -> job kept for retry
    const job = h.storage.headJob();
    expect(job?.vision?.state).toBe("done");
    expect(job?.media?.url).toBeNull();
  });
});

describe("sequencing and housekeeping", () => {
  it("processes jobs strictly in arrival order", async () => {
    h.p.enqueue(h.text("a", "START"));
    h.t += 10;
    h.p.enqueue(h.text("b", "LIST"));
    await h.drain();
    const startIdx = h.sends.findIndex((s) => s.key.includes(":a:"));
    const listIdx = h.sends.findIndex((s) => s.key.includes(":b:"));
    expect(startIdx).toBeGreaterThanOrEqual(0);
    expect(listIdx).toBeGreaterThan(startIdx);
  });

  it("expires jobs older than the TTL without replying", async () => {
    h.p.enqueue(h.text("old", "START"));
    h.t += JOB_TTL_MS + 1;
    await h.drain();
    expect(h.sends).toHaveLength(0);
    expect(h.storage.jobs.size).toBe(0);
    expect(h.logs).toContain("jobs_expired");
  });

  it("STOP's acknowledgement is the only reply sent with override_optout, and later messages get no reply", async () => {
    h.p.enqueue(h.text("e1", "START")); await h.drain(); h.sends.length = 0;
    h.t += 10; h.p.enqueue(h.text("e2", "STOP")); await h.drain();
    expect(h.sends.length).toBeGreaterThan(0);
    expect(h.sends.every((s) => s.override)).toBe(true);
    h.sends.length = 0;
    h.t += 10; h.p.enqueue(h.text("e3", "LIST")); await h.drain();
    expect(h.sends).toHaveLength(0);
  });

  it("DELETE clears gifts and leaves no job behind", async () => {
    h.p.enqueue(h.text("e0", "START")); await h.drain();
    h.t += 10; h.p.enqueue(h.photo("e1")); await h.drain();
    expect(h.storage.getState()?.gifts).toHaveLength(1);
    h.t += 10; h.p.enqueue(h.text("e2", "DELETE")); await h.drain();
    expect(h.storage.getState()?.gifts).toHaveLength(0);
    expect(h.storage.jobs.size).toBe(0);
  });

  it("measures receipt-to-first-reply latency including time spent sending", async () => {
    h.p.enqueue(h.text("e0", "START")); await h.drain(); h.metrics.length = 0;
    h.sendLatency = 250;
    h.t += 10; h.p.enqueue(h.photo("e1")); await h.drain();
    const m = h.metrics.find((x) => x.kind === "photo");
    expect(m?.ok).toBe(true);
    expect(m?.ms).toBeGreaterThanOrEqual(250);
  });

  it("a job whose chat metadata is missing is dropped silently instead of looping", async () => {
    h.storage.insertJob({ eventId: "orphan", kind: "text", receivedAt: h.t, nextAt: h.t, attempts: 0, text: "LIST" });
    await h.drain();
    expect(h.storage.jobs.size).toBe(0);
    expect(h.sends).toHaveLength(0);
  });
});

describe("automatic lookup stage", () => {
  async function start() { h.p.enqueue(h.text("e0", "START")); await h.drain(); h.sends.length = 0; }

  it("explains a failed photo, researches the supplied name and deduplicates its delivery", async () => {
    await start();
    h.mediaResult = { ok:false, reason:"network" };
    h.p.enqueue(h.photo("image")); await h.drain();
    h.p.enqueue(h.text("why", "Why can you not read photos?")); await h.drain();
    expect(h.sends.at(-1)?.text).toMatch(/retrieve.*attachment.*gift name/i);
    expect(h.storage.getState()?.gifts).toHaveLength(0);
    const message=h.text("named","It's Zeta Widget Brain Rot Brian");
    h.p.enqueue(message); await h.drain();
    h.p.enqueue(message); await h.drain();
    expect(h.lookupCalls).toBe(1);
    expect(h.visionCalls).toBe(0);
    expect(h.storage.getState()?.gifts).toHaveLength(1);
    expect(h.sends.map(s=>s.text).join(" ")).toMatch(/3 AA batteries/);
  });

  it("photo with no power info: vision, immediate reply, lookup, then a sourced second reply; one search, one vision", async () => {
    await start();
    h.visionScript = [visionOk(NO_INFO)];
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(h.visionCalls).toBe(1);
    expect(h.lookupCalls).toBe(1);
    const texts = h.sends.map((x) => x.text);
    expect(texts[0]).toMatch(/checking online/i);
    expect(texts.join("\n")).toMatch(/from the maker's site:/);
    expect(texts.join("\n")).toContain("https://zeta.example/products/zeta-brain-rot-brian");
    expect(texts.join("\n")).toMatch(/3 AA batteries — included/);
    expect(texts.join("\n")).toMatch(/Nothing to buy for this one/);
    expect(texts.join("\n")).not.toMatch(/unknown/i);
    expect(h.storage.getState()?.gifts[0]).toMatchObject({ name: "Zeta Widget Brain Rot Brian", lookup: "done" });
    expect(new Set(h.sends.map((x) => x.key)).size).toBe(h.sends.length);
    expect(h.sends.some((x) => x.key.includes("e1:lookup"))).toBe(true);
    expect(h.metrics.some((m) => m.kind === "lookup" && m.ok)).toBe(true);
    expect(h.metrics.some((m) => m.kind === "photo_done" && m.ok)).toBe(true);
    expect(h.storage.jobs.size).toBe(0);
  });

  it("a box that already answers the question does not trigger a lookup", async () => {
    await start();
    h.p.enqueue(h.photo("e1")); // default vision = roboPup (confirmed 4 AA)
    await h.drain();
    expect(h.lookupCalls).toBe(0);
  });

  it("send failure after the lookup: retried with the SAME keys, no second search, no second vision call", async () => {
    await start();
    h.visionScript = [visionOk(NO_INFO)];
    const realSend = h.deps.sender.send;
    let fail = true;
    h.deps.sender.send = async (c, t, k, o) => {
      if (fail && k.includes(":lookup")) { fail = false; return { ok: false, kind: "retryable", status: 503, code: null }; }
      return realSend(c, t, k, o);
    };
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(h.lookupCalls).toBe(1);
    expect(h.visionCalls).toBe(1);
    expect(h.sends.filter((x) => x.key.includes(":lookup")).length).toBeGreaterThan(0);
    const keys = h.sends.map((x) => x.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(h.storage.jobs.size).toBe(0);
  });

  it("lookup finds nothing: one honest message, no invented requirement", async () => {
    await start();
    h.visionScript = [visionOk(NO_INFO)];
    h.lookupScript = [{ ok: true, finding: null, ms: 900, why: "no_exact_match" }];
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(h.sends.map((x) => x.text).join("\n")).toMatch(/couldn't find battery or setup details online/i);
    expect(h.storage.getState()?.gifts[0]!.requirements.some((r) => r.kind === "battery")).toBe(false);
  });

  it("a retryable search failure gets one more try; a permanent one falls back to asking, without retry storms", async () => {
    await start();
    h.visionScript = [visionOk(NO_INFO), visionOk({ ...NO_INFO, product_name: "Other Thing" })];
    h.lookupScript = [{ ok: false, retryable: true, ms: 500, why: "search_timeout" }];
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(h.lookupCalls).toBe(2); // first failed, retried once and succeeded (default FOUND)
    h.lookupScript = [{ ok: false, retryable: false, ms: 100, why: "search_http_400" }];
    h.t += 10; h.p.enqueue(h.photo("e2"));
    await h.drain();
    expect(h.lookupCalls).toBe(3);
    expect(h.sends.map((x) => x.text).join("\n")).toMatch(/couldn't find battery or setup/i);
  });

  it("lookup budget exhausted: no search, falls back to asking the user", async () => {
    await start();
    h.lookupBudgetLeft = 0;
    h.visionScript = [visionOk(NO_INFO)];
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(h.lookupCalls).toBe(0);
    expect(h.sends.map((x) => x.text).join("\n")).toMatch(/couldn't find battery or setup/i);
    expect(h.logs).toContain("lookup_budget_exhausted");
  });

  it("lookup disabled: the user is asked instead, in two short messages", async () => {
    await start();
    h.disableLookup();
    h.visionScript = [visionOk(NO_INFO)];
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(h.sends).toHaveLength(2);
    expect(h.lookupCalls).toBe(0);
  });

  it("opt-out during sends: no lookup is run", async () => {
    await start();
    h.visionScript = [visionOk(NO_INFO)];
    h.deps.sender.send = async () => ({ ok: false, kind: "optout", status: 403, code: 2024 });
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(h.lookupCalls).toBe(0);
  });

  it("a late redelivery of a completed photo+lookup event repeats neither vision nor search", async () => {
    await start();
    h.visionScript = [visionOk(NO_INFO)];
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    h.sends.length = 0;
    h.p.enqueue(h.photo("e1"));
    await h.drain();
    expect(h.visionCalls).toBe(1);
    expect(h.lookupCalls).toBe(1);
    expect(h.sends).toHaveLength(0);
  });
});

describe("optional branded contact card", () => {
  it("is OFF unless explicitly enabled: no share call, ever", async () => {
    h.p.enqueue(h.text("e0", "START")); await h.drain();
    h.t += 10; h.p.enqueue(h.text("e1", "HELP")); await h.drain();
    expect(h.cardShares).toBe(0);
  });
  it("when enabled: offered after the first reply, then at most once per UTC day, never when opted out", async () => {
    h.deps.shareContactCard = true;
    h.p.enqueue(h.text("e0", "START")); await h.drain();
    expect(h.cardShares).toBe(1);
    h.t += 10; h.p.enqueue(h.text("e1", "HELP")); await h.drain();
    expect(h.cardShares).toBe(1); // same day
    h.t += 24 * 3600 * 1000; h.p.enqueue(h.text("e2", "HELP")); await h.drain();
    expect(h.cardShares).toBe(2); // next day
    h.t += 10; h.p.enqueue(h.text("e3", "STOP")); await h.drain();
    h.t += 24 * 3600 * 1000; h.p.enqueue(h.text("e4", "LIST")); await h.drain();
    expect(h.cardShares).toBe(2); // opted out: nothing more
  });
  it("a failed or missing card never affects the reply and is not retried the same day", async () => {
    h.deps.shareContactCard = true;
    h.deps.sender.shareContactCard = async () => { h.cardShares++; return "no_card"; };
    h.p.enqueue(h.text("e0", "START")); await h.drain();
    h.t += 10; h.p.enqueue(h.text("e1", "HELP")); await h.drain();
    expect(h.cardShares).toBe(1);
    expect(h.sends.length).toBeGreaterThan(1);
  });
});

describe("Christmas Eve Board link", () => {
  function withBoard() {
    const calls = { issued: 0, revoked: 0 };
    h.deps.board = { issue: async () => `https://example.test/b/${"c".repeat(32)}.secret${++calls.issued}`, revoke: () => { calls.revoked++; } };
    return calls;
  }
  it("without an issuer the board is honestly 'not open' and no link is created", async () => {
    h.deps.board = { revoke: () => undefined };
    h.p.enqueue(h.text("e0", "START")); await h.drain(); h.sends.length = 0;
    h.t += 10; h.p.enqueue(h.text("e1", "BOARD")); await h.drain();
    expect(h.sends.map((s) => s.text).join(" ")).toMatch(/isn't open yet/);
  });
  it("BOARD sends the link once; a retried alarm reuses the same link instead of rotating again", async () => {
    const calls = withBoard();
    h.p.enqueue(h.text("e0", "START")); await h.drain(); h.sends.length = 0;
    h.sendScript = [{ ok: false, kind: "retryable", status: 503, code: 4004 }]; // the first send fails, the alarm retries
    h.t += 10; h.p.enqueue(h.text("e1", "BOARD")); await h.drain();
    const linkMsgs = h.sends.filter((s) => s.text.includes("/b/"));
    expect(linkMsgs.length).toBeGreaterThan(0);
    expect(new Set(linkMsgs.map((s) => s.text)).size).toBe(1);
    expect(calls.issued).toBe(1);
    expect(h.sends.map((s) => s.text).join(" ")).toMatch(/Text BOARD again for a new link/);
    expect(JSON.stringify(h.storage.getState())).not.toContain("/b/");
    h.p.enqueue(h.text("e1", "BOARD")); await h.drain();
    expect(calls.issued).toBe(1); // a late duplicate must leave the delivered link usable
  });
  it("each new BOARD message rotates; DELETE and STOP revoke", async () => {
    const calls = withBoard();
    h.p.enqueue(h.text("e0", "START")); await h.drain();
    h.t += 10; h.p.enqueue(h.text("e1", "BOARD")); await h.drain();
    h.t += 10; h.p.enqueue(h.text("e2", "BOARD")); await h.drain();
    expect(calls.issued).toBe(2);
    h.t += 10; h.p.enqueue(h.text("e3", "DELETE")); await h.drain();
    expect(calls.revoked).toBe(1);
    h.t += 10; h.p.enqueue(h.text("e4", "STOP")); await h.drain();
    expect(calls.revoked).toBe(2);
    h.t += 10; h.p.enqueue(h.text("e5", "BOARD")); await h.drain();
    expect(calls.issued).toBe(2); // opted out: no new link
  });
});

describe("sandbox CHECK stage (fakes: proves staging, caps, idempotency, never a second VM)", () => {
  const OK_OUTCOME = (count = 3): import("../../src/core").CheckOutcome => ({
    ok: true, rejected: 0, identifiers: { item: "71172" },
    findings: [{ type: "AA", count, included: "yes", quote: "Batteries 3 x AA required, included" }],
    provenance: { sha256: "b".repeat(64), bytes: 224012, retrievedAt: 1_800_000_000_000, mode: "transfer", sessionId: "sess-xyz", vmMs: 1700, url: "https://zeta.example/products/zeta-brain-rot-brian" },
  });
  const withCheck = (mode: "owner" | "on" = "on", over: Partial<NonNullable<ProcessorDeps["check"]>> = {}) => {
    const calls = { runs: 0, budget: 100, urls: [] as string[] };
    h.deps.check = { mode, perChatDaily: 3, budget: async () => calls.budget-- > 0, run: async (url) => { calls.runs++; calls.urls.push(url); return OK_OUTCOME(); }, ...over };
    return calls;
  };
  /** START, then a photo whose lookup finds the maker page, so gift 1 has a source page. */
  async function withGift() {
    h.visionScript = [visionOk(NO_INFO)];
    h.p.enqueue(h.photo("p1")); await h.drain(); h.sends.length = 0;
  }
  const ownerText = (id: string, text: string): InboundMessage => ({ ...h.text(id, text), fromOwner: true });

  it("is off by default: CHECK says it isn't available and nothing runs", async () => {
    await withGift();
    h.p.enqueue(h.text("c1", "CHECK")); await h.drain();
    expect(h.sends.map((s) => s.text).join(" ")).toMatch(/CHECK isn't available yet/);
  });
  it("owner-only mode: the owner gets the sandbox check; everyone else is told it isn't available", async () => {
    const calls = withCheck("owner");
    await withGift();
    h.t += 10; h.p.enqueue(h.text("c0", "CHECK")); await h.drain();
    expect(calls.runs).toBe(0);
    expect(h.sends.map((s) => s.text).join(" ")).toMatch(/isn't available yet/);
    h.sends.length = 0;
    h.t += 10; h.p.enqueue(ownerText("c1", "CHECK")); await h.drain();
    expect(calls.runs).toBe(1);
    expect(h.sends[0]!.text).toMatch(/Checking gift 1/);
    expect(h.sends.map((s) => s.text).join("\n")).toMatch(/Checked in an isolated sandbox: the maker's page for .* \(item 71172\) says 3 AA batteries \(included\)/);
  });
  it("sends the progress message first, then the result with its own stable keys; uses the gift's maker page URL", async () => {
    const calls = withCheck("on");
    await withGift();
    h.t += 10; h.p.enqueue(h.text("c1", "CHECK 1")); await h.drain();
    expect(calls.urls).toEqual(["https://zeta.example/products/zeta-brain-rot-brian"]);
    const keys = h.sends.map((s) => s.key);
    expect(keys[0]).toBe("bni:c1:1");
    expect(keys.slice(1).every((k) => k.startsWith("bni:c1:check:"))).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
    expect(h.metrics.some((m) => m.kind === "check" && m.ok)).toBe(true);
  });
  it("a failed result send retries WITHOUT starting a second sandbox or re-applying the list change", async () => {
    const calls = withCheck("on", { run: async () => { calls0.runs++; return OK_OUTCOME(4); } });
    const calls0 = { runs: 0 };
    await withGift();
    h.t += 10;
    h.sendScript = [{ ok: true }, { ok: false, kind: "retryable", status: 503, code: 4004 }]; // progress ok, first result send fails
    h.p.enqueue(h.text("c1", "CHECK")); await h.drain();
    expect(calls0.runs).toBe(1);
    const result = h.sends.filter((s) => s.key.startsWith("bni:c1:check:"));
    expect(new Set(result.map((s) => s.key)).size).toBe(result.length);
    const st = h.storage.getState()!;
    expect(st.gifts[0]!.requirements.filter((q) => q.kind === "battery")).toHaveLength(1);
    expect(st.gifts[0]!.requirements.find((q) => q.kind === "battery")).toMatchObject({ count: 4 });
    void calls;
  });
  it("a job that was interrupted after the sandbox started never starts a second one", async () => {
    const calls = withCheck("on");
    await withGift();
    h.t += 10; h.p.enqueue(h.text("c1", "CHECK")); 
    // Simulate a crash: the checkpoint says started, no outcome.
    const job = h.storage.jobs.get("c1")!; job.check = { giftId: "gift-1", state: "started" }; h.storage.putJob(job);
    await h.drain();
    expect(calls.runs).toBe(0);
    expect(h.sends.map((s) => s.text).join(" ")).toMatch(/couldn't finish the sandbox check/);
  });
  it("a late redelivery of a completed CHECK message spends no second sandbox and sends nothing", async () => {
    const calls = withCheck("on");
    await withGift();
    h.t += 10; h.p.enqueue(h.text("c1", "CHECK")); await h.drain();
    const sent0 = h.sends.length;
    expect(calls.runs).toBe(1);
    h.p.enqueue(h.text("c1", "CHECK")); await h.drain(); // Linq redelivers after the job was deleted
    expect(calls.runs).toBe(1);
    expect(h.sends.length).toBe(sent0);
  });
  it("global daily budget exhausted: explicit message, no sandbox", async () => {
    const calls = withCheck("on", { budget: async () => false });
    await withGift();
    h.t += 10; h.p.enqueue(h.text("c1", "CHECK")); await h.drain();
    expect(calls.runs).toBe(0);
    expect(h.sends.map((s) => s.text).join(" ")).toMatch(/Today's sandbox checks are all used/);
  });
  it("per-chat daily cap: the third check runs, the fourth is refused, a new UTC day resets", async () => {
    const calls = withCheck("on");
    await withGift();
    for (let i = 1; i <= 4; i++) { h.t += 10; h.p.enqueue(h.text(`c${i}`, "CHECK")); await h.drain(); }
    expect(calls.runs).toBe(3);
    expect(h.sends.map((s) => s.text).join(" ")).toMatch(/used today's sandbox checks for this chat/);
    h.t += 24 * 3600_000; h.p.enqueue(h.text("c5", "CHECK")); await h.drain();
    expect(calls.runs).toBe(4);
  });
  it("a service that throws or hangs-up becomes an explicit failure message; the list is unchanged", async () => {
    withCheck("on", { run: async () => { throw new Error("boom lx_secret"); } });
    await withGift();
    const before = JSON.stringify(h.storage.getState()!.gifts);
    h.t += 10; h.p.enqueue(h.text("c1", "CHECK")); await h.drain();
    expect(h.sends.map((s) => s.text).join(" ")).toMatch(/couldn't finish the sandbox check/);
    expect(h.sends.map((s) => s.text).join(" ")).not.toMatch(/lx_secret|boom/);
    expect(JSON.stringify(h.storage.getState()!.gifts)).toBe(before);
  });
  it("opted-out chats are never checked or messaged", async () => {
    const calls = withCheck("on");
    await withGift();
    h.t += 10; h.p.enqueue(h.text("s1", "STOP")); await h.drain(); h.sends.length = 0;
    h.t += 10; h.p.enqueue(h.text("c1", "CHECK")); await h.drain();
    expect(calls.runs).toBe(0);
    expect(h.sends).toHaveLength(0);
  });
  it("CHECK with no maker page, an unknown gift or two gifts asks instead of spending a sandbox", async () => {
    const calls = withCheck("on");
    h.lookupScript = [{ ok: false, retryable: false, why: "none", ms: 100 }];
    h.visionScript = [visionOk(NO_INFO)];
    h.p.enqueue(h.photo("p1")); await h.drain(); h.sends.length = 0; // lookup found nothing: no source page
    h.t += 10; h.p.enqueue(h.text("c1", "CHECK")); await h.drain();
    expect(calls.runs).toBe(0);
    expect(h.sends.map((s) => s.text).join(" ")).toMatch(/don't have the maker's page/);
  });
  it("the public feed gets only generic check lines", async () => {
    withCheck("on");
    const kinds: string[] = [];
    h.deps.mirror = async (k) => { kinds.push(k); };
    await withGift();
    h.t += 10; h.p.enqueue(h.text("c1", "CHECK")); await h.drain();
    expect(kinds).toContain("check_completed");
    expect(kinds.filter((k) => !/^[a-z_]+$/.test(k))).toEqual([]);
  });
});

it("records operational stages for a refused vision request without retaining request data in the trace", async () => {
  const h = new Harness();
  const stages: unknown[][] = [];
  h.deps.observePhoto = async (...args) => { stages.push(args); };
  h.visionScript = [{ ok: false, kind: "http", status: 400, retryable: false, detail: "private provider text", ms: 817 }];
  h.p.enqueue(h.photo("envelope", "https://cdn.linqapp.com/private?signature=secret"));
  await h.drain();
  expect(stages.map(row => row.slice(1,4))).toContainEqual(["provider", "http", 400]);
  expect(stages.map(row => row.slice(1,3))).toContainEqual(["persist", "no_add"]);
  expect(JSON.stringify(stages)).not.toMatch(/secret|private|signature|envelope|chat_1|447700/);
  expect(h.visionCalls).toBe(1);
});

describe("item-specific evidence and label replies",()=>{
  async function setup(){
    h.disableLookup();h.visionScript=[visionOk(kidTablet)];h.p.enqueue(h.photo("g1"));await h.drain();
    h.sendScript=[{ok:true,messageId:"linq-prompt"}];h.p.enqueue(h.text("p1","PREP 1"));await h.drain();
    expect(h.sends.at(-1)?.text).toContain("DONE 1 charge");
    h.p.enqueue(h.text("ev1","EVIDENCE 1"));await h.drain();
    expect(h.sends.at(-1)?.text).toContain("Charge 4 hours before first use");
  }
  it("updates the referenced item while preserving a newer gift and its household evidence",async()=>{
    await setup();h.visionScript=[visionOk(roboPup)];h.p.enqueue(h.photo("g2"));await h.drain();
    h.visionScript=[visionOk({...kidTablet,other_items:[{name:"microSD card",count:2,included:"no",evidence:"Two microSD cards required"}]})];
    h.p.enqueue({...h.photo("reply"),replyTo:"linq-prompt"});await h.drain();
    expect(h.storage.getState()?.gifts.map(g=>g.identifier)).toEqual(["T7","RP-200"]);
    expect(h.storage.getState()?.gifts[0]?.requirements.find(r=>r.kind==="supply")?.count).toBe(2);
    const calls=h.visionCalls;h.p.enqueue({...h.photo("old"),replyTo:"linq-prompt"});await h.drain();
    expect(h.visionCalls).toBe(calls);
  });
  it("declines a contradictory caption, unknown or expired thread without research or inventory changes",async()=>{
    await setup();const n=h.visionCalls;
    for (const [event,replyTo,text] of [["other","wrong","PHOTO 1"],["mismatch","linq-prompt","PHOTO 2"]]){
      h.p.enqueue({...h.photo(event!),replyTo,text:text!});await h.drain();
      expect(h.sends.at(-1)?.text).toContain("current item");
    }
    h.t+=3600001;
    h.p.enqueue({...h.photo("expired"),replyTo:"linq-prompt"});await h.drain();
    expect(h.visionCalls).toBe(n);expect(h.storage.getState()?.inventory).toEqual({});
  });
  it("uses captioned photos on any direct transport and withholds a different product's requirements",async()=>{
    await setup();h.visionScript=[visionOk(roboPup)];h.p.enqueue({...h.photo("other"),text:"PHOTO 1"});await h.drain();
    expect(h.sends.at(-1)?.text).toContain("different item");
    expect(h.storage.getState()?.gifts.map(g=>g.identifier)).toEqual(["T7"]);
  });
  it("a new direct conversation cannot use an old thread or receive its queued answer",async()=>{
    await setup();const n=h.visionCalls;
    h.p.enqueue({...h.photo("other-chat"),linqChatId:"another",replyTo:"linq-prompt"});await h.drain();
    expect(h.visionCalls).toBe(n);
    h.p.enqueue(h.text("delete","DELETE"));await h.drain();
    expect(h.storage.getMeta()?.threads?.length??0).toBe(0);
    expect(h.storage.getState()?.gifts).toHaveLength(0);
  });
});
