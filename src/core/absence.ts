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
    " (?:are |is )?not (?:needed|required)|" + subject + " required\\s*[:?]\\s*no)$", "i");
  const literal = quote.trim().replace(/[.!]$/, "");
  if (!pattern.test(literal)) return false;
  const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // In retailer tables tags become spaces. Only accept a complete sentence/field, never its truncated prefix.
  const located = new RegExp("(?:^|[.!?;\\n]\\s*|\\s{2,})" + escaped + "(?=[.!;\\n]|$)", "i");
  return located.test(page);
}
