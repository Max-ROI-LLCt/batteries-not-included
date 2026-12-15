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

/** "3 AA batteries" / "2 AAA batteries"; "AA batteries" when the count is not known. */
export function countedBatteries(name: string, count: number | null): string {
  return count === null ? batteryLabel(name) : `${count} ${count === 1 ? batteryLabel(name).replace(/batteries$/, "battery") : batteryLabel(name)}`;
}

/** A page URL we are willing to show: https, no credentials, bounded, no fragment. Anything else -> null. */
export function safePageUrl(raw: unknown, testLoopback = false): { url: string; host: string; region: string | null } | null {
  if (typeof raw !== "string" || raw.length > 400 || /\s/.test(raw)) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (testLoopback && u.protocol === "http:" && u.hostname === "127.0.0.1" && !u.username && !u.password) { u.hash = ""; return { url: u.toString(), host: "127.0.0.1", region: null }; } // local test harness only
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  u.hash = "";
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  if (!host.includes(".") || !/^[a-z0-9.-]+$/.test(host)) return null;
  const url = u.toString();
  if (url.length > 400) return null;
  const loc = u.pathname.split("/").find((seg) => /^[a-z]{2}[-_][A-Za-z]{2}$/.test(seg));
  return { url, host, region: loc ? loc.slice(3).toUpperCase() : null };
}

// Permit a printed numeric edition suffix in a product token while keeping all
// other slashes visible to the existing URL and private-input checks.
export function maskModelSuffix(text:string):string {
  return text.replace(/\b([a-z]{1,6}-?\d{2,6}[a-z]{0,3})\/(\d{1,3})(?=$|[\s,.!?])/gi,"$1-$2");
}
