import { componentRequirements } from "./battery-evidence";
import type { Gift, HouseholdState } from "./types";

export type Installation = { source: "drawer" | "separate"; cells: Record<string, number> };

/** Only a confirmed installation can move counted cells. Keep the quantities actually used for undo. */
export function setInstallation(state: HouseholdState, gift: Gift, done: boolean, source?: Installation["source"]): string | null {
  if (!done) {
    if (!gift.installation) return null;
    if (gift.installation?.source === "drawer") {
      for (const [type, count] of Object.entries(gift.installation.cells)) {
        state.inventory[type] = (state.inventory[type] ?? 0) + count;
      }
    }
    delete gift.installation;
    gift.revision = (gift.revision ?? 0) + 1;
    return null;
  }
  const batteries = gift.requirements.flatMap(componentRequirements).filter(r => r.kind === "battery");
  if (!batteries.length || gift.disputedBatterySizes?.length || batteries.some(r => r.name === "UNKNOWN" || r.resolution !== "confirmed" || !r.count || r.included === "unknown" || gift.checked?.result === "conflict")) {
    return "The battery requirements are still open. Verify them before recording installation.";
  }
  const cells: Record<string, number> = {};
  for (const r of batteries) {
    if (r.included === "no") cells[r.name] = (cells[r.name] ?? 0) + r.count!;
  }
  if (gift.installation) {
    const changed = Object.entries(cells).some(([size,count]) => (gift.installation!.cells[size] ?? 0) < count);
    return changed ? "The recorded installation covers the earlier count. Undo it, then record the full installation with the updated quantities." : null;
  }
  if (Object.keys(cells).length && !source) return "Choose batteries from your drawer or batteries supplied separately.";
  if (source === "drawer") {
    if (Object.entries(cells).some(([type,count]) => (state.inventory[type] ?? 0) < count)) {
      return "Your drawer does not cover this installation. Update the drawer or confirm you used separate batteries.";
    }
    for (const [type,count] of Object.entries(cells)) {
      state.inventory[type] = state.inventory[type]! - count;
      if (!state.inventory[type]) delete state.inventory[type];
    }
  }
  gift.installation = { source: source ?? "separate", cells };
  gift.revision = (gift.revision ?? 0) + 1;
  return null;
}
