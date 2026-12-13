# Handoff — Execution Package 005b (first outside tester, Linq notices, Shelled/Luxor prep)

Date: 2026-12-13 · Commit: the one that adds this file (`git log -1 --format=%H -- handoff/LATEST.md`) · Worker 0.5.0, version `bb7b68d4-9ded-49b1-911f-1cdf16755759` · Evidence: `SHIP-LOG.md` (Package 005), `handoff/LINQ-SPONSOR-PROOF.md`.

## Status: LIVE
- Companion https://batteries.kinganlogic.com/ (200, mobile checked on iPhone 13 and Pixel 7 profiles), one-tap `sms:+14152946420?&body=START`, visible number +1 (415) 294-6420.
- Real Android RCS exchanges (owner): first reply 1.8 s (photo), lookup 2.3 s, final reply 4.4 s; stored requirement AA x3 included, source manufacturer, confirmed; 0 unsent replies.
- Replies now: "3 AA batteries — included", exact maker page link, one closing outcome sentence, no zero-minute estimates, LIST/SHOP/TONIGHT consistent. Shown live only via the web test with a synthetic image, not yet on a phone.
- Telemetry is ON with the dashboard contract (equivalence-tested against node createHmac); owner excluded. **No ping has been sent; the dashboard still shows 0 real users.**
- `/u.js` is on the landing page with `data-project="batteries-not-included"`; privacy page discloses it.
- Caps set: lookup 150/day, web photos 150/day (6 per visitor), vision 300/day, 60 inbound/hour/chat.
- `ADMIN_TOKEN` deleted; all `/admin/*` is 404.
- Merry Shipmas: **version 1 recorded**. Final submission NOT made.

## Evidence ceilings
Not verified: genuine iMessage, any outside user, telemetry counting end-to-end, v0.5.0 wording on a real phone, Linq sandbox expiry (Dec 20 dashboard vs Jan 1 event page; docs silent; ask Linq/owner in writing).

## Next bounded actions
1. **Owner**: on your phone text `DELETE` then `START` and re-send the Brian photo, to see the new v0.5.0 wording (I can't read logs now without a token; tell me what you see, or say "restore monitoring" and I'll provision a new admin token).
2. **Owner/family**: one genuine iMessage test from a family iPhone (START, photo, LIST), then invite real outside people (not peer builders/voters) to text START; the dashboard classifies them.
3. **Wed 16 Dec 09:00**: feedback gate (give 2, receive 2, log 1 change) via the MCP.
4. Then Shelled board (BOARD), Luxor CHECK, final submission check before Sat 19 Dec 23:59 PT.

---
## Update 2026-12-13 (Package 005b): Worker 0.5.1, version `0b5f650f-101d-4db3-bb8c-2c68bbd9eb5a`
- **First outside tester reached us over genuine iMessage.** Feedback recorded in SHIP-LOG: two Linq-originated messages (a "your Linq sandbox number" activation note and a promo link) confuse customers; our code sends neither. Likely source: Linq's `sandbox-welcome` subscription. Not suppressible by anything I could find or do without your approval. See `handoff/LINQ-SANDBOX-MESSAGES.md` (includes a message for Linq).
- **Gravity Rover photo: not an app defect on current evidence** (no photo event in our feed after the tester's START; upload bar in their screenshot), but unproven: I can't read old logs. Cloudflare dashboard > Workers > Logs, 02:40-03:10 UTC, filter `webhook_accepted` / `webhook_ignored` / `media_rejected`.
- **Telemetry:** Merry Shipmas shows 3 real users, 0 testers. I can attribute one (the tester); the rest may be web `/u.js` visits. Check the dashboard telemetry tab for the channel split.
- **Prepared, switched off:** contact card (`scripts/contact-card.mjs`, needs your OK), BOARD backend (`handoff/SHELLED-BRIEF.md`: build the page in Shelled, hand me the share link/commit), Luxor CHECK (`handoff/LUXOR-PLAN.md`: needs your Luxor workspace + key).
- **Welcome copy** now explains a Linq note that arrived first.

### Decisions needed from the owner
1. Approve contacting Linq with the drafted message (or approve me deleting the sandbox-welcome subscription / a production upgrade; both change the working line).
2. Approve creating the branded contact card (no documented cost).
3. Read the dashboard telemetry split and the Cloudflare logs window above (or approve a short-lived read-only diagnostic).
4. Build the board page in Shelled; create the Luxor workspace and enter `LUXOR_API_KEY` yourself.
