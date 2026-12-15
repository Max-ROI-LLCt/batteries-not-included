import { PREP_LABEL } from "./gifts";
import type { Gift, HouseholdState, PrepJob } from "./types";

export interface GiftContext {
  giftNumber: number;
  createdByEvent: string;
  revision: number;
  task?: PrepJob;
}

export function giftContext(gift: Gift): GiftContext {
  const task = gift.requirements.find(r => r.kind === "prep" && r.included === "yes" && !r.done && r.resolution === "confirmed");
  return { giftNumber: gift.number, createdByEvent: gift.createdByEvent, revision: gift.revision ?? 0,
    ...(task ? { task: task.name as PrepJob } : {}) };
}

export function currentGift(state: HouseholdState, context: GiftContext): Gift | undefined {
  return state.gifts.find(g => g.number === context.giftNumber && g.createdByEvent === context.createdByEvent &&
    (g.revision ?? 0) === context.revision);
}

export function evidenceText(gift: Gift): string {
  const quotes = gift.requirements.filter(r => r.evidence).map(r => r.name + " (" + r.source + "): “" + r.evidence + "”");
  return [gift.name, ...quotes.slice(0, 6), ...(gift.optionalPowerNotes ?? []).slice(0, 2), gift.sourcePage?.url, quotes.length || gift.optionalPowerNotes?.length ? null : "No supporting passage is saved for this item."].filter(Boolean).join("\n");
}

export function taskPrompt(gift: Gift): string {
  const { task } = giftContext(gift);
  const text = task ? PREP_LABEL[task] + " for " + gift.name + ". When finished, text DONE " + gift.number + " " + task + "."
    : "There is no confirmed open preparation task for " + gift.name + ".";
  return text + " Text EVIDENCE " + gift.number + " for its sources. Send a label photo with PHOTO " + gift.number + " to update this item.";
}
