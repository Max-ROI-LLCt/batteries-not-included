// Deterministic command parsing. No model involved: commands must behave identically every time.

export type Command =
  | { type: "start" }
  | { type: "stop" }
  | { type: "delete" }
  | { type: "help" }
  | { type: "list" }
  | { type: "shop" }
  | { type: "store" }
  | { type: "invite" }
  | { type: "tonight" }
  | { type: "board" }
  | { type: "mirror"; on: boolean }
  | { type: "check"; arg: string }
  | { type: "done"; ref: string }
  | { type: "remove"; ref: string }
  | { type: "have"; qty: number; item: string; mode: "set" | "add" }
  | { type: "have_tool"; item: string }
  | { type: "unknown" };

const MAX_QTY = 10000;

function clean(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .trim()
    .replace(/[.!?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const STOP_WORDS = new Set(["stop", "stopall", "stop all", "unsubscribe", "cancel", "end", "quit", "optout", "opt out"]);

export function parseCommand(text: string): Command {
  const t = clean(text);
  if (!t) return { type: "unknown" };

  // Carrier-style opt-out keywords are matched exactly, never as part of a longer sentence.
  if (STOP_WORDS.has(t)) return { type: "stop" };
  if (t === "start" || t === "hi" || t === "hello" || t === "hey" || t === "unstop") return { type: "start" };
  if (["delete", "delete my data", "delete everything", "delete all", "erase my data", "erase everything", "forget me"].includes(t)) {
    return { type: "delete" };
  }
  if (t === "help" || t === "?" || t === "commands") return { type: "help" };
  if (["invite", "invite a friend", "invite another parent", "share this service"].includes(t)) return { type: "invite" };
  // Conversational wrappers only apply to read-only list requests.
  const request = t.replace(/^(?:please |(?:can|could) you )/, "").replace(/,? please$/, "");
  if (["store list", "share list", "share shopping list", "share my shopping list", "send me the store list", "what should i pick up", "what's left to buy", "what do we still need to buy", "i'm at the store"].includes(request)) {
    return { type: "store" };
  }
  if (["list", "my list", "show list", "show my list", "gifts", "my gifts", "what do i need", "are my gifts ready", "status", "check list"].includes(request)) {
    return { type: "list" };
  }
  if (["shop", "shopping", "shopping list", "show my shopping list", "what to buy", "what do i need to buy", "what should i buy", "what do i need to get"].includes(request)) {
    return { type: "shop" };
  }
  if (["tonight", "tonight's list", "tonights list", "what to do tonight", "to do tonight", "what do i do tonight", "what should i do tonight", "tonight's tasks"].includes(request)) {
    return { type: "tonight" };
  }
  if (t === "mirror off" || t === "mirror out" || t === "hide my activity") return { type: "mirror", on: false };
  if (t === "mirror on" || t === "mirror in" || t === "show my activity") return { type: "mirror", on: true };
  if (t === "board" || t === "christmas eve board" || t === "my board") return { type: "board" };
  if (t === "check" || t.startsWith("check ")) return { type: "check", arg: t.slice(5).trim() };

  let m: RegExpMatchArray | null;

  if ((m = t.match(/^(?:done|finished|completed|did|i(?: have)? (?:finished|done|completed|did))\s+(.+)$/))) {
    return { type: "done", ref: m[1]! };
  }
  if ((m = t.match(/^(?:remove|delete|drop|cancel)\s+(.+)$/))) {
    return { type: "remove", ref: m[1]! };
  }

  // A count stated as an inventory fact is a set. Questions and tentative counts cannot mutate it.
  if(text.includes("?"))return {type:"unknown"};
  const counts=["zero","one","two","three","four","five","six","seven","eight","nine","ten","eleven","twelve"];
  const owned=t.match(/^(?:have|(?:i|we) (?:already )?(?:have|own)) (\d{1,5}|[a-z]+) (aaaa|aaa|aa|c|d|9v|cr\d{4})(?: (?:batter(?:y|ies)|cells?))?$/);
  if(owned && !(t.startsWith("i ") && /^\d+$/.test(owned[1]!))){
    const count=/^\d+$/.test(owned[1]!) ? Number(owned[1]) : counts.indexOf(owned[1]!);
    if(count>=0)return qty(String(count),owned[2]!,"set");
  }
  // Inventory: "I have 12 AA", "I have 12 AA batteries", "got 4 more AAA", "I bought 4 AA".
  if ((m = t.match(/^i(?:'ve| have)?\s*(?:already\s+)?(?:have|got|own)\s+(\d{1,5})\s+(?:x\s+)?(.+)$/))) {
    return qty(m[1]!, m[2]!, "set");
  }
  if ((m = t.match(/^i\s*(?:just\s+)?(?:bought|picked up|grabbed|got)\s+(\d{1,5})\s+(?:more\s+)?(?:x\s+)?(.+)$/))) {
    return qty(m[1]!, m[2]!, "add");
  }
  if ((m = t.match(/^i(?:'ve| have)?\s*(?:already\s+)?(?:have|got|own)\s+(?:a|an|the|my)\s+(.+)$/))) {
    return { type: "have_tool", item: m[1]! };
  }
  if ((m = t.match(/^i(?:'ve| have)?\s*(?:have|got|own)\s+no\s+(.+)$/)) || (m = t.match(/^i\s+(?:don't|do not) have any\s+(.+)$/))) {
    return qty("0", m[1]!, "set");
  }
  return { type: "unknown" };
}

function qty(n: string, item: string, mode: "set" | "add"): Command {
  const q = Number.parseInt(n, 10);
  let cleaned = item.replace(/\b(?:of|in total|total|already)\b/g, " ").replace(/\s+/g, " ").trim();
  // "I got 4 more AAA" adds to what is owned; it does not replace it.
  if (/^more\b/.test(cleaned)) {
    mode = "add";
    cleaned = cleaned.replace(/^more\s*/, "").trim();
  }
  if (!Number.isFinite(q) || q > MAX_QTY || !cleaned) return { type: "unknown" };
  return { type: "have", qty: q, item: cleaned, mode };
}
