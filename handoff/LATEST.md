# Handoff — Execution Package 010: Shelled board accepted, repaired, tested (not deployed)

Date: 2026-12-13 · Commit: the one that adds this file (`git log -1 --format=%H -- handoff/LATEST.md`) · Live Worker is still 0.9.0 (`c912586e-865c-4352-a1ce-1cfcbd4a91f6`, `CHECK_MODE=on`); **nothing deployed in this package; `BOARD_ENABLED` unset.**

## Status
- Shelled original preserved unchanged (`handoff/shelled/original/`, hashes + SOURCE.md; not a native export, not byte-verified against Shelled). It is refused by the validator as supplied.
- Integration copy repaired against the real backend (20 defects, `handoff/shelled/INTEGRATION.md`; patch `handoff/shelled/original-to-integration.patch`), validator ACCEPTED with 0 notes, imported into `src/board/ui.ts`.
- Tests (local/fixture, not production): `npm run check` 454/454; browser acceptance 80/80 (Chromium 143); workerd e2e 54/54, 52/52 (exec), 60/60 (`E2E_BROWSER=1`, real page on real workerd + Durable Object); smoke 26/26. The suite fails on the unrepaired original.
- Remaining defects/limits: none known in the board UI; not tested on real phones or with a screen reader; sign-out ends the browser session but the link stays valid until expiry (7 days), rotation (text BOARD) or DELETE/STOP.

## Hashes (sha256)
| | original | repaired |
|---|---|---|
| index.html | b8c04a60c012df6fed0f6c7917dda689801327e1476cd31c04484bb93a41fc37 | 8c1fe7188b8aab2eb9efe3c344d6e0a90056901721ba51bd0639b3a2df968d20 |
| board.css | 3afe8079be1d78dde1c68263e01efa082cb7ed9332fe70347b20ac6b61f38be5 | 976e602aa599cfe71ea4e3320bafc36aa46bf2fdf1a852d194438955e1ad9d97 |
| board.js | 4bcf3a4366276f4e9013de1622b2068c19ef37495b6c594d42121555ee5f72ae | e5dc9539186b53feb679bf98c6749992a76fb65aa1bc9d808a4d9f17477ed878 |
Generated `src/board/ui.ts`: `7023b01954e4fa40ad4bf37a05f9a83a6f6fae0ba779d13a9f2e682ac86fc3d9`.

## Sponsor proof reference
`handoff/SHELLED-SPONSOR-PROOF.md` (attribution, paths, hashes, honest ceiling). Private three-field feedback goes only in `/ms/submit`; it is not in the repo.

## ONE deployment action for the owner
Approve: **deploy Worker 0.10.0 with `BOARD_ENABLED=1`** (public var in `wrangler.jsonc`; no new secrets, `ID_SALT` already set; same Worker `batteries-not-included`, no DNS or route change). Then text **BOARD** to the service from your phone, open the link, and I verify the page against `LIST`/`SHOP`/`TONIGHT`, an edit round trip, rotation and sign-out, and record real evidence. Roll-back is removing the variable and redeploying.

## Carried forward (unchanged)
Linq sandbox-notice issue (`handoff/LINQ-SANDBOX-MESSAGES.md`); genuine iPhone/iMessage photo test and contact-card look; outside users (peer testers do not count); from Wed 16 Dec 11:00 Central the 2/2/1 peer-feedback gate and the Luxor proof link (`https://github.com/tlogandavis-crypto/batteries-not-included/blob/main/handoff/LUXOR-SPONSOR-PROOF.md`) at submission; Shelled feedback form; final submission is the owner's, not made.
