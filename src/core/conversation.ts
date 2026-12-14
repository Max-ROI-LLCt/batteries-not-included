import { gtin14 } from "./gtin";
import { publisherLink } from "./publisher-link";
import { retailerListing } from "./listing";
import { supportedBattery } from "./battery-evidence";
import { sanitizeText, tokenize } from "./text";
import type { ConversationIntent, Gift, HouseholdState } from "./types";

/** Preserve an edition code supplied in ordinary prose without treating sizes or piece counts as editions. */
function productIdentity(name: string): { name: string; model?: string } {
  const numbered = name.match(/\s+(?:product|model|sku|item)(?: number| no\.)?\s*#?\s*(\d{3,6})$/i);
  if (numbered) return {name:name.slice(0,numbered.index).trim(), model:numbered[1]};
  const codes = new Set(name.match(/\b(?:[A-Z]{1,5}-?[A-Z]?\d{2,5}[A-Z]{0,3}|\d{2,3}-\d{4,6})\b/gi) ?? []);
  for (const code of codes) if (/^(?:CR|LR)\d+$/i.test(code)) codes.delete(code);
  return codes.size === 1 ? { name, model: [...codes][0]!.toUpperCase() } : { name };
}

/** Only send controlled facet names to product discovery, never the shopper's message. */
export function researchFacets(text: string): string[] {
  const facets: Array<[RegExp,string]> = [
    [/\b(?:buy|purchase|pick up) (?:anything|something|anything else)|\b(?:before (?:wrapping|gifting|opening)|opening day)\b/i,"opening-day supplies and preparation"],
    [/\b(?:power|charg(?:e|ing)|batter(?:y|ies)|adapter)\b/i,"power options and battery inclusion"],
    [/\b(?:tape|cartridge|refill|consumables?)\b/i,"included starter supplies and refills"],
    [/\b(?:connect(?:ion)?|pair(?:ing)?|plug|computer|cable|set ?up|get it (?:working|started)|use it)\b/i,"connections and first-use instructions"],
    [/\b(?:assembl(?:e|y)|tools?|screwdriver|install)\b/i,"installation and required tools"],
  ];
  return facets.filter(([pattern])=>pattern.test(text)).map(([,facet])=>facet);
}

export function referencedGift(state: HouseholdState, text: string): Gift | undefined {
  const num = text.match(/\b(?:gift|item)\s*#?(\d+)\b/i);
  if (num) return state.gifts.find(g => g.number === Number(num[1]));
  if (/\b(first|second|third|previous|last)\b/i.test(text)) {
    const gifts = state.gifts;
    if (/\bprevious\b/i.test(text)) return gifts.at(-2);
    if (/\bfirst\b/i.test(text)) return gifts[0];
    if (/\bsecond\b/i.test(text)) return gifts[1];
    if (/\bthird\b/i.test(text)) return gifts[2];
    return gifts.at(-1);
  }
  const words = tokenize(text);
  const named = state.gifts.filter(g => [...tokenize(g.name), ...(g.identifier ? tokenize(g.identifier) : [])]
    .some(w => w.length > 2 && !["the", "and", "for", "set", "with"].includes(w) && words.includes(w)));
  if (named.length) return named.length === 1 ? named[0] : undefined;
  return state.gifts.find(g => g.id === state.pending?.giftId) ?? state.gifts.find(g => g.id === state.focusGiftId) ?? state.gifts.at(-1);
}

/** Common requests are immediate. The provider can only propose research or a read of an existing gift. */
export function conversationIntent(state: HouseholdState, raw: string): ConversationIntent | undefined {
  const t = raw.trim().replace(/[’‘]/g, "'");
  const link = t.match(/https?:\/\/[^\s<>]+/i);
  const barcode=t.match(/^(?:add )?([a-z][a-z -]{1,25}) (?:upc|gtin|barcode)\s*[:#]?\s*(\d{8,14})[.!]?$/i);
  if(barcode) {
    const code=gtin14(barcode[2]);
    return code ? {kind:"product",name:barcode[1]!.trim()+" UPC "+barcode[2],model:code} : {kind:"clarify"};
  }
  if (link) {
    const clean=link[0].replace(/[),.!]+$/, "");
    const listing = retailerListing(clean) ?? publisherLink(clean);
    const ref = referencedGift(state, t.slice(0,link.index));
    if (listing && ref && !state.lastPhotoIssue && /\b(?:its (?:listing|link)|(?:link|listing) for (?:it|gift #?\d+)|here(?:'s| is) (?:the|that) (?:listing|link))\b/i.test(t))
      return {kind:"research",giftNumber:ref.number,listingUrl:listing.url};
    return listing ? { kind: "product", name: listing.name, listingUrl: listing.url } : { kind: "clarify" };
  }
  if (state.lastPhotoIssue) {
    const replacement = t.match(/(?:[?!.]|,\s*but)\s*(?:it(?:'s| is)|the (?:name|model) is) (?:an? |the )?([\w][\w ’'().-]{2,79})[.!]?$/i);
    if (replacement && !/\b(?:frustrating|broken|unclear|similar|unreadable|wrong|not working)\b|\d{7,}/i.test(replacement[1]!))
      return {kind:"product",...productIdentity(sanitizeText(replacement[1]!.replace(/[.!]+$/, ""),80))};
  }
  if (/\b(?:why|can't|cannot|couldn't|failed|wrong|problem|happened|trouble)\b.*\b(?:photo|picture|image)s?\b/i.test(t) ||
      state.lastPhotoIssue && /^(?:(?:please )?try again|why|what happened|that (?:didn't work|failed)|(?:that|this) is (?:frustrating|ridiculous)|why (?:did it fail|does this keep happening))[?.!]*$/i.test(t))
    return { kind: "photo_help" };
  const ref = referencedGift(state, t);
  if (ref?.powerChoice && /^i (?:already )?(have|own|don't have|do not have) (?:the |a |an? )?compatible (?:ac |power )?adapt[eo]r(?: for (?:it|this gift|gift #?\d+))?[.!]?$/i.test(t))
    return {kind:"adapter",giftNumber:ref.number,owned:! /don't|do not/i.test(t)};
  const suppliedModel = t.match(/^(?:the |its )?model(?: number)?(?: is|:)?\s+([a-z0-9-]{3,25})(?:[.!?]\s*(?:can you (?:check|search|look it up)(?: again)?[?!.]?)?)?$/i);
  if (suppliedModel && /\d/.test(suppliedModel[1]!) && !/^\d{7,}$/.test(suppliedModel[1]!)) {
    const model = suppliedModel[1]!;
    return { kind: "product", name: state.lastPhotoIssue ? model : ref?.name ?? model, model, correction: !!ref && !state.lastPhotoIssue, giftNumber: ref?.number };
  }
  const expanded=t.match(/^(?:it(?:'s| is)|the brand is) (?:the )?([a-z][\w -]{2,70})[.!]?$/i);
  if(ref?.identifier && expanded && ref.identifier.toLowerCase()===ref.name.toLowerCase() &&
     tokenize(expanded[1]!).join("").includes(tokenize(ref.identifier).join("")))
    return {kind:"product",name:expanded[1]!,model:ref.identifier,correction:true,giftNumber:ref.number};
  const count = t.match(/\b(?:uses|takes|needs|requires)\s+(\d{1,2})\s*(?:[x×]\s*)?(AAAA|AAA|AA|C|D|9V|CR\d{4})\b/i);
  const subject = count ? t.slice(0, count.index).trim().replace(/^(?:actually|correction)[,:]?\s*/i, "").replace(/\s+actually$/i, "") : "";
  const directSubject = /^(?:it|this|that|(?:gift|item)\s*#?\d+|(?:the |this |that )?gift)$/i.test(subject) ||
    !!(ref && subject && (subject.toLowerCase() === ref.name.toLowerCase() || subject.toLowerCase() === ref.identifier?.toLowerCase()));
  if (directSubject && ref && count && !/[?]/.test(t) && !/\b(maybe|think|guess|probably|might|does|if)\b/i.test(t) &&
      t.match(/\b(?:AAAA|AAA|AA|C|D|9V|CR\d{4})\b/gi)?.length === 1 && !/\b(remote|controller|compartment)\b/i.test(t)) {
    const included = /not included|sold separately/i.test(t) ? "no" : "yes";
    const battery = supportedBattery({ type: count[2]!, count: Number(count[1]), included, evidence: sanitizeText(t, 160), source: "user" });
    if (battery.count && battery.included !== "unknown") return { kind: "battery", giftNumber: ref.number, battery };
  }
  const noPackaging = /\b(?:don't|do not|didn't|no longer) have (?:the |a |its |any )?(?:box|packaging)|\b(?:without|no|lost|threw away) (?:the |a |its )?(?:box|packaging)|\b(?:box|packaging|wrapping) (?:is |was )?(?:already )?(?:missing|gone|discarded)\b/i.test(t);
  // A shopper may answer the identity question in the same message as a lookup request.
  if (ref && !ref.identified && state.pending?.giftId === ref.id) {
    const supplied = t.match(/(?:^|[?.!]\s+)(?:it(?:'s| is)|the (?:name|model) is) (?:the |an? )?([^?!]{3,85}?)[.!]?$/i);
    if (supplied && !/[@:/]|\d{7,}|\b(?:wrong|unclear|missing|included|batter(?:y|ies))\b/i.test(supplied[1]!)) {
      return { kind: "product", ...productIdentity(sanitizeText(supplied[1], 80)), giftNumber: ref.number, correction: true };
    }
  }
  const lookupName = t.match(/^(?:(?:can|could|would) you |please )?look up (?:the )?(.{3,80}?)[?.!]*$/i);
  if (lookupName && !/^(it|this|that|gift|item|my|first|second|previous)\b/i.test(lookupName[1]!) && !state.gifts.some(g => tokenize(g.name).some(w => w.length > 2 && lookupName[1]!.toLowerCase().includes(w)))) {
    return { kind: "product", ...productIdentity(sanitizeText(lookupName[1], 80)) };
  }
  const refersToSaved = ref && (/\b(?:it|its|this|that|(?:first|second|third|previous) gift|gift #?\d+)\b/i.test(t) ||
    [ref.name, ref.identifier].some(label => label && t.toLowerCase().includes(label.toLowerCase())));
  const asksRequirements = (refersToSaved || ref && state.gifts.length===1) && !/\b(?:why|how do you know|where did|are you sure)\b/i.test(t) && /^(?:does|do|how|what|which|can|are|is|will)\b/i.test(t) && researchFacets(t).length > 0;
  const researchFailed = /\b(?:why (?:did .{1,24} fail|(?:can.t|couldn.t|could not|cannot) you (?:find|verify|confirm|look))|(?:this|that)(?:(?: is| was|'s) (?:frustrating|unhelpful|useless)| (?:isn't|wasn't|is not|was not) helpful)|(?:that|this) (?:didn.t|doesn.t) help)\b/i.test(t);
  if (noPackaging || asksRequirements || researchFailed || /\b(?:look (?:it |(?:that|this)(?: one)? )?up|look up|research (?:it|again|the)|search again|(?:try|check|find|read) (?:the |its |a )?(?:manufacturer.s )?(?:manual|guide|instructions)|figure it out|try again|double.check|wrong (?:count|number)|(?:that's|that is) (?:wrong|incorrect))\b/i.test(t)) {
    if (state.lastPhotoIssue && (!ref || !/\b(?:gift|item)\s*#?\d+|\b(?:first|previous|second|third)\b/i.test(t) &&
        !tokenize(ref.name).some(w => w.length >= 4 && tokenize(t).includes(w)))) return { kind: "photo_help" };
    if (!ref) return { kind: "clarify" };
    return { kind: "research", giftNumber: ref.number, noPackaging, ...(researchFailed ? {explainRetry:true} : {}) };
  }
  if (/\b(?:why|how do you know|where did|are you sure|what(?:'s| is) (?:your|the) source)\b/i.test(t) && ref)
    return { kind: "explain", giftNumber: ref.number };
  const correction = t.match(/^(?:actually[, ]+|(?:no[, ]+)?(?:it(?:'s| is)|the model is) actually\s+)(?:it(?:'s| is)\s+)?(?:an?\s+)?(.{3,85})[.!]?$/i);
  if (correction && ref) return { kind: "product", ...productIdentity(sanitizeText(correction[1], 80)), correction: true, giftNumber: ref.number };
  const add = t.match(/^(?:add(?: a gift)?|(?:my |the )(?:gift|product|model)(?: number)? is|it(?:'s| is) (?:actually )?|i (?:bought|got|have) (?:an? )?)[ :]*(.{3,100})[.!]?$/i);
  // Recognizable noun phrases from a shopper can start discovery without consuming an intent call.
  const namedProduct = /^[\p{L}\d][\p{L}\d &’'().-]{2,79}$/u.test(t) && !/\b(?:my|you|i|we|what|which|why|do|does|is|are|can|have|need|missing|wrong|failed|thanks|please|help|batteries|included)\b/i.test(t) &&
    /^[A-Z0-9][\w’-]+\s/.test(t) && (/\b(?:board game|coding robot|air quality sensor|digital camera|activity set|starter kit|computer kit)\b/i.test(t) || !!productIdentity(t).model);
  const modelOnly = /^(?=[\w-]*\d)(?=[\w-]*[a-z]|\d+-\d+)[\w-]{4,25}$/i.test(t);
  if (add || modelOnly || namedProduct) {
    const name = sanitizeText((add?.[1] ?? t).replace(/^(?:an? |the )/i, ""), 80);
    if (/[@/]|:\/|\d{7,}/.test(name)) return { kind: "clarify" };
    return { kind: "product", ...productIdentity(name), ...(modelOnly ? { model: name } : {}), correction: !!ref && (modelOnly && state.pending?.giftId === ref.id || /^(?:the model|it(?:'s| is) actually)/i.test(t)), giftNumber: ref?.number };
  }
}
