import { componentRequirements } from "./battery-evidence";
// Plain-text reply rendering. SMS/iMessage text: no markdown, short messages, at most four.
import { PREP_LABEL, type BatteryChange } from "./gifts";
import { batteryLabel, countedBatteries } from "./text";
import { computeReadiness, computeTonight } from "./readiness";
import type { BatteryPart, CheckOutcome, Gift, HouseholdState, PrepJob, Requirement, RequirementStatus, Source } from "./types";

export const MAX_MESSAGES = 4;
const MAX_CHARS = 450;

/** Pack lines into <= MAX_MESSAGES messages of <= MAX_CHARS, never splitting a line. */
export function chunk(lines: string[], maxMessages = MAX_MESSAGES): string[] {
  const msgs: string[] = [];
  let cur = "";
  for (const line of lines) {
    if (cur && (cur + "\n" + line).length > MAX_CHARS) {
      msgs.push(cur);
      cur = line;
    } else {
      cur = cur ? cur + "\n" + line : line;
    }
  }
  if (cur) msgs.push(cur);
  if (msgs.length <= maxMessages) return msgs;
  const kept = msgs.slice(0, maxMessages);
  const dropped = msgs.length - maxMessages;
  kept[maxMessages - 1] += `\n(+${dropped} more message${dropped === 1 ? "" : "s"} of detail; ask for one gift at a time)`;
  return kept;
}

export function welcome(privacyUrl: string | null, providerNotice = false): string[] {
  return [
    "Welcome to Batteries Not Included. Send a photo of the gift box with the name or model showing. I'll check its batteries, tools and setup. For adults only. Keep children out of the photo." +
      (providerNotice ? " Linq sends the automatic sandbox welcome." : ""),
    "Each box joins one plan. Tell me “I have 4 AA” or ask “What should I pick up?” for a list you can forward.",
    "I keep your list and discard the photo after reading it. Your provider may keep messages. The public feed shows generic activity. MIRROR OFF hides yours, DELETE erases your list, STOP ends texts." +
      (privacyUrl ? ` ${privacyUrl}` : ""),
  ];
}

export function helpText(check = false, board = false): string[] {
  return [
    "Send a box photo to add a gift. LIST shows your gifts, SHOP shows quantities, and STORE LIST gives you a shopping note to forward. PREP 1 shows a task for item 1. EVIDENCE 1 shows its sources. After fitting batteries, text DONE 1 INSTALL FROM MY DRAWER or DONE 1 INSTALL WITH SEPARATE BATTERIES. UNDO 1 INSTALL reverses it. TONIGHT lists jobs. Try TONIGHT 45 minutes for a time budget. INVITE gives you the public link for a friend. For a delegated job, open its text link to review and confirm one answer. Try I have 12 AA, DONE <item>, REMOVE <gift number>, MIRROR OFF (hide activity), DELETE (erase my data), or STOP.",
    "To ask another adult to find missing batteries, text SHOPPING INVITE. Forward the invitation yourself. They text first and see only the requested battery sizes and quantities. HELPER STATUS checks progress. REVOKE HELPER closes the trip.",
    ...(check ? ["Not sure a battery count is right? Text CHECK (or CHECK 2): I read the saved product page in an isolated sandbox, confirm the exact sentence is really on it, and show you the link. Limit: 3 per day."] : []),
    ...(board ? ["Want it on a bigger screen? Text BOARD for a private page with your gifts, shopping list and tonight's jobs, a printable guide and a supplies-only battery sheet. The link works for 7 days and anyone who has it can see your list; texting BOARD again replaces it."] : []),
  ];
}

/** Findings (what the box/sources actually say) vs. things we could not see. Unseen prep is NOT a task.
 *  `head` = the source already named in the message heading: it is not repeated on every line. */
function requirementParts(g: Gift, head?: Source): { found: string[]; unseen: string[] } {
  const found: string[] = (g.optionalPowerNotes ?? []).map(quote => "Optional power: " + quote);
  const prepYes: string[] = [];
  const prepUnseen: string[] = [];
  for (const r of g.requirements.flatMap(componentRequirements)) {
    const q = r.resolution === "confirmed" ? "" : " (estimate, unconfirmed)";
    const via = r.source === head ? "" : r.source === "manufacturer" ? " (maker's site)" : r.source === "listing" ? " (retailer listing)" : "";
    if (r.kind === "battery" || r.kind === "supply") {
      const breakdown = r.parts?.map(p => p.count + " for " + p.name).join(", ");
      const what = r.kind === "battery" ? countedBatteries(r.name, r.count) + (breakdown ? " (" + breakdown + ")" : "") : r.count === null ? r.name : `${r.count} ${r.name}`;
      if (r.included === "yes") found.push(`${what} — ${r.resolution === "confirmed" ? "included" : "probably included, unconfirmed"}${via}`);
      else if (r.included === "unknown") found.push(`${what} — not clear if included${via}`);
      else if (r.count === null) found.push(`${what} — needed, how many isn't clear${via}`);
      else found.push(`Needs ${what} — not included${q}${via}`);
    } else if (r.kind === "tool") {
      found.push(`Tool: ${r.name.charAt(0).toUpperCase()}${r.name.slice(1)}${r.resolution === "confirmed" ? "" : " (probably)"}${via}`);
    } else if (r.included === "unknown") {
      prepUnseen.push(PREP_LABEL[r.name as PrepJob]);
    } else {
      prepYes.push(PREP_LABEL[r.name as PrepJob]);
    }
  }
  if (prepYes.length) found.push(`To do: ${prepYes.join(", ")}`);
  if (g.estimatedPrepMinutes !== null && g.estimatedPrepMinutes > 0) found.push(`Prep time: about ${g.estimatedPrepMinutes} min (estimate)`);
  const unseen: string[] = [];
  if (prepUnseen.length) unseen.push(`nothing shown about ${prepUnseen.map((p) => p.replace(/^set up app\/account$/, "app setup").replace(/ it$/, "")).join(" or ")}`);
  return { found, unseen };
}
const requirementLines = (g: Gift): string[] => requirementParts(g).found;

const gotIt = (g: Gift) => `Gift ${g.number}: ${g.name}${g.identifier ? ` (${g.identifier})` : ""}.`;
const NEXT = "Text LIST for everything, SHOP for what to buy, TONIGHT for tasks.";

export function giftAdded(g: Gift, duplicateOf: number | null): string[] {
  const dup =
    duplicateOf !== null
      ? ` Same product as gift ${duplicateOf}; I've counted it separately. Text REMOVE ${g.number} if it's the same box.`
      : "";
  const { found, unseen } = requirementParts(g);
  if (found.length === 0) {
    // Incomplete: exactly two short messages. Say what we could not see, then the one next step.
    const seen = unseen.length ? ` I couldn't see anything about batteries${unseen.length ? `, and ${unseen[0]}` : ""}.` : " I couldn't see anything about batteries or setup.";
    return [`${gotIt(g)}${dup}${seen}`, g.question ?? "Send the back or side of the box and I'll read it. I haven't assumed anything."];
  }
  const tail = g.question ?? NEXT;
  return [`${gotIt(g)}${dup}`, ...chunk([...found, ...(unseen.length ? [`(${unseen[0]})`] : [])], 2), tail];
}

export function giftCorrected(g: Gift): string[] {
  const reqs = requirementLines(g);
  const head = `Updated ${gotIt(g).replace(/^Gift/, "gift")}`;
  const tail = g.question ?? NEXT;
  return [head, ...(reqs.length ? chunk(reqs, 2) : []), tail];
}

const statusText = (g: Gift, st: RequirementStatus): string => {
  const r = g.requirements.flatMap(componentRequirements).find((q) => q.key === st.key);
  const what = r && (r.kind === "battery" || r.kind === "supply") && r.count !== null ? `${r.count} ${st.label}` : st.label;
  const parts = r?.parts?.map(part => part.count + " for " + part.name).join(", ");
  return `${what} (${parts ? parts + "; " : ""}${st.detail})`;
};

export function listText(state: HouseholdState): string[] {
  if (state.gifts.length === 0) return ["No gifts yet. Send me a photo of a gift's box to start your list."];
  const r = computeReadiness(state);
  const gifts = [...state.gifts].sort((a, b) => a.number - b.number);
  const status = (g: Gift) => {
    const mine = r.statuses.filter((s) => s.giftNumber === g.number);
    return { mine, open: mine.filter((s) => s.state !== "ready"), ready: mine.filter((s) => s.state === "ready") };
  };
  const done = gifts.filter((g) => { const x = status(g); return !g.question && x.ready.length > 0 && x.open.length === 0; }).length;
  const lines = [`${gifts.length} gift${gifts.length === 1 ? "" : "s"}: ${done} ready${gifts.length - done ? `, ${gifts.length - done} still to sort out` : ""}.`];
  for (const g of gifts) {
    const { mine, open, ready } = status(g);
    if (mine.length === 0) lines.push(`${g.number}. ${g.name}: nothing found yet about what it needs`);
    else if (open.length === 0) lines.push(`${g.number}. ${g.name}: ${g.question ? "still to check. " + g.question : "ready."} ${ready.map((s) => statusText(g, s)).join("; ")}`);
    else lines.push(`${g.number}. ${g.name}: ${open.map((s) => statusText(g, s)).join("; ")}${ready.length ? `. Ready: ${ready.map((s) => statusText(g, s)).join("; ")}` : ""}`);
    if (g.optionalPowerNotes?.length) lines.push(...g.optionalPowerNotes.map(note => "Optional power: " + note));
  }
  return chunk(lines);
}

export function shopText(state: HouseholdState): string[] {
  if (state.gifts.length === 0) return ["Nothing to shop for yet. Send me a photo of a gift's box."];
  const r = computeReadiness(state);
  const lines: string[] = [];
  for (const l of r.shopping) {
    const name = l.kind === "battery" ? batteryLabel(l.name) : l.name;
    const unresolved = l.unresolvedGifts.length
      ? ` (at least; gift${l.unresolvedGifts.length === 1 ? "" : "s"} ${l.unresolvedGifts.join(", ")} still unknown)`
      : "";
    if (l.needed === 0) {
      lines.push(`${name}: quantity not known yet for gift${l.unresolvedGifts.length === 1 ? "" : "s"} ${l.unresolvedGifts.join(", ")}`);
    } else {
      lines.push(
        `${name}: need ${l.needed}${l.estimated ? " (estimated)" : ""}, you have ${l.owned}, buy ${l.toBuy}${unresolved}`,
      );
    }
  }
  const missingTools = r.tools.filter((t) => !t.owned);
  if (missingTools.length) {
    lines.push(`Tools: ${missingTools.map((t) => `${t.name} (gift${t.giftNumbers.length === 1 ? "" : "s"} ${t.giftNumbers.join(", ")})`).join(", ")}`);
  }
  if (lines.length === 0) return ["Nothing to buy right now based on what I know. Text LIST to see anything unresolved."];
  if (r.counts.unresolved > 0) lines.push("Some items are still unresolved; text LIST to see them.");
  return chunk(lines);
}

/** A forwardable snapshot. Compute the confirmed minimum with the same inventory allocation as SHOP.
 * Filtering before allocation prevents an estimated requirement on an earlier gift from using up stock. */
export function storeText(state: HouseholdState, boardOpen: boolean): string[] {
  if (!state.gifts.length) return ["Send a photo of a gift box first. I'll work out what to pick up."];
  const verify = new Set<string>();
  const gifts = state.gifts.map((gift) => ({
    ...gift,
    requirements: gift.requirements.filter((req) => {
      if (req.kind === "prep") return false;
      if (req.resolution === "confirmed" && !(req.kind === "battery" && req.name === "UNKNOWN" && req.included !== "yes")) return true;
      verify.add(req.kind === "battery" ? batteryLabel(req.name) : req.name);
      return false;
    }),
  }));
  const { shopping, tools } = computeReadiness({ ...state, gifts });
  const lines = ["Shopping list"];
  for (const item of shopping) {
    if (item.unresolvedGifts.length) verify.add(item.kind === "battery" ? batteryLabel(item.name) : item.name);
    if (item.toBuy > 0) lines.push(`Pick up ${item.toBuy} × ${item.kind === "battery" ? batteryLabel(item.name) : item.name}`);
  }
  if (lines.length === 1) lines.push("Nothing confirmed to buy.");
  for (const tool of tools) {
    if (!tool.owned) lines.push(`Find or borrow: ${tool.name}`);
  }
  for (const label of verify) lines.push(`Check the box before buying: ${label}`);
  if (state.gifts.some((g) => !g.identified || g.question || g.lookup === "pending" || !g.requirements.length)) {
    lines.push("Some gift details are still open.");
  }
  // A partial shopping note could send someone home short. Ask the owner to use the full board.
  const parts = chunk(lines, Number.MAX_SAFE_INTEGER);
  if (parts.length <= MAX_MESSAGES) return parts;
  return [boardOpen ? "Your list is too long for a short shopping note. Text BOARD and open Shopping List to see every item. Keep that private link in this chat." : "Your list is too long for a short shopping note. Ask for SHOP to review the shopping quantities."];
}

export function tonightText(state: HouseholdState): string[] {
  if (state.gifts.length === 0) return ["Nothing planned yet. Send me a photo of a gift's box."];
  const t = computeTonight(state);
  if (t.jobs.length === 0) return ["Nothing to prepare tonight that I know of. Text LIST to see where each gift stands."];
  const lines = t.jobs.map((j) => `Gift ${j.giftNumber} ${j.giftName}: ${j.label}`);
  lines.push(
    t.estimatedMinutes > 0
      ? `Estimated time: about ${t.estimatedMinutes} min${t.giftsWithoutEstimate ? ` plus ${t.giftsWithoutEstimate} gift(s) with no estimate` : ""}. Text DONE <item> as you go.`
      : "Text DONE <item> as you go.",
  );
  return chunk(lines);
}

/** First reply for a new gift when an online lookup will follow: short, honest, no question yet. */
export function giftLookingUp(g: Gift, duplicateOf: number | null): string[] {
  const dup = duplicateOf !== null ? ` Same product as gift ${duplicateOf}; counted separately (REMOVE ${g.number} if it's the same box).` : "";
  return [`${gotIt(g)}${dup} Nothing about batteries on this part of the box, so I'm checking online.`];
}

/** What the finding means for the household, in one plain sentence: the answer the parent actually wants. */
function outcomeLine(g: Gift, state: HouseholdState): string {
  const r = computeReadiness(state);
  const mine = r.statuses.filter((x) => x.giftNumber === g.number);
  const buy = mine.filter((x) => x.state === "needs_action" && x.shortfall > 0).map((x) => `${x.shortfall} ${x.label}`);
  const tools = mine.filter((x) => x.state === "needs_action" && x.shortfall === 0 && !/^(charge|assemble|set up)/.test(x.label)).map((x) => x.label);
  const todo = g.requirements.filter((q) => q.kind === "prep" && q.included === "yes" && !q.done).map((q) => PREP_LABEL[q.name as PrepJob]);
  const open = mine.some((x) => x.state === "unresolved");
  const parts: string[] = [];
  if (buy.length) parts.push(`You need to buy ${buy.join(" and ")}. Text SHOP for the full list.`);
  if (tools.length) parts.push(`You'll need ${tools.join(" and ")}.`);
  if (todo.length) parts.push(`Before first use: ${todo.join(", ")}. Text TONIGHT for your plan.`);
  if (parts.length) return parts.join(" ");
  if (open) return g.question ?? NEXT;
  const gotBatteries = g.requirements.some((q) => q.kind === "battery" && q.included === "yes");
  return gotBatteries ? "Nothing to buy for this one: the batteries come in the box. Send the next box whenever you're ready." : "Nothing to buy or prepare for this one. Send the next box whenever you're ready.";
}

/** Reply once the lookup has been applied. Two messages: what was found (with the page), then what it means. */
export function lookupResult(g: Gift, state: HouseholdState, host: string, source: "manufacturer" | "listing" | "estimate"): string[] {
  const { found } = requirementParts(g, source);
  const via = source === "manufacturer" ? "the maker's site" : source === "listing" ? "a retailer listing" : "online sources";
  const head = source === "estimate" ? `${g.name}: online sources suggest this, but I couldn't confirm it on the page.` : `${g.name}, from ${via}:`;
  const page = g.sourcePage && source !== "estimate" ? `\n${g.sourcePage.url}` : source === "estimate" ? "" : `\n(${host})`;
  const body = source === "estimate" ? [head, ...found].join("\n") : `${head}\n${found.join("\n")}${page}`;
  return [body, source === "estimate" ? (g.question ?? NEXT) : outcomeLine(g, state)];
}

export function lookupNothing(g: Gift): string[] {
  return [`I couldn't find battery or setup details online for gift ${g.number}. ${g.question ?? "If it runs on batteries, send the back or side of the box and I'll read it. I haven't assumed anything."}`];
}

// ---- CHECK (sandbox verification against the maker's page) ----

function pageLabel(g: Gift): string {
  if (g.sourcePage?.kind === "manufacturer") return "the maker's page";
  if (g.sourcePage?.kind === "listing") return "the retailer listing";
  return "the saved product page";
}

export function checkStarted(g: Gift): string {
  return `Checking gift ${g.number} (${g.name}) against ${pageLabel(g)} in an isolated sandbox. This takes a few seconds.`;
}

const STATED: Record<string, string> = { yes: "included", no: "not included", unknown: "not clear if included" };

type VerifiedCheck = Extract<CheckOutcome, { ok: true }>;
export function checkResultText(g: Gift, state: HouseholdState, result: {
  changes: BatteryChange[];
  findings: Array<VerifiedCheck["findings"][number] & { parts?: BatteryPart[] }>;
  ids: VerifiedCheck["identifiers"];
  conflicts: string[];
  disagrees: string[];
}): string[] {
  const { changes, findings, ids, conflicts, disagrees } = result;
  const said = findings.map(r => {
    const parts = r.parts?.map(p => p.count + " for " + p.name + (r.included === "unknown" ? " (" + STATED[p.included] + ")" : ""));
    return countedBatteries(r.type, r.count) + (parts?.length ? ": " + parts.join(", ") : "") +
      (r.included === "unknown" && parts?.length ? "" : " (" + STATED[r.included] + ")");
  });
  const idText = ids?.item ? ` (item ${ids.item})` : "";
  const head = `Checked in an isolated sandbox: ${pageLabel(g)} for ${g.name}${idText} says ${said.join(" and ")}.`;
  const link = g.sourcePage ? `\n${g.sourcePage.url}` : "";
  const conflict = conflicts.length ? ` It also gives different counts for ${conflicts.join(" and ")}, so I left that part alone.` : "";
  const allSame = changes.every((c) => c.same);
  const kept = disagrees.length ? ` I kept your list as it was for ${disagrees.join(" and ")}. Check the box before buying.` : "";
  if (allSame && kept) return [`${head}${link}`, (kept + conflict).trim()];
  if (allSame) return [`${head}${link}`, `That matches your list, so nothing changed.${conflict}`];
  const was = changes.filter((c) => !c.same).map((c) => (c.before ? `${c.type}: was ${c.before}` : `${c.type}: new`)).join("; ");
  return [`${head}${link}`, `I updated your list (${was}).${conflict}${kept} ${outcomeLine(g, state)}`];
}

export function checkNoFinding(g: Gift, conflicts: string[]): string[] {
  return conflicts.length
    ? [`The product page for ${g.name} gives different counts for ${conflicts.join(" and ")}, so I couldn't settle it and left your list as it was.`]
    : [`The sandbox read ${pageLabel(g)} for ${g.name} but found no exact battery statement, so I left your list as it was.`];
}

export function checkFailed(g: Gift, reason: "budget" | "limit" | "unavailable" | "timeout" | "document" | "unreadable"): string[] {
  switch (reason) {
    case "budget": return ["Today's sandbox checks are all used. Try CHECK again tomorrow. LIST, SHOP and TONIGHT still work."];
    case "limit": return ["You've used today's sandbox checks for this chat. Try CHECK again tomorrow."];
    case "document": return [`I couldn't open ${pageLabel(g)} for gift ${g.number} just now, so your list is unchanged. Try CHECK again in a minute.`];
    case "unreadable": return [`I couldn't read ${pageLabel(g)} for gift ${g.number} reliably, so your list is unchanged.`];
    default: return [`I couldn't finish the sandbox check for gift ${g.number} just now, so your list is unchanged. Try CHECK again in a minute.`];
  }
}
