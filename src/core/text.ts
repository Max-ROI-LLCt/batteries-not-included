// Text helpers. Box text and model output are untrusted data: it is cleaned before
// it is stored or echoed, and it is never interpreted as an instruction.

const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g;

/** Strip control/bidi characters and URLs, collapse whitespace, cap length. */
export function sanitizeText(input: unknown, maxLen: number): string {
  if (typeof input !== "string") return "";
  const cleaned = input
    .replace(CONTROL_RE, " ")
    .replace(URL_RE, "[link removed]")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen - 1).trimEnd() + "…" : cleaned;
}

/** Lowercase alphanumeric words. */
export function tokenize(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/set[\s-]+up/g, "setup")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

export function normalizeName(input: string): string {
  return tokenize(input).join(" ");
}

const BATTERY_ALIASES: Record<string, string> = {
  "double a": "AA",
  "triple a": "AAA",
  "aaaa": "AAAA",
  "nine volt": "9V",
  "button cell": "BUTTON CELL",
  "coin cell": "COIN CELL",
};

/** "aa batteries" / "AA" / "2 x AA" -> "AA"; "9 V" -> "9V"; unknown types pass through upper-cased. */
export function normalizeBatteryType(input: string): string {
  let s = input
    .toLowerCase()
    .replace(/\b(batteries|battery|cells?|alkaline|rechargeable|size)\b/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (BATTERY_ALIASES[s]) return BATTERY_ALIASES[s]!;
  s = s.replace(/^(\d+)\s+v$/, "$1v").replace(/\s+/g, "");
  return s.toUpperCase();
}

/**
 * Normalise a supply or tool name: lowercase words, naive singular on the LAST word only
 * ("microSD cards" -> "microsd card", but "Phillips screwdriver" keeps "phillips").
 */
export function normalizeItemName(input: string): string {
  const words = tokenize(input);
  const last = words.length - 1;
  return words
    .map((w, i) => (i === last && w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
    .join(" ");
}

/** Customer-facing battery label. "UNKNOWN" is an internal marker and must never reach a customer. */
export function batteryLabel(name: string): string {
  return name === "UNKNOWN" || name === "" ? "Batteries (size not shown)" : `${name} batteries`;
}
