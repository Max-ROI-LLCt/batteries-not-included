# Handoff — Execution Package 012 complete; transition to Astra (Worker 0.10.1 accepted on a real phone)

For current production versions, deployed sources and event release, see the [live release index](https://batteries.kinganlogic.com/release-index.json).

Date: 2026-12-13 · Commit: the one that adds this file (`git log -1 --format=%H -- handoff/LATEST.md`) · **Live: Worker 0.10.1, version `731101a7-f48d-49d8-ae45-76b3d23b2e32`, `BOARD_ENABLED=1`.** Rollback target: `687347d2-44f5-4bde-b5ae-578e94b46a05` (0.10.0; board links cannot be opened on phones in that version) and before it `c912586e-865c-4352-a1ce-1cfcbd4a91f6` (0.9.0, no board). Code commit deployed: `4cf1e10ee5fd8f4bed2418f15ae52fb2b82dc5bd`.

## Status at the December 13 handoff
- **Package 012 accepted by the owner on a real Android phone (RCS), 2026-12-13 about 19:00Z:** the new BOARD link opens the authenticated board; all three tabs render against the owner's existing household; Sign out clears the private board; requesting another BOARD link invalidates the previous link and the replacement opens. `/ops/board` (content-free) agrees: link accepted and page ok with `sec_fetch_site: none`, then a rejection of the old link after rotation.
- **Evidence distinction (keep):** inventory edits and preparation completion were NOT exercised on the phone (the owner's gift has included batteries and no outstanding prep task). They are proven only by the fixture browser suite (Chromium, WebKit, Firefox) and the workerd + Durable Object browser phase.
- **Merry Shipmas version 3 recorded** 2026-12-13T19:05:43Z (Sun 13 Dec 13:05 Central) after the owner's approval: "Christmas Eve Board is live: text BOARD for a private 7-day page with your gifts, shopping list and tonight's jobs, built with Shelled. Links opened from a text message now work." `ms_next_step`: v3, 3 real users, 0 testers, gate 0/2, 0/2, 0/1 (opens Wed 16 Dec 11:00 Central), next step "Get feedback" (human, web). No sponsor feedback was sent with the version. **Final submission NOT made.**
- Production: Worker 0.10.1 (`731101a7-f48d-49d8-ae45-76b3d23b2e32`), `BOARD_ENABLED=1`, `CHECK_MODE=on`, health ok, rollback targets recorded. Shelled original, integration, diff and hashes unchanged.
- Tests at handoff: `npm run check` 462/462; browser acceptance 120/120; workerd e2e 54/54, 52/52, 61/61; smoke 26/26.
- **Phase change:** development moves to Codex GPT-6.2 Astra for an independent competitive review and improvement phase. Start with **`handoff/ASTRA-REENTRY.md`** (production state, workflows, security model, obligations, risks, first-hour checklist). No new development package was started by Claude Code.

## Open obligations (owner/Astra)
Peer-feedback gate from Wed 16 Dec 11:00 Central (2 given, 2 received, 1 logged change); proof links and private Shelled feedback at submission; owner's final submission by Sat 19 Dec 23:59 PT; outside-user acquisition; genuine iPhone/iMessage photo test; Linq sandbox-notice and lifetime questions; telemetry attribution (3 dashboard users vs 2 Linq pings from our side). Full list: `handoff/ASTRA-REENTRY.md` sections 8 to 10.
