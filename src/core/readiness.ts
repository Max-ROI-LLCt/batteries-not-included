import { connectionGuidance, powerGuidance } from "./accessory";
import { componentRequirements, prepLabel } from "./gifts";
import { batteryLabel, normalizeBatteryType, normalizeItemName } from "./text";
import type {
  HouseholdState,
  PrepJob,
  Readiness,
  RequirementStatus,
  ShoppingLine,
  Tonight,
  ToolLine,
} from "./types";

const BATTERY_LIKE = /^(a{1,4}|c|d|n|9v|\d+v|cr\d+[a-z]*|lr\d+|lr\d+[a-z]*|button cell|coin cell)$/i;

/** Map free text ("12 AA batteries", "microSD cards") to the key used in `inventory`. */
export function inventoryKey(state: HouseholdState, raw: string): string {
  const asBattery = normalizeBatteryType(raw);
  const asItem = normalizeItemName(raw);
  for (const g of state.gifts) {
    for (const r of g.requirements) {
      if ((r.kind === "battery" && r.name === asBattery) || (r.kind === "supply" && r.name === asItem)) {
        return r.name;
      }
    }
  }
  return BATTERY_LIKE.test(asBattery) ? asBattery : asItem;
}

/**
 * Deterministic readiness. Owned consumables form ONE pool per item, allocated once in gift
 * order, so a unit you own is never deducted twice. Unknown is never treated as zero: unknown
 * inclusion/count becomes "unresolved" and only ever makes the buy-quantity a lower bound.
 */
export function computeReadiness(state: HouseholdState): Readiness {
  const pool = new Map<string, number>(Object.entries(state.inventory));
  const ownedTools = new Set(state.ownedTools);
  const statuses: RequirementStatus[] = [];
  const lines = new Map<string, ShoppingLine>();
  const toolLines = new Map<string, ToolLine>();

  const gifts = [...state.gifts].sort((a, b) => a.number - b.number);
  for (const g of gifts) {
    const start = statuses.length;
    for (const r of g.requirements.flatMap(componentRequirements)) {
      const base = { giftNumber: g.number, giftName: g.name, key: r.key };
      if (r.kind === "battery" || r.kind === "supply") {
        const label = r.kind === "battery" ? batteryLabel(r.name) : r.name;
        const lineKey = `${r.kind}:${r.name}`;
        let line = lines.get(lineKey);
        if (!line) {
          line = {
            kind: r.kind,
            name: r.name,
            needed: 0,
            estimated: false,
            owned: state.inventory[r.name] ?? 0,
            toBuy: 0,
            unresolvedGifts: [],
          };
          lines.set(lineKey, line);
        }
        const unresolved = (detail: string) => {
          statuses.push({ ...base, label, state: "unresolved", detail, coveredByOwned: 0, shortfall: 0 });
          if (!line!.unresolvedGifts.includes(g.number)) line!.unresolvedGifts.push(g.number);
        };

        if (r.included === "yes" && !r.demoReplacement) {
          if (r.resolution === "confirmed") {
            statuses.push({ ...base, label, state: "ready", detail: "included in the box", coveredByOwned: 0, shortfall: 0 });
          } else {
            statuses.push({ ...base, label, state: "unresolved", detail: "probably included, not confirmed", coveredByOwned: 0, shortfall: 0 });
          }
        } else if (r.included === "unknown") {
          if (r.count !== null && r.evidence && r.source !== "estimate" && r.source !== "unknown")
            (line.inclusionOpen ??= []).push({gift:g.number,count:r.count});
          unresolved("not known whether the box includes them");
        } else if (r.count === null) {
          unresolved("needed, but the quantity is not known");
        } else {
          const have = pool.get(r.name) ?? 0;
          const covered = Math.min(have, r.count);
          pool.set(r.name, have - covered);
          const shortfall = r.count - covered;
          line.needed += r.count;
          line.toBuy += shortfall;
          if (r.resolution !== "confirmed") line.estimated = true;
          if (shortfall > 0) {
            statuses.push({
              ...base, label, state: "needs_action",
              detail: `need ${r.count}${r.resolution !== "confirmed" ? " (estimated)" : ""}, ${covered} covered by what you own, buy ${shortfall}`,
              coveredByOwned: covered, shortfall,
            });
          } else if (r.resolution !== "confirmed") {
            statuses.push({
              ...base, label, state: "unresolved",
              detail: `you own enough for the estimated ${r.count}, but the quantity is not confirmed`,
              coveredByOwned: covered, shortfall: 0,
            });
          } else {
            statuses.push({ ...base, label, state: "ready", detail: `${r.count} covered by what you own`, coveredByOwned: covered, shortfall: 0 });
          }
        }
      } else if (r.kind === "tool") {
        const owned = ownedTools.has(r.name);
        let tl = toolLines.get(r.name);
        if (!tl) {
          tl = { name: r.name, giftNumbers: [], owned };
          toolLines.set(r.name, tl);
        }
        tl.giftNumbers.push(g.number);
        statuses.push({
          ...base, label: r.name,
          state: owned ? "ready" : "needs_action",
          detail: owned ? "you have it" : `need a ${r.name}${r.resolution === "confirmed" ? "" : " (probably)"}`,
          coveredByOwned: 0, shortfall: 0,
        });
      } else {
        const label = prepLabel(r);
        if (r.included === "unknown" && r.source === "unknown") continue; // never seen anywhere: not a task, not an open item
        if (r.included === "unknown") {
          statuses.push({ ...base, label, state: "unresolved", detail: "not known whether this is needed", coveredByOwned: 0, shortfall: 0 });
        } else if (r.done) {
          statuses.push({ ...base, label, state: "ready", detail: "done", coveredByOwned: 0, shortfall: 0 });
        } else {
          statuses.push({ ...base, label, state: "needs_action", detail: r.resolution === "confirmed" ? "to do" : "to do (estimated)", coveredByOwned: 0, shortfall: 0 });
        }
      }
    }
    const notes=(g.sourceNotes??[]).map(n=>n.text);
    const powerAdvice=powerGuidance([g.name,...(g.publisherPage?[g.publisherPage.name]:[])],notes).some(n=>/^for (?:optimal|best) performance/i.test(n));
    const connector=connectionGuidance(notes).length>0;
    const openPower=(powerAdvice || connector || notes.some(n=>/^compatible (?:chargers?|adapters?|cables?):/i.test(n))) &&
      !g.powerChoice && !g.verifiedAbsences?.batteries && !g.requirements.some(r=>r.kind==="battery" || r.kind==="supply" && /battery|power supply|charger|cable|adapter/i.test(r.name));
    if(openPower)statuses.push({giftNumber:g.number,giftName:g.name,key:"research",label:"Opening-day supplies",
      state:"unresolved",detail:connector?"cable inclusion is still unverified":"power supply inclusion is still unverified",coveredByOwned:0,shortfall:0});
    if (statuses.length === start && (g.question || g.lookup && !g.sourcePage)) {
      statuses.push({ giftNumber: g.number, giftName: g.name, key: "research", label: "Opening-day requirements",
        state: "unresolved", detail: "still to verify", coveredByOwned: 0, shortfall: 0 });
    }
  }

  // Price the all-battery option after allocating all mandatory loads. A compatible
  // adapter can replace this purchase, so keep it outside the unconditional totals.
  for (const g of gifts) {
    const option = g.powerChoice;
    if (!option) continue;
    if (option.adapterOwned) {
      statuses.push({giftNumber:g.number,giftName:g.name,key:"power-choice",label:"compatible AC adapter",state:"ready",
        detail:"your compatible adapter covers power",coveredByOwned:0,shortfall:0});
      continue;
    }
    const available = pool.get(option.type) ?? 0;
    const covered = Math.min(available, option.count);
    pool.set(option.type, available - covered);
    const remaining = option.count - covered;
    const label = `${option.count} ${option.type} batteries or a compatible AC adapter (both sold separately)`;
    const detail = remaining ? `if using batteries for these gifts, pick up ${remaining} more ${option.type}` : "your drawer covers the battery option";
    statuses.push({giftNumber:g.number,giftName:g.name,key:"power-choice",label,state:remaining ? "needs_action" : "ready",
      detail,coveredByOwned:covered,shortfall:0});
  }
  const shopping = [...lines.values()].filter((l) => l.needed > 0 || l.unresolvedGifts.length > 0);
  const tally = (s: RequirementStatus["state"]) => statuses.filter((x) => x.state === s).length;
  return {
    statuses,
    shopping,
    tools: [...toolLines.values()],
    counts: { ready: tally("ready"), needsAction: tally("needs_action"), unresolved: tally("unresolved") },
  };
}

export function computeTonight(state: HouseholdState): Tonight {
  const jobs: Tonight["jobs"] = [];
  let minutes = 0;
  let without = 0;
  for (const g of [...state.gifts].sort((a, b) => a.number - b.number)) {
    const open = g.requirements.filter((r) => r.kind === "prep" && r.included === "yes" && !r.done);
    for (const r of open) {
      const job = r.name as PrepJob;
      jobs.push({ giftNumber: g.number, giftName: g.name, job, label: prepLabel(r) });
    }
    if (open.length > 0) {
      if (g.estimatedPrepMinutes === null) without += 1;
      else minutes += g.estimatedPrepMinutes;
    }
  }
  return { jobs, estimatedMinutes: minutes, giftsWithoutEstimate: without };
}
