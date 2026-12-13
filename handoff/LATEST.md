# Handoff — Execution Package 011: Christmas Eve Board released (Worker 0.10.0), phone acceptance pending

Date: 2026-12-13 · Commit: the one that adds this file (`git log -1 --format=%H -- handoff/LATEST.md`) · **Live: Worker 0.10.0, version `687347d2-44f5-4bde-b5ae-578e94b46a05`, `BOARD_ENABLED=1`.** Rollback target: `c912586e-865c-4352-a1ce-1cfcbd4a91f6` (0.9.0). Code commit deployed: `58001b86ab5b06d7789591bcaa2baef21a9ed7ff`.

## Status
- Deployed and verified from outside (details in SHIP-LOG): health/landing/privacy 200 with the BOARD text; every unauthenticated board path rejected (401/404/405); private headers and strict CSP; served `board.js` is byte-identical to the repaired Shelled integration source; messaging service, webhook (unsigned 401), contact card and CHECK configuration unchanged and healthy; executor probes 7/7 (after one transient first-run blip).
- **Not yet verified: anything that needs a real session, the owner's phone.** Production acceptance stays "pending" until the sequence below is done.
- Shelled provenance, hashes, diff, sponsor reference unchanged: `handoff/shelled/`, `handoff/SHELLED-SPONSOR-PROOF.md`.

## Phone acceptance sequence (owner's phone, your own chat with the service)
1. Text **HELP**. Expect two or three short messages; one starts "Want it on a bigger screen? Text BOARD…" and says the link works 7 days.
2. Text **BOARD**. Expect a "Your Christmas Eve board…" message with a `batteries.kinganlogic.com/b/…` link, then one saying it works 7 days and to keep it private. **Do not paste the link to me or anyone.**
3. Tap the link. You land on a clean `/board` address (no long code in the address bar). Check Gifts: your real gifts, each with a status word (Ready / Needs action / Still to check / Nothing found yet), where each requirement came from, and any question it is waiting on. The "N of M ready" line should equal what **LIST** says.
4. Shopping List: change "You have" for AA (for example to 4, then 12). It says Saved; then text **SHOP**: same numbers. Clear the box and leave it: nothing should be deleted. Tap a tool "I have this" and back.
5. Tonight: tick a job (if any); text **TONIGHT**: reflects it. Untick.
6. Text **I have 3 AA**, return to the page tab: it should refresh itself (or reload) and show 3.
7. Tap **Sign out**: the page empties at once. Reload the page address: "This link doesn't work" page.
8. Tap the original text link again: it should open the board again (the link stays valid for 7 days; sign-out only ends this browser session).
9. Text **BOARD** again: new link. Open the OLD link: it must now say "This link doesn't work". The new one works.
10. Look at the page with your thumb only: targets easy to hit, no sideways scrolling, text readable.
11. Optional (after 6:00 pm Central, when today's CHECK allowance resets): text **CHECK 1** to see CHECK still works end to end.
12. Optional, only if you are happy to lose the chat's data: text **STOP** (or DELETE): the board link must stop working. I would skip this on your own chat; it is covered by tests.
Tell me per step: worked / did not, and the exact words of anything odd. I will check server-side (content-free ops views) and then record the result, then Merry Shipmas version 3.

## Draft Merry Shipmas version 3 (NOT recorded; waits for the phone test)
Release description: "Christmas Eve Board is live. Text BOARD and get a private link (7 days, replaced when you text BOARD again, switched off by DELETE or STOP) to a page with your gifts and where each requirement came from, your combined shopping list with what you already own, and tonight's jobs. Tick things off or say what you own and text LIST or SHOP shows the same. The page design was built with Shelled; Claude Code corrected it against the real list data and tested it in a real browser on a phone-sized screen (attribution and diff in the repo). CHECK, caps, privacy and everything else are unchanged." Test: text BOARD to +1 415 294 6420 (or tap Start on https://batteries.kinganlogic.com/). Sponsor technical notes go only in the private sponsor field, never here.
Sponsor-proof reference for Shelled: `handoff/SHELLED-SPONSOR-PROOF.md` (add the deploy: Worker version above, commit `58001b86…`).

## Owner actions
1. Phone sequence above. 2. Then approve recording version 3 (I show the preview first). 3. From Wed 16 Dec 11:00 Central: two peer reviews, two received, one logged change; Luxor proof link and Shelled private feedback at submission (`/ms/submit`, never in the repo). 4. Carried forward: Linq sandbox-notice question, iPhone/iMessage photo test, outside users, optional `rm ~/.config/bni/invoker.json`. Final submission is yours; not made.
