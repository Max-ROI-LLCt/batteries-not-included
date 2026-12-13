#!/usr/bin/env node
// Branded iMessage contact card for the Linq line ("Name and Photo Sharing"). NOT RUN. Needs the owner's approval first
// because it changes the working line configuration. Dry run by default: prints exactly what would be sent and exits.
//
//   node scripts/contact-card.mjs                 # dry run, no network
//   LINQ_API_KEY=... node scripts/contact-card.mjs --apply   # owner types the key into their own terminal; never printed
//
// Docs: https://docs.linqapp.com/channel/imessage/guides/contact-cards/ (POST /v3/contact_card; error 2014 = card exists, use PATCH).
// After the card is active, set CONTACT_CARD_SHARE=1 in wrangler.jsonc and deploy: the Worker then offers it once a day per chat
// after our first reply (iMessage chats only; no effect on RCS/SMS).
const LINE = "+14152946420";
const body = { phone_number: LINE, first_name: "Batteries Not Included", image_url: "https://batteries.kinganlogic.com/brand/contact-card.png" };
const apply = process.argv.includes("--apply");
console.log(apply ? "APPLYING" : "DRY RUN (nothing sent)", JSON.stringify(body));
if (!apply) process.exit(0);
const key = process.env.LINQ_API_KEY;
if (!key) { console.error("LINQ_API_KEY is not set in this shell."); process.exit(2); }
const base = "https://api.linqapp.com/api/partner/v3/contact_card";
let r = await fetch(base, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) });
if (r.status === 409 || r.status === 400) {
  const t = await r.text();
  if (/2014/.test(t)) r = await fetch(base, { method: "PATCH", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  else { console.error(r.status, t.slice(0, 300)); process.exit(1); }
}
console.log("status", r.status);
const g = await fetch(`${base}?phone_number=${encodeURIComponent(LINE)}`, { headers: { authorization: `Bearer ${key}` } });
const j = await g.json().catch(() => null);
console.log("is_active:", JSON.stringify(j).match(/"is_active":\s*(true|false)/)?.[1] ?? "unknown");
