// Plain-text reply rendering. SMS/iMessage text: no markdown, short messages, at most four.
import { PREP_LABEL } from "./gifts";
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
    "Privacy: I keep your gift list so I can build the plan, and I don't keep your photos after reading them. Your messaging provider may keep messages under its own policy. Text DELETE to erase your data or STOP to end." +
      (privacyUrl ? ` Details: ${privacyUrl}` : ""),
  ];
}

export function helpText(): string[] {
  return [
    "Send a photo of a gift's box to add it. Then: LIST (gifts and status), SHOP (what to buy), TONIGHT (what to do), I have 12 AA (what you own), DONE <item>, REMOVE <gift number>, DELETE (erase my data), STOP.",
  ];
}

const unresolvedWord = (r: Requirement) =>
  r.included === "unknown" ? "not sure if included" : "quantity unknown";

function requirementLines(g: Gift): string[] {
  const out: string[] = [];
  const prepYes: string[] = [];
  const prepUnknown: string[] = [];
  for (const r of g.requirements) {
    const q = r.resolution === "confirmed" ? "" : " (estimate, unconfirmed)";
    if (r.kind === "battery" || r.kind === "supply") {
      const name = r.kind === "battery" ? `${r.name} batteries` : r.name;
      if (r.included === "yes") out.push(`${name}: ${r.resolution === "confirmed" ? "included" : "probably included, unconfirmed"}`);
      else if (r.included === "unknown") out.push(`${name}: ${unresolvedWord(r)}`);
      else if (r.count === null) out.push(`${name}: needed, ${unresolvedWord(r)}`);
      else out.push(`Needs ${r.count} ${name}, not included${q}`);
    } else if (r.kind === "tool") {
      out.push(`Tool: ${r.name.charAt(0).toUpperCase()}${r.name.slice(1)}${r.resolution === "confirmed" ? "" : " (probably)"}`);
    } else if (r.included === "unknown") {
      prepUnknown.push(PREP_LABEL[r.name as PrepJob]);
    } else {
      prepYes.push(PREP_LABEL[r.name as PrepJob]);
    }
  }
  if (prepYes.length) out.push(`To do: ${prepYes.join(", ")}`);
  if (prepUnknown.length) out.push(`Not sure if it needs: ${prepUnknown.join(", ")}`);
  if (g.estimatedPrepMinutes !== null) out.push(`Prep time: about ${g.estimatedPrepMinutes} min (estimate)`);
  return out;
}

export function giftAdded(g: Gift, duplicateOf: number | null): string[] {
  const head =
    `Gift ${g.number}: ${g.name}${g.identifier ? ` (${g.identifier})` : ""}.` +
    (duplicateOf !== null
      ? ` Same product as gift ${duplicateOf}; I've counted it as a separate gift. Text REMOVE ${g.number} if it's the same box.`
      : "");
  const reqs = requirementLines(g);
  const body = reqs.length
    ? reqs.join("\n")
    : "I didn't spot any batteries, tools or setup in this photo. That doesn't prove there are none.";
  const tail = g.question ? g.question : "Text LIST for everything, SHOP for what to buy, TONIGHT for tasks.";
  // Head / requirements / next step as separate short messages (2-4 total, never one wall of text).
  return [head, ...chunk(body.split("\n"), 2), tail];
}

export function giftCorrected(g: Gift): string[] {
  const reqs = requirementLines(g);
  const head = `Updated gift ${g.number}: ${g.name}${g.identifier ? ` (${g.identifier})` : ""}.`;
  const tail = g.question ?? "Text LIST for everything, SHOP for what to buy, TONIGHT for tasks.";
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
    const name = l.kind === "battery" ? `${l.name} batteries` : l.name;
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
