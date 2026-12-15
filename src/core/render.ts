import { editionAccessoryAdvice, powerGuidance, connectionGuidance, suppliedBatteryNote } from "./accessory";
// Plain-text reply rendering. SMS/iMessage text: no markdown, short messages, at most four.
import { componentRequirements, prepLabel, type BatteryChange } from "./gifts";
import { batteryLabel, countedBatteries } from "./text";
import { computeReadiness, computeTonight } from "./readiness";
import type { CheckOutcome, Gift, HouseholdState, Requirement, RequirementStatus, Source } from "./types";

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
    "Welcome to Batteries Not Included. Send a photo of the gift, box or listing, or text its name or model. I'll check its batteries, tools and setup. For adults only. Keep children out of the photo." +
      (providerNotice ? " Linq sends the automatic sandbox welcome." : ""),
    "Each gift joins one plan. Tell me “I have 4 AA” or ask “What should I pick up?” for a list you can forward.",
    "I keep your list and discard the photo after reading it. Your provider may keep messages. The public feed shows generic activity. MIRROR OFF hides yours, DELETE erases your list, STOP ends texts." +
      (privacyUrl ? ` ${privacyUrl}` : ""),
  ];
}

export function helpText(check = false, board = false): string[] {
  return [
    "Send a product name or a photo of the gift, box or listing. LIST shows your gifts, SHOP shows quantities, and STORE LIST gives you a shopping note to forward. TONIGHT lists jobs. INVITE gives you the public link for a friend. For a delegated job, open its text link to review and confirm one answer. Try I have 12 AA, DONE <item>, REMOVE <gift number>, MIRROR OFF (hide activity), DELETE (erase my data), or STOP.",
    ...(check ? ["Not sure a battery count is right? Text CHECK (or CHECK 2): I read the saved product page in an isolated sandbox, confirm the exact sentence is really on it, and show you the link. Limit: 3 per day."] : []),
    ...(board ? ["Want it on a bigger screen? Text BOARD for a private page with your gifts, shopping list and tonight's jobs that you can tick off. The link works for 7 days and anyone who has it can see your list; texting BOARD again replaces it."] : []),
  ];
}

/** Findings (what the box/sources actually say) vs. things we could not see. Unseen prep is NOT a task.
 *  `head` = the source already named in the message heading: it is not repeated on every line. */
function explicitAbsences(g: Gift): string[] { return Object.values(g.verifiedAbsences ?? {}).map(entry => entry.quote); }

function readyUsbHost(g:Gift) {
  if(g.sourcePage?.kind!=="manufacturer" || g.powerChoice || g.requirements.some(r=>r.source==="user" || r.kind==="tool" || (r.kind==="battery" || r.kind==="supply") && r.included!=="yes" || r.kind==="prep" && r.included==="yes"))return false;
  return g.sourceNotes?.some(n=>n.url===g.sourcePage?.url &&
    /works right out of the box\. (?:Just )?plug (?:it )?into the USB port,[^.!?]{2,45}[.!]/i.test(n.text)) ?? false;
}
function requirementParts(g: Gift, head?: Source): { found: string[]; unseen: string[] } {
  const seen = new Set<string>();
  const notes = (g.sourceNotes ?? []).flatMap(note => {
    // Never deduplicate a sentence fragment inside a specification's parentheses.
    const sentences = note.text.includes("(") ? [note.text] : note.text.split(/(?<=[.!?]) (?=[A-Z])/u);
    const fresh = sentences.filter(sentence => {
      if (seen.has(sentence)) return false;
      seen.add(sentence);
      return true;
    });
    return fresh.length ? [fresh.join(" ")] : [];
  });
  const found = [...explicitAbsences(g), ...notes];
  if(g.atUse) {
    const section=g.atUse;
    const ask=g.researchFacets?.includes("connections and first-use instructions");
    found.push(ask ? "When you open it (guide p. "+section.page+") — "+section.text :
      /^(?:on|off)\s*\//i.test(section.heading) ? "At opening: "+section.text.split(/(?<=[.!?])\s+/)[0] :
      "The guide has "+section.heading.toLowerCase()+" instructions for when you open it (p. "+section.page+").");
  }
  const prepYes: string[] = [];
  const prepUnseen: string[] = [];
  for (const r of g.requirements.flatMap(componentRequirements)) {
    const q = r.resolution === "confirmed" ? "" : " (estimate, unconfirmed)";
    const via = r.source === "user" ? " (your correction)" : r.source === "photo_text" && head ? " (photo)" : r.source === head ? "" : r.source === "manufacturer" ? " (maker's site)" : r.source === "listing" ? " (retailer listing)" : "";
    if (r.kind === "battery" || r.kind === "supply") {
      const what = r.kind === "battery" ? countedBatteries(r.name, r.count) : r.count === null ? r.name : `${r.count} ${r.name}`;
      if (r.demoReplacement) found.push(`${what} — demo cells included. Replace them with a fresh set before use.`);
      else if (r.included === "yes") found.push(`${what} — ${r.resolution === "confirmed" ? "included" : "probably included, unconfirmed"}${via}`);
      else if (r.kind === "battery" && r.included === "unknown" && g.sourceNotes?.some(n => /demo batteries/i.test(n.text)))
        found.push(`${what} — demo cells supplied; fresh set unverified`);
      else if (r.included === "unknown") found.push(`${what} — not clear if included${via}`);
      else if (r.count === null) found.push(`${what} — needed, how many isn't clear${via}`);
      else found.push(`Needs ${what} — not included${q}${via}`);
      if (r.parts?.length) found.push(r.parts.map(p => `${p.count} for ${p.name}`).join(", "));
    } else if (r.kind === "tool") {
      found.push(`Tool: ${r.name.charAt(0).toUpperCase()}${r.name.slice(1)}${r.resolution === "confirmed" ? "" : " (probably)"}${via}`);
    } else if (r.included === "unknown") {
      prepUnseen.push(prepLabel(r));
    } else {
      prepYes.push(prepLabel(r) + (r.resolution === "confirmed" ? "" : " (unconfirmed)"));
    }
  }
  if (g.powerChoice) found.push(`Power it with ${g.powerChoice.count} ${g.powerChoice.type} batteries or a compatible AC adapter. Both are sold separately.`);
  if (head && head !== "estimate" && !suppliedBatteryNote((g.sourceNotes??[]).map(n=>n.text)) && !readyUsbHost(g) && !g.powerChoice && !g.sourceNotes?.some(n=>/power (?:it|this (?:board|device)) .*USB|connector for power|port, used to power|can be powered (?:via|through|using|from|with) (?:the )?(?:micro[- ]?)?USB/i.test(n.text)) && !g.verifiedAbsences?.batteries && !g.requirements.some(r => r.kind === "battery"))
    found.push(g.sourceNotes?.some(n=>/(?:^|[.!] )(?:battery(?: type| pack)?|power supply|power source):/i.test(n.text)) ?
      "I haven’t confirmed whether you need to buy anything for power." : "Battery requirements are still unverified.");
  if (head && head !== "estimate" && !readyUsbHost(g)) {
    const toolsOpen = !g.verifiedAbsences?.tools && !g.requirements.some(r => r.kind === "tool");
    const assemblyOpen = !g.verifiedAbsences?.assemble && !g.requirements.some(r => r.key === "prep:assemble" && r.included === "yes");
    if (toolsOpen && assemblyOpen) found.push("Tools and assembly are still unverified.");
    else if (toolsOpen) found.push("Tools are still unverified.");
    else if (assemblyOpen) found.push("Assembly is still unverified.");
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
    if(!g.identified && g.visualIdentity?.candidates.length && g.question) return [g.question];
    if (!g.identified) return [`I couldn't identify gift ${g.number} from this photo.`, g.question ?? "What name or model is on the gift?"];
    return [`${gotIt(g)}${dup} I couldn't read its power or setup requirements from this photo.`, g.question ?? "A name, model number or clearer photo would help."];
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
  const r = g.requirements.find((q) => q.key === st.key);
  const what = r && (r.kind === "battery" || r.kind === "supply") && r.count !== null ? `${r.count} ${st.label}` : st.label;
  return `${what} (${st.detail})`;
};

export function listText(state: HouseholdState): string[] {
  if (state.gifts.length === 0) return ["No gifts yet. Send me a gift name or photo to start your list."];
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
    if (mine.length === 0 && explicitAbsences(g).length) lines.push(`${g.number}. ${g.name}: ${explicitAbsences(g).join(". ")}`);
    else if (mine.length === 0) lines.push(`${g.number}. ${g.name}: nothing found yet about what it needs`);
    else if (open.length === 0) lines.push(`${g.number}. ${g.name}: ${g.question ? "still to check. " + g.question : "ready."} ${ready.map((s) => statusText(g, s)).join("; ")}`);
    else lines.push(`${g.number}. ${g.name}: ${open.map((s) => statusText(g, s)).join("; ")}${ready.length ? `. Ready: ${ready.map((s) => statusText(g, s)).join("; ")}` : ""}`);
    if(g.publisherPage?.marketNote && !g.sourcePage)lines.push(g.publisherPage.marketNote);
    if (g.sourceNotes?.length) lines.push(...g.sourceNotes.map(n=>n.text));
    if (mine.length && explicitAbsences(g).length) lines.push(...explicitAbsences(g));
    if (g.optionalAccessories?.length) lines.push("Optional: " + g.optionalAccessories.join(", "));
  }
  return chunk(lines);
}

export function shopText(state: HouseholdState): string[] {
  if (state.gifts.length === 0) return ["Nothing to shop for yet. Send me a gift name or photo."];
  const r = computeReadiness(state);
  const lines: string[] = [];
  for (const l of r.shopping) {
    const name = l.kind === "battery" ? batteryLabel(l.name) : l.name;
    const unresolved = l.unresolvedGifts.length
      ? ` (at least; gift${l.unresolvedGifts.length === 1 ? "" : "s"} ${l.unresolvedGifts.join(", ")} still unknown)`
      : "";
    if (l.needed === 0 && l.inclusionOpen?.length === l.unresolvedGifts.length && l.inclusionOpen?.length) {
      const total = l.inclusionOpen.reduce((n,item)=>n+item.count,0);
      lines.push(`${name}: ${total} required for gift${l.unresolvedGifts.length===1?"":"s"} ${l.unresolvedGifts.join(", ")}. Inclusion is still open. You have ${l.owned}. ${l.owned >= total ? "Your drawer covers the full quantity." : "If you supply them all, pick up "+(total-l.owned)+" more."}`);
    } else if (l.needed === 0) {
      lines.push(`${name}: quantity not known yet for gift${l.unresolvedGifts.length === 1 ? "" : "s"} ${l.unresolvedGifts.join(", ")}`);
    } else {
      lines.push(
        `${name}: need ${l.needed}${l.estimated ? " (estimated)" : ""}, you have ${l.owned}, buy ${l.toBuy}${unresolved}`,
      );
    }
  }
  for (const st of r.statuses.filter(s => s.key === "power-choice")) lines.push(`Gift ${st.giftNumber}: ${st.label}; ${st.detail}.`);
  const missingTools = r.tools.filter((t) => !t.owned);
  if (missingTools.length) {
    lines.push(`Tools: ${missingTools.map((t) => `${t.name} (gift${t.giftNumbers.length === 1 ? "" : "s"} ${t.giftNumbers.join(", ")})`).join(", ")}`);
  }
  for(const gift of state.gifts){
    if(gift.editions?.common){
      const prefix=gift.editions.options.length===1 ? "Gift "+gift.number+": " : "Gift "+gift.number+", if yours is one of the listed editions: ";
      lines.push(prefix+gift.editions.common);
    }
  }
  const hostReady=state.gifts.filter(readyUsbHost);
  for(const g of hostReady)lines.push(g.name+" works as supplied with a compatible USB port.");
  const supplied:string[]=[];
  for(const gift of state.gifts) {
    const notes=(gift.sourceNotes??[]).filter(n=>n.url===gift.sourcePage?.url).map(n=>n.text);
    lines.push(...editionAccessoryAdvice(gift.name,notes));
    const names=[gift.name,...(gift.publisherPage?[gift.publisherPage.name]:[])];
    const manufacturerNotes=gift.sourcePage?.kind==="manufacturer" ? (gift.sourceNotes??[]).filter(n=>n.url===gift.sourcePage!.url || n.url===gift.publisherPage?.url) : [];
    const pack=suppliedBatteryNote(notes);
    if(pack)lines.push(gift.name+" comes with "+pack.replace(/^One /,"one ")+".");
    for(const port of connectionGuidance(notes))lines.push(gift.name+" — "+port);
    for(const note of powerGuidance(names,manufacturerNotes.map(n=>n.text)))lines.push(gift.name+" — "+note);
    for(const note of notes.flatMap(n=>n.split(/(?<=[.!?])\s+/)).filter(n=>/^compatible (?:chargers?|adapters?|cables?|accessories): [^<>@?!]{1,125}\.$/i.test(n)))
      lines.push(gift.name+" — "+note);
    const gap=r.statuses.find(st=>st.giftNumber===gift.number && st.key==="research" && st.label==="Opening-day supplies");
    if(gap)lines.push(gift.name+" — "+gap.detail+".");
    const cells=gift.requirements.filter(row=>row.kind==="battery" && row.resolution==="confirmed" &&
      row.included==="yes" && row.count && row.sourceUrl && !row.demoReplacement && !notes.some(note=>/demo(?:nstration)? batter|demo cells/i.test(note)));
    if(cells.length) supplied.push(gift.name+" comes with "+cells.map(row=>row.count+" "+batteryLabel(row.name)).join(" and ")+".");
  }
  if(supplied.length && !lines.length) {
    const status=r.counts.unresolved ? "Other shopping details are still unverified." : "Nothing to buy right now based on what I know.";
    return chunk([...supplied,status]);
  }
  lines.push(...supplied);
  if (lines.length === 0 && r.counts.unresolved) return ["I haven't confirmed a purchase yet. Text LIST to see which gifts still need checking."];
  if (lines.length === 0) return ["Nothing to buy right now based on what I know. Text LIST to see your gifts."];
  if (r.counts.unresolved > 0 && (hostReady.length===0 || state.gifts.some(g=>!hostReady.includes(g) && (g.question || r.statuses.some(s=>s.giftNumber===g.number && s.state==="unresolved"))))) lines.push("Some items are still unresolved; text LIST to see them.");
  return chunk(lines);
}

/** A forwardable snapshot. Compute the confirmed minimum with the same inventory allocation as SHOP.
 * Filtering before allocation prevents an estimated requirement on an earlier gift from using up stock. */
export function storeText(state: HouseholdState, boardOpen: boolean): string[] {
  if (!state.gifts.length) return ["Send a gift name or photo first. I'll work out what to pick up."];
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
  const { shopping, tools, statuses } = computeReadiness({ ...state, gifts });
  const lines = ["Christmas store list"];
  for (const item of shopping) {
    if (item.toBuy > 0) lines.push(`Pick up ${item.toBuy} × ${item.kind === "battery" ? batteryLabel(item.name) : item.name}`);
  }
  for (const st of statuses.filter(s => s.key === "power-choice")) lines.push(`Gift ${st.giftNumber}: ${st.label}; ${st.detail}.`);
  if (lines.length === 1) lines.push("Nothing confirmed to buy.");
  for (const tool of tools) {
    if (!tool.owned) lines.push(`Find or borrow: ${tool.name}`);
  }
  for (const label of verify) lines.push(`Verify before buying: ${label}`);
  if (state.gifts.some((g) => !g.identified || g.question || g.lookup === "pending" || !g.requirements.length)) {
    lines.push("Some gift details are still open.");
  }
  // A partial shopping note could send someone home short. Ask the owner to use the full board.
  const parts = chunk(lines, Number.MAX_SAFE_INTEGER);
  if (parts.length <= MAX_MESSAGES) return parts;
  return [boardOpen ? "Your list is too long for a short shopping note. Text BOARD and open Shopping List to see every item. Keep that private link in this chat." : "Your list is too long for a short shopping note. Ask for SHOP to review the shopping quantities."];
}

export function tonightText(state: HouseholdState): string[] {
  if (state.gifts.length === 0) return ["Nothing planned yet. Send me a gift name or photo."];
  const t = computeTonight(state);
  const unresolvedResearch=new Set(computeReadiness(state).statuses.filter(s=>s.key==="research" && s.state==="unresolved").map(s=>s.giftNumber));
  const unchecked=state.gifts.filter(g=>g.researchIssue || g.lookup==="pending" || unresolvedResearch.has(g.number));
  const unresolved=unchecked.length ? "I’m still missing preparation details for "+unchecked.slice(0,3).map(g=>g.name).join(", ")+
    (unchecked.length>3?" and "+(unchecked.length-3)+" more":"")+"." : "";
  if (t.jobs.length === 0) return [unresolved ? "No confirmed jobs yet. "+unresolved : "Nothing to prepare tonight that I know of. Text LIST to see where each gift stands."];
  const lines = t.jobs.map((j) => `Gift ${j.giftNumber} ${j.giftName}: ${j.label}`);
  if(unresolved)lines.push(unresolved);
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
  return [`${gotIt(g)}${dup} I'm checking online for its power and setup requirements.`];
}

/** What the finding means for the household, in one plain sentence: the answer the parent actually wants. */
function outcomeLine(g: Gift, state: HouseholdState): string {
  const r = computeReadiness(state);
  const mine = r.statuses.filter((x) => x.giftNumber === g.number);
  const buy = mine.filter((x) => x.state === "needs_action" && x.shortfall > 0).map((x) => `${x.shortfall} ${x.label}`);
  const tools = mine.filter((x) => x.state === "needs_action" && x.shortfall === 0 && g.requirements.some(q => q.key === x.key && q.kind === "tool")).map((x) => x.label);
  const todo = g.requirements.filter((q) => q.kind === "prep" && q.included === "yes" && !q.done).map((q) => prepLabel(q));
  const open = mine.some((x) => x.state === "unresolved");
  const parts: string[] = [];
  if (buy.length) parts.push(`You need to buy ${buy.join(" and ")}. Text SHOP for the full list.`);
  if (tools.length) parts.push(`You'll need ${tools.join(" and ")}.`);
  if (todo.length) parts.push(`To do before Christmas: ${todo.join(", ")}. Text TONIGHT for your plan.`);
  const option = mine.find(x => x.key === "power-choice");
  if (option) parts.push(option.detail[0]!.toUpperCase() + option.detail.slice(1) + ".");
  if (parts.length) return parts.join(" ");
  if(readyUsbHost(g))return "With a compatible USB port, you can use it as supplied.";
  if (open) return g.question ?? NEXT;
  const gotBatteries = g.requirements.some((q) => q.kind === "battery" && q.included === "yes");
  return gotBatteries ? "The batteries come in the box. I haven't confirmed any other purchase for this gift." : "I haven't confirmed any further purchases or prep tasks for this gift.";
}

/** Reply once the lookup has been applied. Two messages: what was found (with the page), then what it means. */
export function lookupResult(g: Gift, state: HouseholdState, host: string, source: "manufacturer" | "listing" | "estimate", url?: string, document = false): string[] {
  const { found } = requirementParts(g, source);
  const via = document ? "the published manual" : source === "manufacturer" ? "the maker's site" : source === "listing" ? "a retailer listing" : "online sources";
  const head = source === "estimate" ? `${g.name}: online sources suggest this, but I couldn't confirm it on the page.` : `${g.name}, from ${via}:`;
  if(g.publisherPage && url === g.publisherPage.url.replace(/\/$/,"")+".js") url=g.publisherPage.url;
  const page = url && source !== "estimate" ? `\n${url}` : source === "estimate" ? "" : `\n(${host})`;
  if (g.optionalAccessories?.length) found.push("Optional: " + g.optionalAccessories.join(", "));
  const body = source === "estimate" ? [head, ...found].join("\n") : `${head}\n${found.join("\n")}${page}`;
  return [body, source === "estimate" ? (g.question ?? NEXT) : outcomeLine(g, state)];
}

export function combinedLookupResult(g: Gift, state: HouseholdState): string[] {
  const lines = [g.name, ...requirementParts(g).found];
  if (g.optionalAccessories?.length) lines.push("Optional: " + g.optionalAccessories.join(", "));
  const pages = [...(g.atUse ? [g.atUse.url] : []), ...(g.powerChoice ? [g.powerChoice.url] : []), ...(g.sourceNotes ?? []).map(n=>n.url), ...g.requirements.flatMap(r => r.sourceUrl ? [r.sourceUrl] : []), ...Object.values(g.verifiedAbsences ?? {}).map(row => row.url)];
  lines.push(...new Set(pages));
  return [...chunk(lines, 3), g.question ?? outcomeLine(g, state)];
}

export function lookupNothing(g: Gift): string[] {
  return [`I couldn't find battery or setup details online for gift ${g.number}. ${g.question ?? "I haven't assumed anything. You can ask me to try again."}`];
}

// ---- CHECK (sandbox verification against the maker's page) ----

function pageLabel(g: Gift): string {
  if (g.sourcePage?.document) return "the published manual";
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
  findings: VerifiedCheck["findings"];
  ids: VerifiedCheck["identifiers"];
  conflicts: string[];
  disagrees: string[];
}): string[] {
  const { changes, findings, ids, conflicts, disagrees } = result;
  const said = findings.map((r) => `${countedBatteries(r.type, r.count)} (${STATED[r.included]})`);
  const idText = ids?.item ? ` (item ${ids.item})` : "";
  const head = `Checked in an isolated sandbox: ${pageLabel(g)} for ${g.name}${idText} says ${said.join(" and ")}.`;
  const link = g.sourcePage ? `\n${g.sourcePage.url}` : "";
  const conflict = conflicts.length ? ` It also gives different counts for ${conflicts.join(" and ")}, so I left that part alone.` : "";
  const allSame = changes.every((c) => c.same);
  const kept = disagrees.length ? ` I kept your list as it was for ${disagrees.join(" and ")}. A model number or a second source can settle it before you buy.` : "";
  if (allSame && kept) return [`${head}${link}`, (kept + conflict).trim()];
  if (allSame && findings.some(f => f.included === "unknown")) return [`${head}${link}`, `The quantity agrees with the list. This document leaves battery inclusion open.${conflict}`];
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
