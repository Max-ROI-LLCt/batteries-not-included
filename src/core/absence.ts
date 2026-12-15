export const absenceLabels = {
  batteries: "No batteries required", tools: "No tools required", assemble: "No assembly required",
  charge: "No charging required", setup: "No app setup required",
} as const;
export type Absence = keyof typeof absenceLabels;
const subjects: Record<Absence, string> = { batteries: "batter(?:y|ies)", tools: "tools?", assemble: "assembly", charge: "charging", setup: "app(?: setup)?" };

/** Accept a complete, unqualified statement. Omitting a component qualifier from the quote must not change its meaning. */
export function confirmsAbsence(category: Absence, quote: string, page: string): boolean {
  const subject = subjects[category];
  const pattern = new RegExp("^(?:no " + subject + " (?:are |is )?(?:needed|required)|" + subject +
    " (?:are |is )?not (?:needed|required)|" + subject + " required\\s*[:?]\\s*(?:no|none))$", "i");
  const literal = quote.trim().replace(/[.!]$/, "");
  if (!pattern.test(literal)) return false;
  const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // In retailer tables tags become spaces. Only accept a complete sentence/field, never its truncated prefix.
  const field = category==="batteries" ? "(?:battery info:\\s*)?" : "";
  const located = new RegExp("(?:^|[.!?;\\n]\\s*|\\s{2,})" + field + escaped + "(?=[.!;\\n]|$)", "i");
  return located.test(page);
}

// Keep the entire assembly and power statement. A dash after a remote, spare
// component or optional accessory cannot establish that the whole kit is battery-free.
export function kitPowerStatement(name:string,page:string):string | undefined {
  if (!/\b(?:kit|robots?|vehicles?|machines?)\b/i.test(name)) return;
  const action = /(?:^|[.!?]\s+|\bProduct Description\s+)((?:Build|Assemble) (?:your own |unique |a |an |one |two |three |four |five |six |seven |eight |\d{1,2} )?(robots?|vehicles?|cars?|machines?) (?:that (?:are|is) )?powered (?:entirely )?by (?:the sun|solar energy|wind|the wind|water)\s*[—–]\s*(?:no batteries (?:required|needed)|batteries not (?:required|needed)))[!.](?=\s|$)/gi;
  for (const match of page.matchAll(action)) {
    const noun=match[2]!.toLowerCase().replace(/s$/,"");
    if (new RegExp("\\b"+noun+"s?\\b","i").test(name)) return match[1]!;
  }
}
