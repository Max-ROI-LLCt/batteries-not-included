// A clearly labelled ILLUSTRATION for the landing page. The toy is invented. The reply text is not
// hand-written: it is produced by the real readiness core, so the page cannot drift from behaviour.
import { emptyState, handleEvent } from "../core";

const MADE_UP_TOY = {
  product_name: "Robo-Pup Walker",
  model_or_identifier_if_visible: "RP-200",
  identified: true,
  batteries: [{ type: "AA", count: 4, included: "no", evidence: "Requires 4 x AA batteries (not included)" }],
  tools: [{ name: "Phillips screwdriver", evidence: "Screwdriver needed to open battery door" }],
  other_items: [],
  charge_needed: "no",
  account_or_app_setup: "no",
  assembly: "no",
  estimated_prep_minutes: 5,
  question_for_user: null,
};

export interface SampleConversation {
  photoCaption: string;
  firstReplies: string[];
  ownerMessage: string;
  secondReplies: string[];
}

export function buildSample(): SampleConversation {
  const first = handleEvent(emptyState(), { eventId: "illustration-1", kind: "photo", extraction: MADE_UP_TOY });
  const ownerMessage = "I have 2 AA";
  const second = handleEvent(first.state, { eventId: "illustration-2", kind: "text", text: ownerMessage });
  return {
    photoCaption: "Photo of a toy's box",
    firstReplies: first.replies.map((r) => r.text),
    ownerMessage,
    secondReplies: second.replies.map((r) => r.text),
  };
}
