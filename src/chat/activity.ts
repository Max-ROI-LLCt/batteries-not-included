// Maps what just happened in a chat to generic, content-free public-feed keys. Pure and testable.
// The output is only ever a list of MirrorKind keys: no names, no text, no counts, nothing a user typed or sent.
import { parseCommand, type HouseholdState, type InboundEvent } from "../core";
import type { MirrorKind } from "../worker/mirror";

export function activityFor(prev: HouseholdState | null, next: HouseholdState, ev: InboundEvent): MirrorKind[] {
  if (next.mirrorOptOut || next.optedOut) return [];
  if (ev.kind === "text") {
    switch (parseCommand(ev.text).type) {
      case "start": return ["conversation_started"];
      case "stop": case "delete": case "mirror": return [];
      case "check": return ["command_received"];
      case "list": case "shop": case "store": case "tonight": case "help": case "board": return ["command_received", "list_viewed"];
      case "have": case "have_tool": case "done": case "remove": return ["command_received", "list_updated"];
      default: return ["message_received"];
    }
  }
  const before = new Map((prev?.gifts ?? []).map((g) => [g.id, JSON.stringify(g)]));
  const touched = next.gifts.find((g) => before.get(g.id) !== JSON.stringify(g));
  if (ev.kind === "photo") {
    if (!touched) return ["photo_received", "photo_unreadable"];
    if (touched.lookup === "pending") return ["photo_received"]; // the lookup stage reports its own outcome
    const printed = touched.requirements.some((r) => r.source === "photo_text" && r.resolution !== "unknown");
    return ["photo_received", printed ? "requirement_identified" : next.pending ? "clarification_requested" : "requirement_identified"];
  }
  if (ev.kind === "check") {
    const r = touched?.checked?.result;
    if (r === "confirmed") return ["check_completed"];
    if (r === "updated") return ["check_completed", "list_updated"];
    return ["check_inconclusive"];
  }
  // lookup
  if (!touched) return [];
  const bySource = (s: string) => touched.requirements.some((r) => r.source === s);
  const out: MirrorKind[] = [bySource("manufacturer") || bySource("listing") ? "lookup_confirmed" : bySource("estimate") ? "lookup_estimated" : "lookup_not_found"];
  if (next.pending) out.push("clarification_requested");
  return out;
}
