# Shelled sponsor proof reference (Christmas Eve Board)

Prepared 2026-12-13 (Package 010); updated Package 011. **Evidence ceiling: repository evidence of Shelled-built work and its integration, plus a deployment (Worker 0.10.1, version `731101a7-f48d-49d8-ae45-76b3d23b2e32`, code commit `4cf1e10ee5fd8f4bed2418f15ae52fb2b82dc5bd`, 2026-12-13T18:53Z; 0.10.0 had a cookie defect that stopped links opened from a text message, found on the owner's phone and repaired) whose served `/board.js` is byte-identical to the integration source (sha256 `e5dc9539…ed878`). The authenticated page on a real phone is verified only after the owner's phone acceptance (see SHIP-LOG).**

## What is claimed, and what is not
- The Christmas Eve Board's design, three views and interaction model were **built by the owner in Shelled AI (app.shelled.ai)**. The preserved Shelled output is in `handoff/shelled/original/` (hashes in `SHA256SUMS`, provenance and limits in `SOURCE.md`).
- It is **not** a native Shelled export and was **not** verified byte for byte against Shelled's remote workspace: the owner reconstructed the three files by copying them from Shelled's Files view, after Shelled's browser verification, GitHub OAuth (redirect-URI mismatch) and cloud runs failed repeatedly.
- Claude Code then made narrow compatibility, correctness, accessibility and privacy repairs in `handoff/shelled/integration/` so the page matches the real backend. The exact difference is `handoff/shelled/original-to-integration.patch`; each defect and repair is listed in `handoff/shelled/INTEGRATION.md`. No replacement frontend was generated.
- No Shelled share link or Shelled-hosted deployment exists (GitHub OAuth failed); the proof is this repository: the preserved original, the attributed integration, and the generated `src/board/ui.ts` whose header names Shelled AI as the source.

## Where the proof lives (commit for this package: `git log -1 --format=%H -- handoff/SHELLED-SPONSOR-PROOF.md`)
| What | Path |
|---|---|
| Shelled original, unchanged | `handoff/shelled/original/` |
| Integration copy (Shelled design + corrections) | `handoff/shelled/integration/` |
| Diff original → integration | `handoff/shelled/original-to-integration.patch` |
| Defect list, repairs, test method | `handoff/shelled/INTEGRATION.md` |
| Generated page served by the Worker | `src/board/ui.ts` (checked against the integration source by `test/board/shelled.test.ts`) |
| Browser acceptance (fixture) | `scripts/board-acceptance.mjs`, screenshots in `handoff/shelled/acceptance/` |

Hashes (sha256): original index.html `b8c04a60…41fc37`, board.css `3afe8079…f38be5`, board.js `4bcf3a43…5f72ae`; integration index.html `8c1fe718…968d20`, board.css `976e602a…d97`, board.js `e5dc9539…ed878`; `src/board/ui.ts` `7023b019…c3d9`. Full values are in `handoff/shelled/INTEGRATION.md` and `original/SHA256SUMS`.

## Still to do by the owner (human steps; not in this repository)
- Tick "I built with Shelled" and enter the private three-field feedback in `/ms/submit` (opens Wed 16 Dec 11:00 Central). Keep notes outside the repo. Do not paste it here.
- Proof link to enter: the GitHub link to this file or to the commit that adds it, plus (after the owner approves the deployment) a note that `BOARD` works on the live service.
