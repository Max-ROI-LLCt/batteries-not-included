# Live judge demonstration (Batteries Not Included)

Updated 2026-12-13 (Package 008). Live service: https://batteries.kinganlogic.com/ . Line: +1 (415) 294-6420 (tap the START button on the page). Sponsor proof: `handoff/LUXOR-SPONSOR-PROOF.md`.
**CHECK is public (Worker 0.9.0)** after the owner's genuine phone-to-Luxor-to-phone run (session `01a27060-7472-7544-8ca4-68cacc173195`, 3 AA included, about 4 s receipt to result, 1.9 s of sandbox work): sections marked (CHECK) run live. Caps: 3 per chat per day, 20 per day overall. A judge who has used up the chat cap should be shown the recorded receipt instead.

## 90-second path (parent's view)
1. **Landing page** on a phone: one tap opens a text to START. Show the privacy card and the live public feed (`/api/turns`): five genuine, generic lines, no names or numbers.
2. **Text START**: welcome in 3 short messages (privacy, DELETE/STOP).
3. **Photo of a gift box** (the Brian box works): reply in ~2 s names the gift; "checking online" then the maker's page result, e.g. "3 AA batteries — included", with the exact page link, and one outcome sentence. The Linq main challenge: this is a stateful readiness plan, not Q&A.
4. **LIST / SHOP / TONIGHT / I have 12 AA / DONE charge**: same list everywhere; owned stock is never deducted twice. **BOARD**: the same list on a private page (tabs: Gifts, Shopping List, Tonight).
5. **(CHECK)** Text `CHECK` (the gift needs a maker page the service found; a photo of the Brian box does): "Checking gift 1 ... in an isolated sandbox", then about 5-15 s later "Checked in an isolated sandbox: the maker's page for ... says 3 AA batteries (included)" with the link and "That matches your list". Show the public feed line "Verified a gift against the maker's page in an isolated sandbox".
6. **Show the proof**: the three execution receipts in the sponsor-proof page (the last one is through the deployed AWS executor, with the CloudWatch line); `node scripts/luxor-exec-probe.mjs <URL>` shows the endpoint rejecting unsigned/forged/oversize requests; sponsor-proof page; re-run the two `curl` commands there to show the document hash equals the receipt's; the Luxor dashboard session list for the session id and its terminated state.

## What each sponsor sees
- **Linq** (main): one text away; photo in, plan out, in the same iMessage/RCS thread; contact card (name + brand image) shared once a day per chat; duplicate-safe replies; opt-out handling.
- **Luxor**: CHECK runs through a dedicated AWS Lambda executor (AWS_IAM function URL, SigV4 as a one-function invoker identity, HMAC second layer, reserved concurrency 2) that drives the official SDK; the Worker never trusts it blindly. An isolated VM parses the maker's document; the Worker re-verifies every quote; provenance (URL, SHA-256, session id) is recorded; the session is terminated and termination re-read; a hard daily cap of 20 sandboxes (3 per chat).
- **Shelled**: the Christmas Eve Board page is the owner's Shelled build (original preserved with hashes in `handoff/shelled/original/`), corrected against the real list data by Claude Code (diff and defect list in `handoff/shelled/INTEGRATION.md`) and live in production since Worker 0.10.0/0.10.1. Text `BOARD` for a private 7-day link; it shows the same list as `LIST`/`SHOP`/`TONIGHT`. Proof: `handoff/SHELLED-SPONSOR-PROOF.md`. Verified on a real Android phone (open, three tabs, sign out, link rotation); inventory edits and job ticking are verified only in browser tests, not on a phone.

## Web fallback (no phone needed)
The landing page has a real web test (`POST /api/brain`): upload a box photo or type LIST; it runs the same core, isolated from real chats, with per-visitor and global daily caps. Use it if messaging is unavailable.

## If something fails live
- Messaging delayed: show `/api/turns` (genuine recent activity) and the web test.
- CHECK says it couldn't finish: say so; that is the designed explicit failure (list unchanged). Show the recorded receipt in the proof doc.
- Do not claim anything the proof doc lists as unverified.
