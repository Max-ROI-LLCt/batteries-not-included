// Plain-text reply rendering. SMS/iMessage text: no markdown, short messages, at most four.
import { PREP_LABEL } from "./gifts";
import { batteryLabel } from "./text";
import { computeReadiness, computeTonight } from "./readiness";
import type { Gift, HouseholdState, PrepJob, Requirement } from "./types";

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

export function welcome(privacyUrl: string | null): string[] {
  return [
    "Hi! I'm Batteries Not Included. Text me a photo of a gift's box and I'll tell you the batteries, tools and setup it needs before Christmas morning. For adults only; please don't send photos of children.",
    "Every gift joins one shopping list and one plan for tonight. Try: LIST, SHOP, TONIGHT, I have 12 AA, DONE <item>, REMOVE <gift>. Send the first box photo whenever you're ready.",
    "Privacy: I keep your gift list so I can build the plan, and I don't keep your photos after reading them. Your messaging provider may keep messages under its own policy. A public feed shows only generic lines like \"Photo received\"; text MIRROR OFF to hide yours. Text DELETE to erase your data or STOP to end." +
      (privacyUrl ? ` Details: ${privacyUrl}` : ""),
  ];
}

export function helpText(): string[] {
  return [
    "Send a photo of a gift's box to add it. Then: LIST (gifts and status), SHOP (what to buy), TONIGHT (what to do), I have 12 AA (what you own), DONE <item>, REMOVE <gift number>, MIRROR OFF (hide from the public feed), DELETE (erase my data), STOP.",
  ];
}

const unresolvedWord = (r: Requirement) =>
  r.included === "unknown" ? "not sure if included" : "quantity unknown";

/** Findings (what the box/sources actually say) vs. things we could not see. Unseen prep is NOT a task. */
function requirementParts(g: Gift): { found: string[]; unseen: string[] } {
  const found: string[] = [];
  const prepYes: string[] = [];
  const prepUnseen: string[] = [];
  for (const r of g.requirements) {
    const q = r.resolution === "confirmed" ? "" : " (estimate, unconfirmed)";
    const via = r.source === "manufacturer" ? " (maker's site)" : r.source === "listing" ? " (retailer listing)" : "";
    if (r.kind === "battery" || r.kind === "supply") {
      const name = r.kind === "battery" ? batteryLabel(r.name) : r.name;
      if (r.included === "yes") found.push(`${name}: ${r.resolution === "confirmed" ? "included" : "probably included, unconfirmed"}${via}`);
      else if (r.included === "unknown") found.push(`${name}: not clear if included`);
      else if (r.count === null) found.push(`${name}: needed, how many isn't clear`);
      else found.push(`Needs ${r.count} ${name}, not included${q}${via}`);
    } else if (r.kind === "tool") {
      found.push(`Tool: ${r.name.charAt(0).toUpperCase()}${r.name.slice(1)}${r.resolution === "confirmed" ? "" : " (probably)"}${via}`);
    } else if (r.included === "unknown") {
      prepUnseen.push(PREP_LABEL[r.name as PrepJob]);
    } else {
      prepYes.push(PREP_LABEL[r.name as PrepJob]);
    }
  }
  if (prepYes.length) found.push(`To do: ${prepYes.join(", ")}`);
  if (g.estimatedPrepMinutes !== null) found.push(`Prep time: about ${g.estimatedPrepMinutes} min (estimate)`);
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

export function listText(state: HouseholdState): string[] {
  if (state.gifts.length === 0) return ["No gifts yet. Send me a photo of a gift's box to start your list."];
  const r = computeReadiness(state);
  const lines = [
    `${state.gifts.length} gift${state.gifts.length === 1 ? "" : "s"}: ${r.counts.ready} ready, ${r.counts.needsAction} to do, ${r.counts.unresolved} unresolved.`,
  ];
  for (const g of [...state.gifts].sort((a, b) => a.number - b.number)) {
    const open = r.statuses.filter((s) => s.giftNumber === g.number && s.state !== "ready");
    const ready = r.statuses.filter((s) => s.giftNumber === g.number && s.state === "ready").length;
    const detail = open.map((s) => `${s.label} (${s.detail})`).join("; ");
    lines.push(`${g.number}. ${g.name}: ${ready} ready${open.length ? `; ${detail}` : ""}`);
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

export function tonightText(state: HouseholdState): string[] {
  if (state.gifts.length === 0) return ["Nothing planned yet. Send me a photo of a gift's box."];
  const t = computeTonight(state);
  if (t.jobs.length === 0) return ["No preparation jobs left that I know of. Text LIST to check for unresolved items."];
  const lines = t.jobs.map((j) => `Gift ${j.giftNumber} ${j.giftName}: ${j.label}`);
  lines.push(
    `Estimated time: about ${t.estimatedMinutes} min${t.giftsWithoutEstimate ? ` plus ${t.giftsWithoutEstimate} gift(s) with no estimate` : ""}. Text DONE <item> as you go.`,
  );
  return chunk(lines);
}

/** First reply for a new gift when an online lookup will follow: short, honest, no question yet. */
export function giftLookingUp(g: Gift, duplicateOf: number | null): string[] {
  const dup = duplicateOf !== null ? ` Same product as gift ${duplicateOf}; counted separately (REMOVE ${g.number} if it's the same box).` : "";
  return [`${gotIt(g)}${dup} Nothing about batteries on this part of the box, so I'm checking online.`];
}

/** Reply once the lookup has been applied. `found` = lookup produced usable requirement lines. */
export function lookupResult(g: Gift, host: string, source: "manufacturer" | "listing" | "estimate", renamedFrom: string | null): string[] {
  const { found } = requirementParts(g);
  const via = source === "manufacturer" ? `the maker's site (${host})` : source === "listing" ? `a retailer listing (${host})` : `online sources (${host})`;
  const head = source === "estimate" ? `Online sources suggest this, but I couldn't confirm it on the page:` : `From ${via}:`;
  const rename = renamedFrom && renamedFrom !== g.name ? `\nName corrected to ${g.name}.` : "";
  return [`${head}\n${found.join("\n")}${rename}`, g.question ?? NEXT];
}

export function lookupNothing(g: Gift): string[] {
  return [`I couldn't find battery or setup details online for gift ${g.number}. ${g.question ?? "If it runs on batteries, send the back or side of the box and I'll read it. I haven't assumed anything."}`];
}
