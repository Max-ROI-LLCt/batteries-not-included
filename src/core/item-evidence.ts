// Both photo transcription and fetched text must describe the prerequisite being claimed.
import { tokenize } from "./text";
import type { OtherItemSpec, PrepJob } from "./types";

export const optionalAccessory = /\b(optional|if (?:desired|you wish)|sold separately for|expand(?:ed)? storage|memory expansion|to connect to|by using a micro USB|with or without)\b/i;
const negative = /\b(no (?:need|assembly|tools?)|not (?:needed|required|for charging)|does not require|do not (?:use|charge)|never (?:use|charge))\b/i;

export function namesItem(name: string, quote: string): boolean {
  const tokens = new Set(tokenize(quote));
  const item = tokenize(name);
  return item.length > 0 && item.every(word => tokens.has(word));
}

export function needsTool(name: string, quote: string): boolean {
  return namesItem(name, quote) && !optionalAccessory.test(quote) && !negative.test(quote) &&
    /\b(use|using|need(?:s|ed)?|requires?|required|unscrew|undo|loosen|tighten|open|remove|install)\b/i.test(quote);
}

export function supportedSupply(item: OtherItemSpec): OtherItemSpec | null {
  const quote = item.evidence;
  const exception = quote.match(/\beverything you need.{0,55}?\bexcept (?:for )?(?:(an?|one|the) )?([a-z][a-z -]*)/i);
  const excludedItem = exception && !optionalAccessory.test(quote) && !negative.test(quote) && tokenize(exception[2]!).join(" ") === tokenize(item.name).join(" ");
  if (excludedItem) return { ...item, count: item.count === 1 && /^(?:an?|one)$/i.test(exception[1] ?? "") ? 1 : null, included: "no" };
  if (!namesItem(item.name, quote) || optionalAccessory.test(quote) || negative.test(quote) ||
      !/\b(need(?:s|ed)?|required|requires|must|essential|supply)\b/i.test(quote)) return null;
  const absent = /not (?:included|supplied|provided)|sold separately/i.test(quote);
  const present = /\b(included|supplied|provided|comes with)\b/i.test(quote) && !absent;
  const count = item.count;
  const words = tokenize(quote).join(" ");
  const name = tokenize(item.name).join(" ");
  const counts = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
  const amounts = count === null ? [] : [String(count), counts[count], ...(count === 1 ? ["a", "an"] : [])].filter(Boolean);
  const counted = amounts.some(amount => (" " + words + " ").includes(" " + amount + " " + name + " "));
  return { ...item, count: counted ? count : null, included: item.included === "no" && absent ? "no" : item.included === "yes" && present ? "yes" : "unknown" };
}

export function firstUseFirmware(text:string):string | undefined {
  // A first-use imperative can create a preparation task. Updates in support
  // history, optional upgrades and conditional troubleshooting cannot.
  for(const line of text.split(/(?<=[.!?])\s+|[\r\n]+/)){
    const m=/^(?:please )?update (?:the firmware|to the latest firmware|your (?:device.s )?firmware) before (?:first|initial) use\b(?=\s+by\b|[.!]?$)/i.exec(line.trim());
    if(m && !/\b(?:if|unless|optional|except|only when)\b/i.test(line))return m[0];
  }
}
const action: Record<Exclude<PrepJob, "install">, RegExp> = {
  charge: /before (?:first )?use.{0,24}charg|charge (?:it|the|your|for|\d)|must (?:be )?charg/i,
  firmware: /update .{0,35}firmware before (?:first|initial) use/i,
  setup: /download|set.?up|create.{0,20}account|install.{0,25}app|app.{0,20}required/i,
  assemble: /assembl|put together/i
};
export function supportsPrep(job: Exclude<PrepJob, "install">, quote: string): boolean {
  return action[job].test(quote) && !optionalAccessory.test(quote) && !negative.test(quote);
}
