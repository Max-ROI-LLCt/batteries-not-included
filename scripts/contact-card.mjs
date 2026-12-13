#!/usr/bin/env node
// Branded iMessage contact card for the Linq line ("Name and Photo Sharing"). The owner approved creating it (2026-12-13).
//
//   node scripts/contact-card.mjs            # dry run: prints exactly what would be sent, no network
//   node scripts/contact-card.mjs --apply    # asks for LINQ_API_KEY with HIDDEN input (or reads it from the environment), then:
//                                            #   GET existing card -> POST create (or PATCH if one exists) -> GET to confirm is_active
//
// Run it in your own terminal: the key is never printed, written to disk or put in a URL. It is sent only to api.linqapp.com.
// Docs: https://docs.linqapp.com/channel/imessage/guides/contact-cards/  (error 2012 = no card yet, 2014 = card exists).
// After it prints is_active: true, tell Claude: the Worker already shares the card (once a day per iMessage chat, after our first
// reply) as soon as CONTACT_CARD_SHARE=1 is deployed. Sharing has no effect on RCS/SMS chats.
import readline from "node:readline";

const LINE = "+14152946420";
const BASE = "https://api.linqapp.com/api/partner/v3/contact_card";
const body = { phone_number: LINE, first_name: "Batteries Not Included", image_url: "https://batteries.kinganlogic.com/brand/contact-card.png" };
const apply = process.argv.includes("--apply");
console.log(apply ? "APPLY" : "DRY RUN (nothing is sent)", "card:", JSON.stringify(body));
if (!apply) process.exit(0);

async function readKey() {
  if (process.env.LINQ_API_KEY) return process.env.LINQ_API_KEY.trim();
  if (!process.stdin.isTTY) { console.error("No LINQ_API_KEY in the environment and no terminal for a hidden prompt. Run this in your own terminal."); process.exit(2); }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (s.includes("\n") || s.includes("Linq API key")) process.stdout.write(s); }; // mute echo of the typed key
  const key = await new Promise((res) => rl.question("Linq API key (input hidden): ", (a) => { rl.close(); res(a.trim()); }));
  process.stdout.write("\n");
  return key;
}
const key = await readKey();
if (!key) { console.error("Empty key."); process.exit(2); }
const H = { authorization: `Bearer ${key}`, "content-type": "application/json" };
const show = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return { raw: t.slice(0, 200) }; } };

const before = await fetch(`${BASE}?phone_number=${encodeURIComponent(LINE)}`, { headers: H });
const bj = await show(before);
const existing = Array.isArray(bj?.contact_cards) ? bj.contact_cards.filter((c) => c.phone_number === LINE) : [];
console.log("existing card for the line:", before.status, existing.length ? JSON.stringify(existing.map((c) => ({ first_name: c.first_name, is_active: c.is_active }))) : "none");

const r = await fetch(BASE, { method: existing.length ? "PATCH" : "POST", headers: H, body: JSON.stringify(body) });
const rj = await show(r);
console.log(existing.length ? "PATCH" : "POST", "->", r.status, r.ok ? "ok" : JSON.stringify(rj).slice(0, 300));
if (!r.ok) process.exit(1);

for (let i = 0; i < 6; i++) {
  await new Promise((s) => setTimeout(s, 2000));
  const g = await fetch(`${BASE}?phone_number=${encodeURIComponent(LINE)}`, { headers: H });
  const gj = await show(g);
  const c = (gj?.contact_cards ?? []).find((x) => x.phone_number === LINE);
  if (c?.is_active) { console.log("is_active: true  (first_name:", c.first_name + ")"); process.exit(0); }
}
console.log("Created, but not active yet. Run the script again in a minute, or check with Claude (the /ops/linq read-only view shows is_active).");
