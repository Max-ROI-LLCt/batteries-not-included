import { computeReadiness, emptyState, handleEvent } from "../core";

/** A labeled illustrative inventory, calculated with the same engine as SHOP. */
export function buildSample() {
  const camera = { product_name: "Example camera", model_or_identifier_if_visible: null, identified: true,
    batteries: [{ type: "AA", count: 4, included: "no", evidence: "Requires four AA batteries, not included" }],
    tools: [], other_items: [], charge_needed: "no", account_or_app_setup: "unknown", assembly: "no",
    estimated_prep_minutes: null, question_for_user: null };
  const gift = handleEvent(emptyState(), { eventId: "example-camera", kind: "photo", extraction: camera });
  const drawer = handleEvent(gift.state, { eventId: "example-drawer", kind: "text", text: "I have 2 AA" });
  return computeReadiness(drawer.state).shopping.find(row => row.name === "AA")!;
}
