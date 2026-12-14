// Event-driven readiness engine. Pure functions over JSON state: no Linq, no network, no clock.
//
// Delivery model (matches the at-least-once alarm design in CLAUDE.md):
//   * handleEvent applies each eventId's state change exactly once.
//   * A repeated eventId never mutates state; it returns only the replies not yet confirmed
//     sent (markSent), with the SAME idempotency keys, so a retry after a failed send can
//     resend safely without re-applying the gift mutation.
import { absenceLabels, type Absence } from "./absence";
import { conversationIntent, researchFacets } from "./conversation";
import { needsTool, supportedSupply, supportsPrep } from "./item-evidence";
import { supportedBattery } from "./battery-evidence";
import { parseCommand, type Command } from "./commands";
import { PUBLIC_ORIGIN } from "../site";
import { buildRequirements, applyManufacturerBatteries, deriveQuestion as deriveGiftQuestion, mergeIntoGift, needsLookup, newGift, sameProduct } from "./gifts";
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
  combinedLookupResult,
  lookupResult,
  helpText,
  listText,
  shopText,
  storeText,
  tonightText,
  welcome,
} from "./render";
import { normalizeItemName, safePageUrl, sanitizeText, tokenize } from "./text";
import type { ConversationIntent, CheckOutcome, Gift, HandleResult, HouseholdState, InboundEvent, Outbound, PrepJob } from "./types";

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
  const texts =
    event.kind === "text"
      ? onText(s, id, event.text, opts, event.intent)
      : event.kind === "lookup"
        ? onLookup(s, event.giftId, event.finding, opts.testLoopbackPages === true, event.failure, event.choices, event.missedHosts,event.issue,event.publisherPage)
        : event.kind === "check"
          ? onCheck(s, event.giftId, event.outcome)
          : onPhoto(s, id, event.extraction, event.unavailable === true, opts, event.issue);

  const isStop = event.kind === "text" && parseCommand(typeof event.text === "string" ? event.text : "").type === "stop";
  const outbound: Outbound[] = texts.map((text, i) => ({
    idempotencyKey: `bni:${id}:${i + 1}`,
    text,
    ...(isStop && i === 0 ? { overrideOptout: true } : {}),
  }));
  s.events.push({ eventId: id, outbound, sentKeys: [] });
  if (s.events.length > MAX_EVENTS) s.events.splice(0, s.events.length - MAX_EVENTS);
  return { state: s, duplicate: false, replies: outbound };
}

// ---------------------------------------------------------------------------------------

function onText(s: HouseholdState, eventId: string, text: unknown, opts: EngineOptions, intent?: ConversationIntent): string[] {
  let cmd = parseCommand(typeof text === "string" ? text : "");
  if (opts.lookup && cmd.type === "have_tool") {
    const item = normalizeItemName(cmd.item);
    const tool = s.ownedTools.includes(item) || s.gifts.some(g => g.requirements.some(r => r.kind === "tool" && r.name === item)) ||
      /\b(screwdriver|wrench|driver|pliers|drill|tool|key|spanner|hammer|scissors|tweezers|tape|level|saw|socket|knife|cutter|pump|charger|clamp|file|brush|glue gun)\b/.test(item);
    if (typeof text === "string" && (conversationIntent(s,text)?.kind === "adapter" || !tool && /^(?:i have|i got)\s+/i.test(text))) cmd = { type: "unknown" };
  }
  if (typeof text === "string" && /(?:no|without|(?:do not|don't) have any) (?:box|packaging)\b/i.test(text) && s.gifts.length && cmd.type === "have") cmd = { type: "unknown" };

  // STOP wins over everything and is always acknowledged (the one permitted reply while opted out).
  if (cmd.type === "stop") {
    s.optedOut = true;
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
      return [`Getting gifts ready? Text Batteries Not Included a gift name or photo to check batteries, tools and setup before you wrap it. Start your own list here: ${PUBLIC_ORIGIN}/`];
    case "tonight":
      return tonightText(s);
    case "mirror":
      s.mirrorOptOut = !cmd.on;
      return [cmd.on
        ? "Your activity can appear in the public feed again, as generic lines like \"Photo received\". It never shows your messages, gifts or number. Text MIRROR OFF to hide it."
        : "Done. Your activity is hidden from the public feed from now on."];
    case "board":
      return opts.boardLink
        ? [`Your private Christmas Eve board opens on our workers.dev site. See your gifts, shopping list and tonight's jobs:\n${opts.boardLink}`, "The link works for 7 days and anyone who has it can see your list, so keep it to yourself. Text BOARD again for a new link; that turns this one off."]
        : ["The Christmas Eve Board isn't open yet. LIST, SHOP and TONIGHT work now."];
    case "check": {
      if (!opts.check) return ["CHECK isn't available yet. Text LIST to see what I know so far."];
      const target = resolveCheckTarget(s, cmd.arg, opts.lookup);
      if (target.kind === "reply") return [target.text];
      const gift = s.gifts.find(g => g.id === target.giftId)!;
      return gift.sourcePage ? [checkStarted(gift)] : beginResearch(s, gift, eventId, opts);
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
      const route = conversationIntent(s, typeof text === "string" ? text : "") ?? (intent?.kind === "battery" || intent?.kind === "adapter" ? undefined : intent);
      const target = route && "giftNumber" in route ? s.gifts.find(g => g.number === route.giftNumber) : undefined;
      if (route?.kind === "photo_help") return [photoHelp(s.lastPhotoIssue)];
      if (route?.kind === "adapter" && target?.powerChoice) {
        target.powerChoice.adapterOwned = route.owned;
        return [route.owned ? `Your compatible adapter covers power for gift ${target.number}. You can leave its batteries off the list.` :
          `Updated gift ${target.number}. You can use ${target.powerChoice.count} ${target.powerChoice.type} batteries or a compatible AC adapter.`];
      }
      if (route?.kind === "battery" && target) {
        const correction = buildRequirements({ product_name: target.name, model_or_identifier_if_visible: target.identifier, identified: true,
          batteries: [route.battery], other_items: [], tools: [], charge_needed: "unknown", account_or_app_setup: "unknown", assembly: "unknown",
          estimated_prep_minutes: null, question_for_user: null }).requirements[0]!;
        target.requirements = target.requirements.filter(r => r.key !== correction.key);
        target.requirements.unshift(correction);
        if (target.powerChoice?.type === correction.name) delete target.powerChoice;
        if (target.verifiedAbsences) delete target.verifiedAbsences.batteries;
        target.question = deriveGiftQuestion(target);
        s.pending = target.question ? { giftId: target.id, question: target.question } : null;
        return [`Updated gift ${target.number} from your correction: ${correction.count} ${correction.name} batteries, ${correction.included === "yes" ? "included" : "not included"}.`];
      }
      if (route?.kind === "explain" && target) {
        const facts = target.requirements.filter(r => r.evidence && r.resolution === "confirmed").slice(0, 3);
        if (target.powerChoice) return [`The maker lists ${target.powerChoice.count} ${target.powerChoice.type} batteries and a compatible AC adapter as power options. Both are sold separately.\n${target.powerChoice.url}`];
        if (!facts.length && target.sourceNotes?.length) return target.sourceNotes.slice(0,3).map(note => target.name + "\n" + note.text + "\n" + note.url);
        if(!facts.length && target.publisherPage) return ["The manufacturer identifies it as "+target.publisherPage.name+". I haven’t verified the preparation details yet.\n"+target.publisherPage.url];
        return [facts.length ? [target.name, ...facts.map(r => r.evidence), ...new Set(facts.map(r => r.sourceUrl ?? (r.source === "user" ? "From your correction." : r.source === "photo_text" ? "From your photo." : target.sourcePage?.url ?? "From the saved gift details.")))].join("\n") :
          `I recognize ${target.name}, but I haven't confirmed its requirements. Ask me to look it up again.`];
      }
      if (route?.kind === "research" && target) {
        if (route.listingUrl) target.listingUrl = route.listingUrl;
        if (route.noPackaging) target.noPackaging = true;
        target.researchFacets = researchFacets(typeof text === "string" ? text : "");
        const reply = beginResearch(s, target, eventId, opts);
        if (route.explainRetry && target.lookup === "pending") {
          const reasons = {budget:"The earlier search reached its allowance.",service:"The research service did not finish the earlier request.",
            edition:"I couldn’t match the earlier source to this edition.",facts:"The document I read didn’t establish the details you need.",
            sources:"I couldn’t retrieve a usable source in the earlier search."};
          return [(target.researchIssue ? reasons[target.researchIssue] : "I need an exact source before changing your shopping list.") + " I’ll check the published instructions for " + target.name + " again."];
        }
        return reply;
      }
      if (route?.kind === "product" && opts.lookup) {
        delete s.lastPhotoIssue;
        if (route.correction && target) {
          if ((!target.identified || target.name===target.identifier && !target.publisherPage && !target.sourcePage) && !target.requirements.some(row => row.resolution === "confirmed")) {
            target.name = route.name;
            target.identifier = route.model ?? null;
            target.identified = true;
          } else {
            target.proposedIdentity = { name: route.name, model: route.model ?? null };
          }
          return beginResearch(s, target, eventId, opts);
        }
        const gift = newGift(s.nextGiftNumber, eventId, { product_name: route.name, model_or_identifier_if_visible: route.model ?? null,
          identified: true, batteries: [], tools: [], other_items: [], charge_needed: "unknown", assembly: "unknown", account_or_app_setup: "unknown",
          estimated_prep_minutes: null, question_for_user: null });
        if (route.listingUrl) gift.listingUrl = route.listingUrl;
        s.nextGiftNumber++;
        s.gifts.push(gift);
        return beginResearch(s, gift, eventId, opts);
      }
      if (route?.kind === "clarify" && /https?:\/\//i.test(String(text))) return ["I couldn't identify a product page from that link. Send the product name, model, or a full retailer product link."];
      if (s.pending) {
        const open = s.gifts.find(g => g.id === s.pending!.giftId);
        if (open) return [`I'm still working on ${open.name}. Tell me its model, or ask me to look it up again.`];
      }
      return ["Which gift should I check? Send its name, model number, or a photo of the gift or listing."];
    }
  }
}

function beginResearch(s: HouseholdState, g: Gift, eventId: string, opts: EngineOptions): string[] {
  if (s.pending?.giftId === g.id) s.pending = null;
  if (g.noPackaging) g.question = null;
  if (!opts.lookup) return [`I can't reach product research right now. I can retry ${g.name} when it's available.`];
  g.lookup = "pending";
  g.lookupEvent = eventId;
  s.focusGiftId = g.id;
  return [`I'm checking online for ${g.proposedIdentity?.name ?? g.name}, including its manual and setup requirements.`];
}

/** DELETE: erase gift data, inventory, pending work. Keep only the opt-out flag and dedup ids. */
function wipe(s: HouseholdState): void {
  s.gifts = [];
  s.inventory = {};
  s.ownedTools = [];
  s.pending = null;
  s.nextGiftNumber = 1;
  delete s.focusGiftId;
  delete s.lastPhotoIssue;
  // Dedup markers survive so a redelivered old event cannot resurrect deleted data,
  // but their stored reply text (which can name gifts) is erased.
  for (const e of s.events) {
    e.outbound = [];
    e.sentKeys = [];
  }
}

function photoHelp(issue?: import("./types").PhotoIssue): string {
  const causes = {
    reader: "I received the image. I can't read photos right now because the reader couldn't process that attachment.",
    budget: "I can't read photos right now because today's photo allowance is used up.",
    size: "The image was too large to read.",
    format: "I couldn't recognize the downloaded image format.",
    download: "I couldn't download that attachment.",
    unreadable: "I couldn't read that photo reliably.",
  };
  return (issue ? causes[issue] + " Nothing was added from that photo." : "I don't have a specific photo error for this conversation.") +
    " Send the gift name, model, a retailer link or a short description and I can look it up.";
}

function onPhoto(s: HouseholdState, eventId: string, raw: unknown, unavailable: boolean, opts: EngineOptions, issue?: import("./types").PhotoIssue): string[] {
  if (s.optedOut) return [];
  const parsed = parseExtraction(raw);
  if (issue || unavailable || !parsed.ok) {
    s.lastPhotoIssue = issue ?? (unavailable ? "reader" : "unreadable");
    return [photoHelp(s.lastPhotoIssue)];
  }
  delete s.lastPhotoIssue;
  const x = parsed.value;
  x.batteries = x.batteries.map(b => b.evidence ? { ...supportedBattery(b), source: "photo_text" } : { ...b, source: "estimate" });

  x.tools = x.tools.filter(t => needsTool(t.name, t.evidence)).map(t => ({ ...t, source: "photo_text" }));
  x.other_items = x.other_items.flatMap(item => {
    const supported = supportedSupply(item);
    return supported ? [{ ...supported, source: "photo_text" as const }] : [];
  });
  for (const [field, job] of [["charge_needed", "charge"], ["account_or_app_setup", "setup"], ["assembly", "assemble"]] as const) {
    if (x[field] === "yes" && x.prep_evidence?.[job] && !supportsPrep(job, x.prep_evidence[job]!)) {
      x[field] = "unknown";
      delete x.prep_evidence[job];
    }
  }
  const pending = s.pending ? s.gifts.find((g) => g.id === s.pending!.giftId) : undefined;
  if (s.pending && !pending) s.pending = null;

  // A follow-up photo corrects the gift we asked about, unless it clearly shows a different product.
  if (pending && !(x.identified && pending.identified && !sameProduct(pending, x))) {
    const merged = mergeIntoGift(pending, x);
    s.gifts = s.gifts.map((g) => (g.id === merged.id ? merged : g));
    s.pending = merged.question ? { giftId: merged.id, question: merged.question } : null;
    if (opts.lookup && merged.identified && (needsLookup({ ...merged, lookup: undefined }) || !pending.identified)) return beginResearch(s, merged, eventId, opts);
    return giftCorrected(merged);
  }

  const number = s.nextGiftNumber++;
  const gift = newGift(number, eventId, x);
  // A different event with the same product is an intentional extra gift (not a redelivery,
  // which is caught by eventId); say so and let the user undo it.
  const twin = s.gifts.find((g) => sameProduct(g, x));
  s.gifts.push(gift);
  s.focusGiftId = gift.id;
  const kind = (raw as { input_kind?: string }).input_kind;
  if (opts.lookup && gift.identified && (needsLookup(gift) || kind === "product" || kind === "listing")) {
    // A lookup was promised: no question to the user until it has run (it may answer it).
    gift.lookup = "pending";
    gift.lookupEvent = eventId;
    return giftLookingUp(gift, twin ? twin.number : null);
  }
  if (gift.question) s.pending = { giftId: gift.id, question: gift.question };
  return giftAdded(gift, twin ? twin.number : null);
}

/** Apply the outcome of an online lookup. Silent if the gift was removed/deleted meanwhile or the user opted out. */
function onLookup(s: HouseholdState, giftId: string, finding: import("./types").LookupFinding | null, testLoopback = false, failure?: "budget" | "unavailable", choices?: string[], missedHosts?: string[], issue?:import("./types").ResearchIssue, publisherPage?:Gift["publisherPage"]): string[] {
  const g = s.gifts.find((x) => x.id === giftId);
  if (!g || s.optedOut) return [];
  g.lookup = "done";
  g.researchIssue = issue;
  if(publisherPage && !g.proposedIdentity && safePageUrl(publisherPage.url)) g.publisherPage=publisherPage;
  delete g.lookupEvent;
  if (missedHosts && !g.proposedIdentity) g.missedHosts = missedHosts;
  if (choices?.length && !finding) {
    const models = choices.filter(s => /^[A-Z0-9-]{3,25}$/i.test(s)).slice(0,4);
    if (models.length) {
      g.question = models.length === 1 ? "I found model " + models[0] + " in the manufacturer’s catalog. Is that the model on your gift? Send the model code or a retailer link so I can check the right edition." :
        "The manufacturer lists several editions of " + (g.proposedIdentity?.name ?? g.name) + ". Which model is yours (" + models.join(", ") + ")? The code on the gift or a retailer link works.";
      s.pending = {giftId:g.id,question:g.question};
      return [g.question];
    }
  }
  if (finding?.supplement) {
    let next: typeof finding | undefined = finding;
    for (let i=0; next && i<6; i++) {
      const current: import("./types").LookupFinding = next;
      next = current.supplement;
      onLookup(s,giftId,{...current,supplement:undefined},testLoopback);
    }
    return combinedLookupResult(s.gifts.find(item => item.id === giftId)!, s);
  }
  const parsed = finding ? parseExtraction(finding.extraction) : null;
  const usable = finding && parsed && parsed.ok ? parsed.value : null;
  const stamp = <T extends { source?: import("./types").Source }>(l: T[]): T[] => l.map((e) => ({ ...e, source: finding!.source === "estimate" ? ("estimate" as const) : finding!.source }));
  const hasContent = usable && (finding?.powerChoice || finding?.manualSha256 || finding?.advice || Object.keys(finding?.absent ?? {}).length > 0 || usable.batteries.length > 0 || usable.tools.length > 0 || usable.other_items.length > 0 || usable.charge_needed === "yes" || usable.assembly === "yes" || usable.account_or_app_setup === "yes");
  if (!finding || !usable || !hasContent) {
    if (g.publisherPage && !g.proposedIdentity && !g.sourcePage) {
      g.question=null;
      if(s.pending?.giftId===g.id)s.pending=null;
      return ["I matched "+g.publisherPage.name+" on the manufacturer’s site. I haven’t verified its power or setup requirements yet.\n"+g.publisherPage.url];
    }
    if (failure) {
      const name = g.proposedIdentity?.name ?? g.name;
      return [failure === "budget" ? `Today's research allowance is used up. I can check ${name} again tomorrow.` :
        `I couldn't reach the research service for ${name}. Ask me to try again in a few minutes.`];
    }
    if (g.proposedIdentity) {
      const name = g.proposedIdentity.name;
      delete g.proposedIdentity;
      return [`I couldn't verify ${name}. Gift ${g.number} still has its previous requirements. A model number on the product would help.`];
    }
    if (g.sourcePage && (g.powerChoice || g.sourceNotes?.length || g.requirements.some(r => r.evidence && r.source !== "estimate"))) {
      return [`I couldn't verify anything further for ${g.name}.`, ...combinedLookupResult(g,s)].slice(0,4);
    }
    g.question = g.identifier && g.identifier.toLowerCase()===g.name.toLowerCase() ?
      "Which company makes "+g.identifier+"? Its brand and model can narrow the search." : g.identifier ? "I checked the available sources for model " + g.identifier + ". A different retailer listing could help." : g.noPackaging ? "The sources I could check didn’t settle this. If you find a model number on the gift, send it and I can narrow the search." : deriveGiftQuestion(g);
    if (g.question) s.pending = { giftId: g.id, question: g.question };
    return lookupNothing(g);
  }
  const x = { ...usable, batteries: stamp(usable.batteries), tools: stamp(usable.tools), other_items: stamp(usable.other_items), question_for_user: null };
  const candidate = g.proposedIdentity;
  const base = candidate && finding.source !== "estimate" ? { ...g, name: candidate.name, identifier: candidate.model,
    requirements: g.requirements.filter(r => r.source === "user"), checked: undefined, sourcePage: undefined, category: undefined, publisherPage, missedHosts:undefined, sourceNotes:undefined, powerChoice:undefined, researchFacets:undefined, listingUrl: undefined, verifiedAbsences: undefined, optionalAccessories: undefined, estimatedPrepMinutes: null } : g;
  const merged = mergeIntoGift(base, x, finding.canonicalName);
  delete merged.proposedIdentity;
  merged.lookup = "done";
  if (finding.optionalAccessories?.length) merged.optionalAccessories = finding.optionalAccessories;
  const page = finding.source === "estimate" ? null : safePageUrl(finding.url, testLoopback);
  if (page && finding.source !== "estimate") {
    const choice = finding.source === "manufacturer" ? finding.powerChoice : undefined;
    if (choice && Number.isInteger(choice.count) && choice.count > 0 && choice.count <= 24 && /^(?:AA|AAA|AAAA)$/.test(choice.type) &&
        !merged.requirements.some(r => r.kind === "battery" && (r.source === "user" || r.source === "photo_text"))) {
      merged.powerChoice = {...choice,url:page.url,...(base.powerChoice?.adapterOwned ? {adapterOwned:true} : {})};
    }
    if (merged.powerChoice) {
      // A later manual may repeat one of the power options in its installation instructions.
      const size = merged.powerChoice.type;
      merged.requirements = merged.requirements.filter(r => !(r.kind === "battery" && r.name === size ||
        r.kind === "supply" && /^(?:AC |power )?adapt[eo]r$/i.test(r.name)) || r.source === "user" || r.source === "photo_text");
    }
    if (finding.advice) {
      const text = sanitizeText(finding.advice, 360);
      merged.sourceNotes = [...(merged.sourceNotes ?? []).filter(n => n.text !== text), {text,url:page.url}].slice(-4);
    }
    const exclusions = { ...merged.verifiedAbsences };
    for (const category of Object.keys(absenceLabels) as Absence[]) {
      const asserted = finding.absent?.[category];
      const opposite = merged.requirements.some(r => (category === "batteries" ? r.kind === "battery" : category === "tools" ? r.kind === "tool" :
        r.kind === "prep" && r.name === category && r.included === "yes"));
      if (opposite) delete exclusions[category];
      else if (asserted) exclusions[category] = { quote: asserted, url: page.url };
    }
    merged.verifiedAbsences = exclusions;
    if (exclusions.batteries) merged.question = deriveGiftQuestion(merged);
    const verified = buildRequirements(x).requirements;
    for (const row of merged.requirements) {
      const incoming = verified.find(r => r.key === row.key);
      if (!incoming || !incoming.evidence) continue;
      const previous = base.requirements.find(r => r.key === row.key);
      if (previous?.source === finding.source && previous.sourceUrl && row.kind === "battery" &&
          previous.count !== null && incoming.count !== null && (previous.count !== incoming.count ||
          (previous.included !== "unknown" && incoming.included !== "unknown" && previous.included !== incoming.included))) {
        row.count = null; row.included = "unknown"; row.resolution = "unknown";
        delete row.parts;
        row.evidence = "The published battery specifications disagree.";
        merged.question = "The published battery specifications disagree. A model number on the gift would help settle this.";
        continue;
      }
      if (row.kind === "prep" && row.evidence === incoming.evidence) row.source = finding.source;
      if (row.source === finding.source && row.evidence === incoming.evidence) row.sourceUrl = page.url;
    }
    if (!merged.sourcePage || finding.manualSha256 || (finding.document && merged.requirements.some(r => r.sourceUrl === page.url)) ||
        (!merged.sourcePage.document && merged.requirements.some(r => r.kind === "battery" && r.sourceUrl === page.url))) merged.sourcePage = { ...page, kind: finding.source, ...(finding.document ? { document: true } : {}), ...(finding.manualSha256 ? {sha256:finding.manualSha256} : {}) };
    const batteryAssembly = merged.requirements.find(r => r.key === "prep:assemble" && r.resolution === "confirmed" && /assembly required for battery installation/i.test(r.evidence));
    if (batteryAssembly && !merged.requirements.some(r => r.key === "prep:install")) {
      batteryAssembly.key = "prep:install"; batteryAssembly.name = "install";
    }
    const replace = merged.sourceNotes?.find(note => /replace.*demo batteries/i.test(note.text));
    if (replace && !merged.requirements.some(r => r.key === "prep:install")) merged.requirements.push({
      key:"prep:install",kind:"prep",name:"install",count:null,included:"yes",source:"manufacturer",resolution:"confirmed",evidence:replace.text,sourceUrl:replace.url,done:false
    });
    if (merged.sourceNotes?.some(n=>/demo batteries/i.test(n.text)) && merged.requirements.some(r=>r.kind==="battery" && r.included==="unknown"))
      merged.question = "The maker includes demo cells. I haven’t verified that a fresh set is supplied.";
    else if (merged.question && (finding.manualSha256 || finding.advice) && !merged.requirements.some(r=>r.kind==="battery"))
      merged.question = "I haven’t verified any other opening-day requirements.";
    if (merged.powerChoice) merged.question = deriveGiftQuestion(merged);
    const tool = merged.requirements.find(row => row.kind === "tool" && row.resolution === "confirmed" && /batter(?:y|ies)/i.test(row.evidence));
    if (tool && !merged.requirements.some(row => row.key === "prep:install")) merged.requirements.push({
      key: "prep:install", kind: "prep", name: "install", count: null, included: "yes", resolution: "confirmed", source: tool.source,
      evidence: tool.evidence, sourceUrl: tool.sourceUrl, done: false
    });
  }
  s.gifts = s.gifts.map((y) => (y.id === merged.id ? merged : y));
  s.pending = merged.question ? { giftId: merged.id, question: merged.question } : null;
  return lookupResult(merged, s, finding.host, finding.source, page?.url, finding.document);
}

// ---------------------------------------------------------------------------------------

export type CheckTarget = { kind: "gift"; giftId: string } | { kind: "reply"; text: string };

/** Which gift does `CHECK <arg>` mean, and can it be checked at all? Pure, so the worker and the core always agree. */
export function resolveCheckTarget(s: HouseholdState, arg: string, discover = false): CheckTarget {
  if (s.gifts.length === 0) return { kind: "reply", text: "There's nothing to check yet. Send a photo of a gift or text its name first." };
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
  if (!g.sourcePage && !discover) return { kind: "reply", text: `I don't have the maker's page for gift ${g.number} (${g.name}) yet, so there's nothing to check. Tell me the model or ask me to look it up.` };
  return { kind: "gift", giftId: g.id };
}

function onCheck(s: HouseholdState, giftId: string, outcome: CheckOutcome): string[] {
  const g = s.gifts.find((x) => x.id === giftId);
  if (!g || s.optedOut) return [];
  if (!outcome.ok) return checkFailed(g, outcome.reason);

  // Group verified statements by battery type; a page that states different counts for the same type is a conflict, not a guess.
  const byType = new Map<string, Extract<CheckOutcome, { ok: true }>["findings"]>();
  for (const finding of outcome.findings) {
    if (g.powerChoice?.type === finding.type) continue;
    const replacement = g.sourceNotes?.some(note => /replace.*demo batteries/i.test(note.text));
    const demoOnly = /\b(?:demo(?:nstration)?|try[ -]me)\b/i.test(finding.quote);
    const f = finding.included === "yes" && (demoOnly || replacement) ? { ...finding, included: "unknown" as const } : finding;
    byType.set(f.type, [...(byType.get(f.type) ?? []), f]);
  }
  const usable: Extract<CheckOutcome, { ok: true }>["findings"] = [];
  const conflicts: string[] = [];
  for (const [type, list] of byType) {
    const first = list[0]!;
    const prior = g.requirements.find(r => r.kind === "battery" && r.name === type);
    // A manual may repeat the total next to component installation instructions.
    // A single component must never replace the household total.
    const total = prior?.parts?.length ? list.find(f => f.count === prior.count && (f.included === "unknown" || prior.included === "unknown" || f.included === prior.included)) : undefined;
    if (total && list.every(f => f.count === total.count || prior?.parts?.some(p => p.count === f.count && f.quote.toLowerCase().includes(p.name.toLowerCase())))) usable.push(total);
    else if (prior?.parts?.length && list.some(f => f.count !== prior.count)) conflicts.push(type);
    else if (prior && prior.count !== null && list.every(f => f.count !== prior.count && /\b(remote|programmer|controller|transmitter|handset)\b/i.test(f.quote))) conflicts.push(type);
    else if (list.every((f) => f.count === first.count && f.included === first.included)) usable.push(first);
    else conflicts.push(type);
  }
  const prov = outcome.provenance;
  const record = (result: NonNullable<Gift["checked"]>["result"]) => ({ at: prov.retrievedAt, result, sha256: prov.sha256, sessionId: prov.sessionId, mode: prov.mode, bytes: prov.bytes, vmMs: prov.vmMs, url: prov.url });
  if (g.sourcePage?.sha256 && prov.sha256 !== g.sourcePage.sha256) {
    g.checked = record("conflict");
    return ["The published manual has changed since I checked this edition. I kept your saved requirements. Ask me to look up " + g.name + " again to verify the revision."];
  }
  if (usable.length === 0) {
    const norm=(s:string)=>" "+tokenize(s).join(" ")+" ";
    const samePage=(g.sourceNotes ?? []).filter(note=>note.url===prov.url);
    const passage=outcome.operatingEvidence?.find(e=>samePage.some(note=>note.text.split(/[.!?]\s*/).some(sentence=>
      sentence.length>=24 && norm(e).includes(norm(sentence)))));
    if (!conflicts.length && passage) {
      g.checked=record("confirmed");
      return [`I checked the saved instructions for ${g.name} with a second document reader.
${passage}
${prov.url}`];
    }
    g.checked = record(conflicts.length > 0 ? "conflict" : "no_finding");
    return checkNoFinding(g, conflicts);
  }
  // Legacy pages have no publisher classification. A comparison is still valuable, but a retailer or
  // unclassified document must never overwrite a box label or become a manufacturer requirement.
  const applied = g.sourcePage?.kind === "manufacturer" ? applyManufacturerBatteries(g, usable) : { gift: g, changes: [] };
  const disagrees = usable.filter((f) => !applied.gift.requirements.some((r) =>
    r.kind === "battery" && r.name === f.type && r.count === f.count && (f.included === "unknown" || r.included === f.included) && r.resolution === "confirmed"
  )).map((f) => f.type);
  const updated = applied.changes.some((c) => !c.same);
  const next = { ...applied.gift, checked: record(updated ? "updated" : disagrees.length || conflicts.length ? "conflict" : "confirmed") };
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
  setup: "setup", app: "setup", account: "setup", install: "install", installed: "install",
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
  if (want.includes("install") && (!s.gifts.some(g => g.requirements.some(r => r.key === "prep:install")) || want.includes("setup"))) {
    want[want.indexOf("install")] = "setup";
  }
  if (want.length === 0) return ["Done with what? Text TONIGHT to see your open jobs."];

  const cands: DoneCandidate[] = [];
  for (const g of s.gifts) {
    for (const r of g.requirements) {
      if (r.kind === "prep" && r.included === "yes") {
        cands.push({
          type: "job", gift: g, job: r.name as PrepJob, done: r.done,
          tokens: new Set([...giftTokens(g), r.name, ...(r.name === "install" ? ["battery", "batterie", "batteries"] : []), String(g.number)]),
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

