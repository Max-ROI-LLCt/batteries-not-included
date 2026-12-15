import { componentRequirements, optionalPower, printedComponent, reconcileBatteries } from "./battery-evidence";
import {setInstallation} from "./installation";
import { currentGift, evidenceText, giftContext, taskPrompt } from "./gift-context";
import {preparationWindow} from "./preparation-window";
// Event-driven readiness engine. Pure functions over JSON state: no Linq, no network, no clock.
//
// Delivery model (matches the at-least-once alarm design in CLAUDE.md):
//   * handleEvent applies each eventId's state change exactly once.
//   * A repeated eventId never mutates state; it returns only the replies not yet confirmed
//     sent (markSent), with the SAME idempotency keys, so a retry after a failed send can
//     resend safely without re-applying the gift mutation.
import { parseCommand, type Command } from "./commands";
import { PUBLIC_ORIGIN } from "../site";
import { applyManufacturerBatteries, deriveQuestion as deriveGiftQuestion, mergeIntoGift, needsLookup, newGift, sameProduct } from "./gifts";
import { parseExtraction } from "./extraction";
import { computeReadiness, inventoryKey } from "./readiness";
import {
  checkFailed,
  checkNoFinding,
  checkResultText,
  checkStarted,
  giftAdded,
  giftCorrected,
  giftLookingUp,
  lookupNothing,
  lookupResult,
  helpText,
  listText,
  shopText,
  chunk,
  storeText,
  tonightText,
  welcome,
} from "./render";
import { photoRecovery, nameAfterPhoto } from "./photo-recovery";
import { normalizeItemName, safePageUrl, tokenize } from "./text";
import type { CheckOutcome, Gift, HandleResult, HouseholdState, InboundEvent, Outbound, PrepJob } from "./types";

export const MAX_EVENTS = 500;
const MAX_EVENT_ID = 256;

export interface EngineOptions {
  /** Public privacy page URL for the START message. Omitted until one exists. */
  privacyUrl?: string | null;
  /** Test-line only: mention that the text-message provider may have sent its own automatic notice first. */
  providerNotice?: boolean;
  /** Private Christmas Eve Board link for THIS message, already issued by the host (the core never makes secrets). Absent = board not open. */
  boardLink?: string | null;
  /** True when the worker can run an automatic online lookup after a photo. Off = ask the user instead. */
  lookup?: boolean;
  /** True when the worker can run a sandbox CHECK for this sender. Off = CHECK says it isn't open. */
  check?: boolean;
  /** True when the Christmas Eve Board is open (the host can issue links). Adds BOARD to HELP. */
  boardOpen?: boolean;
  /** Local test harness only: accept an http://127.0.0.1 maker page. Never set in production. */
  testLoopbackPages?: boolean;
}

export function emptyState(): HouseholdState {
  return {
    version: 1,
    nextGiftNumber: 1,
    gifts: [],
    inventory: {},
    ownedTools: [],
    pending: null,
    optedOut: false,
    events: [],
  };
}

export function markSent(state: HouseholdState, eventId: string, key: string): HouseholdState {
  const next = structuredClone(state);
  const rec = next.events.find((e) => e.eventId === eventId);
  if (rec && rec.outbound.some((o) => o.idempotencyKey === key) && !rec.sentKeys.includes(key)) {
    rec.sentKeys.push(key);
    rec.outbound = rec.outbound.filter((o) => o.idempotencyKey !== key);
  }
  return next;
}

export function handleEvent(state: HouseholdState, event: InboundEvent, opts: EngineOptions = {}): HandleResult {
  const id = event.eventId;
  if (typeof id !== "string" || id.length === 0 || id.length > MAX_EVENT_ID) {
    throw new TypeError("eventId must be a non-empty string of at most 200 characters");
  }

  const seen = state.events.find((e) => e.eventId === id);
  if (seen) {
    return { state, duplicate: true, replies: seen.outbound.filter((o) => !seen.sentKeys.includes(o.idempotencyKey)) };
  }

  const s = structuredClone(state);
  // Earlier releases kept delivered reply bodies (including BOARD links) in their dedup records.
  // Keep the event and keys for redelivery. Only pending reply bodies are needed for retry.
  for (const record of s.events) {
    if (record.outbound.length && record.sentKeys.length) {
      record.outbound = record.outbound.filter((reply) => !record.sentKeys.includes(reply.idempotencyKey));
    }
  }
  if(event.kind==="shopping_help" && !s.optedOut && event.stock && /^(?:AA|AAA|AAAA|C|D|9V|CR2032)$/.test(event.stock.size) && Number.isInteger(event.stock.add) && event.stock.add>0 && event.stock.add<=999){
    s.inventory[event.stock.size]=(s.inventory[event.stock.size]??0)+event.stock.add;
  }
  const prompt = event.kind === "text" && typeof event.text === "string" && !s.optedOut && /^(PREP|EVIDENCE) (\d{1,6})$/i.exec(event.text.trim());
  const item = prompt ? s.gifts.find(g => g.number === Number(prompt[2])) : undefined;
  const promptContext = item && prompt && prompt[1]!.toUpperCase() === "PREP" ? giftContext(item) : undefined;
  const texts =
    prompt ? [item ? (promptContext ? taskPrompt(item) : evidenceText(item)) : "Text LIST to see your item numbers."] :
    event.kind==="shopping_help" ? (s.optedOut?[]:[event.message,...(event.stock?shopText(s):[])]) :
    event.kind === "delegated_reply" ? (s.optedOut ? [] : [event.message]) : event.kind === "text"
      ? onText(s, id, event.text, opts)
      : event.kind === "lookup"
        ? onLookup(s, event.giftId, event.finding, opts.testLoopbackPages === true)
        : event.kind === "check"
          ? onCheck(s, event.giftId, event.outcome)
          : onPhoto(s, id, event.extraction, event.unavailable === true, opts, event.issue, event.context);

  if (event.kind === "photo" || event.kind === "lookup" || event.kind === "check" ||
      event.kind === "text" && typeof event.text === "string" && parseCommand(event.text).type === "done") for (const gift of s.gifts) {
    const previous = state.gifts.find(g => g.id === gift.id);
    if (previous && previous !== gift && (previous.revision ?? 0) === (gift.revision ?? 0) &&
        JSON.stringify(previous) !== JSON.stringify(gift)) gift.revision = (previous.revision ?? 0) + 1;
  }
  const isStop = event.kind === "text" && parseCommand(typeof event.text === "string" ? event.text : "").type === "stop";
  const outbound: Outbound[] = texts.map((text, i) => ({
    idempotencyKey: `bni:${id}:${i + 1}`,
    text,
    ...(i === 0 && promptContext ? { giftContext: promptContext } : {}),
    ...(isStop && i === 0 ? { overrideOptout: true } : {}),
  }));
  s.events.push({ eventId: id, outbound, sentKeys: [] });
  if (s.events.length > MAX_EVENTS) s.events.splice(0, s.events.length - MAX_EVENTS);
  return { state: s, duplicate: false, replies: outbound };
}

// ---------------------------------------------------------------------------------------

function onText(s: HouseholdState, eventId: string, text: unknown, opts: EngineOptions): string[] {
  const cmd = parseCommand(typeof text === "string" ? text : "");

  // STOP wins over everything and is always acknowledged (the one permitted reply while opted out).
  if (cmd.type === "stop") {
    s.optedOut = true;
    delete s.lastPhotoIssue;
    s.pending = null;
    return ["You're unsubscribed and I won't message you again. Text START any time to resume."];
  }
  if (cmd.type === "start") {
    s.optedOut = false;
    return welcome(opts.privacyUrl ?? null, opts.providerNotice === true);
  }
  if (cmd.type === "delete") {
    wipe(s);
    return s.optedOut ? [] : ["Done. I've erased your gifts, lists, owned supplies and open questions. Text START any time to begin again."];
  }
  if (s.optedOut) return [];

  const install = typeof text === "string" && text.trim().match(/^(done|undo) (?:gift )?(\d+) install(?:ation)?(?: (?:from (?:the |my )?(drawer)|with (separate) batteries))?[.!]?$/i);
  if (install) {
    const gift = s.gifts.find(g => g.number === Number(install[2]));
    if (!gift) return ["I couldn’t find that gift. Text LIST for its number."];
    const done = install[1]!.toLowerCase() === "done";
    const error = setInstallation(s, gift, done, install[3] ? "drawer" : install[4] ? "separate" : undefined);
    return error ? [error] : [done ? "Installation recorded for "+gift.name+"." : "Installation cleared for "+gift.name+".", ...shopText(s)];
  }
  switch (cmd.type) {
    case "help":
      return helpText(opts.check === true, opts.boardOpen === true);
    case "list":
      return listText(s);
    case "shop":
      return shopText(s);
    case "store":
      return storeText(s, opts.boardOpen === true);
    case "invite":
      return [`Getting gifts ready? Text Batteries Not Included a photo of the box to check batteries, tools and setup before you wrap it. Start your own list here: ${PUBLIC_ORIGIN}/`];
    case "tonight":
      return cmd.minutes ? chunk(preparationWindow(s,cmd.minutes)) : tonightText(s);
    case "mirror":
      s.mirrorOptOut = !cmd.on;
      return [cmd.on
        ? "Your activity can appear in the public feed again, as generic lines like \"Photo received\". It never shows your messages, gifts or number. Text MIRROR OFF to hide it."
        : "Done. Your activity is hidden from the public feed from now on."];
    case "board":
      return opts.boardLink
        ? [`Your private preparation board opens on our workers.dev site. See your gifts, print your guide or supplies-only sheet, and plan tonight's work:\n${opts.boardLink}`, "The link works for 7 days and anyone who has it can see your list, so keep it to yourself. Text BOARD again for a new link; that turns this one off."]
        : ["The Christmas Eve Board isn't open yet. LIST, SHOP and TONIGHT work now."];
    case "check": {
      if (!opts.check) return ["CHECK isn't available yet. Text LIST to see what I know so far."];
      const t = resolveCheckTarget(s, cmd.arg);
      return t.kind === "reply" ? [t.text] : [checkStarted(s.gifts.find((g) => g.id === t.giftId)!)];
    }
    case "have":
      return onHave(s, cmd);
    case "have_tool":
      return onHaveTool(s, cmd.item);
    case "done":
      return onDone(s, cmd.ref);
    case "remove":
      return onRemove(s, cmd.ref);
    default: {
      if (s.lastPhotoIssue) {
        const name = opts.lookup && typeof text === "string" && nameAfterPhoto(text);
        if (!name) return [photoRecovery(s.lastPhotoIssue, opts.lookup === true)];
        const model = name.match(/\b(?:[a-z]{1,5}-?\d{2,6}[a-z]?|\d{2}-\d{5,6})\b/i)?.[0] ?? null;
        const gift = newGift(s.nextGiftNumber++, eventId, { product_name:name, model_or_identifier_if_visible:model,
          identified:true, batteries:[], tools:[], other_items:[], assembly:"unknown", charge_needed:"unknown",
          account_or_app_setup:"unknown", estimated_prep_minutes:null, question_for_user:null });
        gift.lookup = "pending";
        gift.namedAfterPhoto = true;
        s.gifts.push(gift);
        s.pending = null;
        delete s.lastPhotoIssue;
        return ["I’ll check published battery and setup details for " + name + "."];
      }
      const open = s.pending ? ` Still open: ${s.pending.question}` : "";
      return [`I didn't catch that. Send a photo of a gift's box, or text HELP for commands.${open}`];
    }
  }
}

/** DELETE: erase gift data, inventory, pending work. Keep only the opt-out flag and dedup ids. */
function wipe(s: HouseholdState): void {
  delete s.lastPhotoIssue;
  s.gifts = [];
  s.inventory = {};
  s.ownedTools = [];
  s.pending = null;
  s.nextGiftNumber = 1;
  // Dedup markers survive so a redelivered old event cannot resurrect deleted data,
  // but their stored reply text (which can name gifts) is erased.
  for (const e of s.events) {
    e.outbound = [];
    e.sentKeys = [];
  }
}

function onPhoto(s: HouseholdState, eventId: string, raw: unknown, unavailable: boolean, opts: EngineOptions, issue?: import("./types").PhotoIssue, context?: import("./gift-context").GiftContext): string[] {
  if (s.optedOut) return [];
  const target = context && currentGift(s, context);
  if (context && !target) return ["This item changed. Text LIST and send the photo again with its current item number."];
  const parsed = parseExtraction(raw);
  if (unavailable || !parsed.ok) {
    s.lastPhotoIssue = issue ?? (unavailable ? "reader" : "unreadable");
    return [photoRecovery(s.lastPhotoIssue, opts.lookup === true)];
  }
  delete s.lastPhotoIssue;
  const x = parsed.value;

  if (target) {
    if (target.identified && x.identified && !sameProduct(target, x))
      return ["That photo appears to show a different item. I kept both your item and its requirements as they were."];
    const merged = mergeIntoGift(target, x);
    s.gifts = s.gifts.map(g => g.id === merged.id ? merged : g);
    if (!s.pending || s.pending.giftId === merged.id) s.pending = merged.question ? { giftId: merged.id, question: merged.question } : null;
    return giftCorrected(merged);
  }
  const pending = s.pending ? s.gifts.find((g) => g.id === s.pending!.giftId) : undefined;
  if (s.pending && !pending) s.pending = null;

  // A follow-up photo corrects the gift we asked about, unless it clearly shows a different product.
  if (pending && !(x.identified && pending.identified && !sameProduct(pending, x))) {
    const merged = mergeIntoGift(pending, x);
    s.gifts = s.gifts.map((g) => (g.id === merged.id ? merged : g));
    s.pending = merged.question ? { giftId: merged.id, question: merged.question } : null;
    return giftCorrected(merged);
  }

  const number = s.nextGiftNumber++;
  const gift = newGift(number, eventId, x);
  // A different event with the same product is an intentional extra gift (not a redelivery,
  // which is caught by eventId); say so and let the user undo it.
  const twin = s.gifts.find((g) => sameProduct(g, x));
  s.gifts.push(gift);
  if (opts.lookup && needsLookup(gift)) {
    // A lookup was promised: no question to the user until it has run (it may answer it).
    gift.lookup = "pending";
    return giftLookingUp(gift, twin ? twin.number : null);
  }
  if (gift.question) s.pending = { giftId: gift.id, question: gift.question };
  return giftAdded(gift, twin ? twin.number : null);
}

/** Apply the outcome of an online lookup. Silent if the gift was removed/deleted meanwhile or the user opted out. */
function onLookup(s: HouseholdState, giftId: string, finding: import("./types").LookupFinding | null, testLoopback = false): string[] {
  const g = s.gifts.find((x) => x.id === giftId);
  if (!g || s.optedOut) return [];
  g.lookup = "done";
  const parsed = finding ? parseExtraction(finding.extraction) : null;
  const usable = finding && parsed && parsed.ok ? parsed.value : null;
  const stamp = <T extends { source?: import("./types").Source }>(l: T[]): T[] => l.map((e) => ({ ...e, source: finding!.source === "estimate" ? ("estimate" as const) : finding!.source }));
  const hasContent = usable && (usable.batteries.length > 0 || usable.tools.length > 0 || usable.other_items.length > 0 || usable.charge_needed === "yes" || usable.assembly === "yes" || usable.account_or_app_setup === "yes");
  if (!finding || !usable || !hasContent || g.namedAfterPhoto && finding.source === "estimate") {
    if (g.namedAfterPhoto) {
      g.question = null;
      return ["I saved " + g.name + ", but couldn’t verify its battery or setup requirements online. The shopping list has no new purchases for it."];
    }
    if (g.question === null) g.question = deriveGiftQuestion(g);
    if (g.question) s.pending = { giftId: g.id, question: g.question };
    return lookupNothing(g);
  }
  const x = { ...usable, batteries: stamp(usable.batteries), tools: stamp(usable.tools), other_items: stamp(usable.other_items), question_for_user: null };
  const merged = mergeIntoGift(g, x, finding.canonicalName);
  merged.lookup = "done";
  const page = finding.source === "estimate" ? null : safePageUrl(finding.url, testLoopback);
  if (page && finding.source !== "estimate") merged.sourcePage = { ...page, kind: finding.source };
  s.gifts = s.gifts.map((y) => (y.id === merged.id ? merged : y));
  s.pending = merged.question ? { giftId: merged.id, question: merged.question } : null;
  return lookupResult(merged, s, finding.host, finding.source);
}

// ---------------------------------------------------------------------------------------

export type CheckTarget = { kind: "gift"; giftId: string } | { kind: "reply"; text: string };

/** Which gift does `CHECK <arg>` mean, and can it be checked at all? Pure, so the worker and the core always agree. */
export function resolveCheckTarget(s: HouseholdState, arg: string): CheckTarget {
  if (s.gifts.length === 0) return { kind: "reply", text: "There's nothing to check yet. Send a photo of a gift's box first." };
  const ref = arg.trim();
  let matches: Gift[];
  if (!ref) matches = s.gifts;
  else {
    const num = ref.match(/^(?:gift\s*)?#?(\d{1,6})$/);
    if (num) matches = s.gifts.filter((g) => g.number === Number(num[1]));
    else {
      const want = tokenize(ref).filter((t) => !STOP_TOKENS.has(t)).map(singular);
      matches = want.length ? s.gifts.filter((g) => want.every((t) => giftTokens(g).has(t))) : [];
    }
  }
  if (matches.length === 0) return { kind: "reply", text: "I couldn't find that gift. Text LIST to see gift numbers." };
  if (matches.length > 1) {
    return { kind: "reply", text: `Which gift? ${matches.slice(0, 4).map((g) => `${g.number}. ${g.name}`).join("; ")}. Reply CHECK with the number, like "CHECK ${matches[0]!.number}".` };
  }
  const g = matches[0]!;
  if (!g.sourcePage) return { kind: "reply", text: `I don't have the maker's page for gift ${g.number} (${g.name}) yet, so there's nothing to check. Send a clear photo of the front of the box and I'll look it up first.` };
  return { kind: "gift", giftId: g.id };
}

function onCheck(s: HouseholdState, giftId: string, outcome: CheckOutcome): string[] {
  const g = s.gifts.find((x) => x.id === giftId);
  if (!g || s.optedOut) return [];
  if (!outcome.ok) return checkFailed(g, outcome.reason);

  const optional = outcome.findings.filter(f => optionalPower(f.quote));
  const mandatory = outcome.findings.filter(f => !optionalPower(f.quote));
  const rows = reconcileBatteries(mandatory.map(f => ({ ...f, evidence: f.quote })));
  const usable = rows.flatMap(row => row.count === null ? [] : [{
    type: row.type, count: row.count, included: row.included, quote: row.evidence, parts: row.parts,
  }]);
  const conflicts = rows.filter(row => row.count === null).map(row => row.type);
  const prov = outcome.provenance;
  const record = (result: NonNullable<Gift["checked"]>["result"]) => ({ at: prov.retrievedAt, result, sha256: prov.sha256, sessionId: prov.sessionId, mode: prov.mode, bytes: prov.bytes, vmMs: prov.vmMs, url: prov.url });
  if (usable.length === 0) {
    if (conflicts.length) g.disputedBatterySizes = [...new Set([...(g.disputedBatterySizes ?? []), ...conflicts])];
    g.checked = record(conflicts.length > 0 ? "conflict" : "no_finding");
    if (optional.length && g.sourcePage?.kind === "manufacturer") {
      const notes = optional.map(f => f.quote);
      g.optionalPowerNotes = [...new Set([...(g.optionalPowerNotes ?? []), ...notes])].slice(-12);
      if (!mandatory.length) return [`The manufacturer describes optional power for ${g.name}. ${notes.join(" ")} It adds nothing to required shopping.`];
    }
    return checkNoFinding(g, conflicts);
  }
  // Legacy pages have no publisher classification. A comparison is still valuable, but a retailer or
  // unclassified document must never overwrite a box label or become a manufacturer requirement.
  const eligible = new Set(usable.map(row => row.type));
  const verified = [...mandatory.filter(f => eligible.has(f.type)), ...optional];
  const applied = g.sourcePage?.kind === "manufacturer" ? applyManufacturerBatteries(g, verified) : { gift: g, changes: [] };
  const disagrees = usable.filter(f => !applied.gift.requirements.some(r => {
    if (r.kind !== "battery" || r.name !== f.type) return false;
    if (r.count === f.count && r.included === f.included &&
        componentRequirements(r).every(part => part.resolution === "confirmed")) return true;
    const subject = printedComponent(f.quote)?.toLowerCase();
    return !!subject && r.parts?.some(part => part.name.toLowerCase() === subject && part.count === f.count &&
      (f.included === "unknown" || part.included === f.included));
  })).map(f => f.type);
  const updated = applied.changes.some((c) => !c.same);
  const unresolved = (g.disputedBatterySizes ?? []).filter(size => !usable.some(f => f.type === size));
  const disputedBatterySizes = [...new Set([...unresolved, ...conflicts, ...disagrees])];
  const next = { ...applied.gift, disputedBatterySizes, checked: record(updated ? "updated" : disagrees.length || conflicts.length ? "conflict" : "confirmed") };
  s.gifts = s.gifts.map((y) => (y.id === next.id ? next : y));
  s.pending = next.question ? { giftId: next.id, question: next.question } : s.pending?.giftId === next.id ? null : s.pending;
  return checkResultText(next, s, { changes: applied.changes, findings: usable, ids: outcome.identifiers, conflicts, disagrees });
}

// ---------------------------------------------------------------------------------------

function onHave(s: HouseholdState, c: Extract<Command, { type: "have" }>): string[] {
  const key = inventoryKey(s, c.item);
  const before = s.inventory[key] ?? 0;
  const after = c.mode === "add" ? before + c.qty : c.qty;
  if (after > 100000) return ["That's more than I can track. Try a smaller number."];
  if (after === 0) delete s.inventory[key];
  else s.inventory[key] = after;

  const line = computeReadiness(s).shopping.find((l) => l.name === key);
  const effect = !line
    ? "None of your current gifts needs that."
    : line.needed === 0
      ? "I don't know yet how many your gifts need."
      : line.toBuy === 0
        ? `That covers the ${line.needed} your gifts need.`
        : `Your gifts need ${line.needed}, so you still need to buy ${line.toBuy}.`;
  return [`Got it: you have ${after} ${key}. ${effect}`];
}

function onHaveTool(s: HouseholdState, raw: string): string[] {
  const name = normalizeItemName(raw);
  if (!name) return ["Which tool do you have?"];
  const required = s.gifts.some((g) => g.requirements.some((r) => r.kind === "tool" && r.name === name));
  if (!s.ownedTools.includes(name)) s.ownedTools.push(name);
  return [`Noted: you have a ${name}.${required ? "" : " None of your current gifts needs it yet."}`];
}

// ---------------------------------------------------------------------------------------

const STOP_TOKENS = new Set(["the", "a", "an", "my", "it", "with", "gift", "to", "of", "and", "for", "on", "up"]);
const JOB_SYNONYMS: Record<string, PrepJob> = {
  charge: "charge", charging: "charge", charged: "charge", charges: "charge",
  assemble: "assemble", assembly: "assemble", assembled: "assemble", assembling: "assemble", build: "assemble", built: "assemble", building: "assemble",
  setup: "setup", app: "setup", account: "setup", install: "setup", installed: "setup",
};
const singular = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

function refTokens(ref: string): string[] {
  return tokenize(ref).filter((t) => !STOP_TOKENS.has(t)).map((t) => JOB_SYNONYMS[t] ?? singular(t));
}
function giftTokens(g: Gift): Set<string> {
  return new Set([...tokenize(g.name), ...(g.identifier ? tokenize(g.identifier) : [])].map(singular));
}

type DoneCandidate =
  | { type: "job"; gift: Gift; job: PrepJob; done: boolean; tokens: Set<string> }
  | { type: "tool"; name: string; giftNumbers: number[]; tokens: Set<string> };

function onDone(s: HouseholdState, ref: string): string[] {
  const want = refTokens(ref);
  if (want.length === 0) return ["Done with what? Text TONIGHT to see your open jobs."];

  const cands: DoneCandidate[] = [];
  for (const g of s.gifts) {
    for (const r of g.requirements) {
      if (r.kind === "prep" && r.included === "yes") {
        cands.push({
          type: "job", gift: g, job: r.name as PrepJob, done: r.done,
          tokens: new Set([...giftTokens(g), r.name, String(g.number)]),
        });
      }
    }
  }
  const tools = new Map<string, number[]>();
  for (const g of s.gifts) {
    for (const r of g.requirements) {
      if (r.kind === "tool" && !s.ownedTools.includes(r.name)) tools.set(r.name, [...(tools.get(r.name) ?? []), g.number]);
    }
  }
  for (const [name, giftNumbers] of tools) {
    cands.push({ type: "tool", name, giftNumbers, tokens: new Set([...tokenize(name).map(singular), ...giftNumbers.map(String)]) });
  }

  const matches = cands.filter((c) => want.every((t) => c.tokens.has(t)));
  const open = matches.filter((c) => c.type === "tool" || !c.done);
  if (open.length === 0) {
    return matches.length > 0
      ? ["That one is already marked done."]
      : ["I couldn't find an open job matching that. Text TONIGHT to see what's left."];
  }
  if (open.length > 1) {
    const opts = open.slice(0, 4).map((c) =>
      c.type === "job" ? `Gift ${c.gift.number} ${c.gift.name}: ${c.job}` : `tool: ${c.name}`,
    );
    return [`Which one? ${opts.join("; ")}. Reply DONE with the gift number and task, like "DONE 2 charge".`];
  }

  const c = open[0]!;
  if (c.type === "tool") {
    s.ownedTools.push(c.name);
    return [`Marked: you now have a ${c.name}.`];
  }
  const gift = s.gifts.find((g) => g.id === c.gift.id)!;
  const req = gift.requirements.find((r) => r.kind === "prep" && r.name === c.job)!;
  req.done = true;
  return [`Done: gift ${gift.number} ${gift.name}, ${c.job === "setup" ? "app/account setup" : c.job}.`];
}

function onRemove(s: HouseholdState, ref: string): string[] {
  const num = ref.match(/^(?:gift\s*)?#?(\d{1,6})$/);
  let matches: Gift[];
  if (num) {
    matches = s.gifts.filter((g) => g.number === Number(num[1]));
  } else {
    const want = tokenize(ref).filter((t) => !STOP_TOKENS.has(t)).map(singular);
    matches = want.length ? s.gifts.filter((g) => want.every((t) => giftTokens(g).has(t))) : [];
  }
  if (matches.length === 0) return ["I couldn't find that gift. Text LIST to see gift numbers."];
  if (matches.length > 1) {
    return [`Which gift? ${matches.slice(0, 4).map((g) => `${g.number}. ${g.name}`).join("; ")}. Reply REMOVE with the number, like "REMOVE ${matches[0]!.number}".`];
  }
  const g = matches[0]!;
  s.gifts = s.gifts.filter((x) => x.id !== g.id);
  if (s.pending?.giftId === g.id) s.pending = null;
  return [`Removed gift ${g.number}: ${g.name}. Owned supplies are unchanged.`];
}

