# Christmas Eve Board: what Shelled built, and what Claude Code changed

Package 010, 2026-12-13. This file separates the two contributions so nobody has to guess which is which.

## Provenance
- **Shelled AI (genuine, owner-driven development at app.shelled.ai)** built the design, the three views and the interaction model: warm cream/evergreen/red/gold Christmas palette, masthead with readiness line, Gifts / Shopping List / Tonight tabs, gift cards with status badges, the shopping table with owned-quantity inputs, tool toggles, task rows with a completion message, retry button, same-origin API calls.
- The three files are preserved byte for byte in **`handoff/shelled/original/`** (hashes in `SHA256SUMS`). They were supplied as `shelled-board-original.zip`, which the owner reconstructed by copying from Shelled's "Files" view. It is **not a native Shelled export** and has **not been verified byte for byte against Shelled's remote workspace** (see `original/SOURCE.md`).
- Shelled's own browser verification failed repeatedly, GitHub OAuth failed on a redirect-URI mismatch and cloud runs kept entering checkpoint recovery, so the owner stopped retrying there and authorised narrow repairs here instead.
- **Claude Code** made the corrections below in **`handoff/shelled/integration/`** (a separate working copy). The exact line-level difference is `handoff/shelled/original-to-integration.patch` (`git diff --no-index`).
- No new frontend was generated: the same three files, same class names, same layout, same copy tone, same palette (one colour darkened for contrast).

## Hashes (sha256)
| File | Shelled original | Integration (repaired) |
|---|---|---|
| `index.html` | `b8c04a60c012df6fed0f6c7917dda689801327e1476cd31c04484bb93a41fc37` | `8c1fe7188b8aab2eb9efe3c344d6e0a90056901721ba51bd0639b3a2df968d20` |
| `board.css` | `3afe8079be1d78dde1c68263e01efa082cb7ed9332fe70347b20ac6b61f38be5` | `976e602aa599cfe71ea4e3320bafc36aa46bf2fdf1a852d194438955e1ad9d97` |
| `board.js` | `4bcf3a4366276f4e9013de1622b2068c19ef37495b6c594d42121555ee5f72ae` | `e5dc9539186b53feb679bf98c6749992a76fb65aa1bc9d808a4d9f17477ed878` |

The original hashes are enforced by `test/board/shelled.test.ts`. The generated `src/board/ui.ts` is checked against the integration source on every test run (its own hash is in `handoff/LATEST.md`).

## Defects found in the Shelled original, and the repair
The original was written against a guessed API. Compared with the real backend (`src/core/board.ts`, `src/worker/board.ts`):

| # | Defect in original | Effect | Repair |
|---|---|---|---|
| 1 | Read `view.inventory` as an array / `view.supplies` for shopping | Shopping list empty or wrong | Uses `view.shopping` (authoritative `needed`, `owned`, `toBuy`, `estimated`); `view.inventory` is an object, used only for owned supplies not on the list |
| 2 | Read `view.tasks` and per-task `minutes` | Tonight always empty; minutes invented | Uses `view.tonight.jobs`, `openCount`, `estimatedMinutes` (shown as "an estimate") |
| 3 | Read `req.status`, `req.remaining`, `req.unresolved` | Every requirement looked fine | Uses `req.state` (`ready`/`needs_action`/`unresolved`), `req.source`, `req.resolution`, `req.detail`, with a text state word so colour is not the only cue |
| 4 | `giftReady()` defaulted to "ready" when fields were absent, and "N of M" was computed from that | **Showed every gift as ready** (the acceptance run reproduces this on the original: all four gifts "Ready") | A gift is ready only if it has at least one requirement and all are `ready`: the same rule as text `LIST`. Gifts with nothing found read "Nothing found yet" |
| 5 | Used `gift.productId`, `gift.recipient`, `gift.sourceUrl`; ignored `identifier`, `sourcePage`, `question` | Missing identifier, source link and the pending question | Uses `gift.identifier`, `gift.sourcePage` (link only for `https:` URLs, created in script, `rel="noopener noreferrer"`), and shows `gift.question` prominently |
| 6 | Shopping uncertainty ignored | An unresolved AAA need looked like "nothing to buy" | Shows `unresolvedGifts` ("Gift 3 still unknown"), "at least N" / "none so far" for rows with unresolved gifts, and an empty list with unresolved gifts says "Nothing confirmed to buy yet", never "nothing needed" |
| 7 | Blank owned input was coerced to 0 | Clearing a field silently **deleted** the owned entry | Input must be a whole number 0 to 10000; anything else is not sent, stays on screen, with a message |
| 8 | `<label>` not associated with the prep checkbox; 24 px target | Label tap did nothing, small target | The whole row is the `<label>` (at least 48 px tall) around a 28 px checkbox |
| 9 | Completion message also shown when there were no jobs, and when gifts were unresolved | False reassurance | Only when jobs exist and all are done; mentions unresolved gifts instead of claiming everything is ready |
| 10 | Wordmark `<a href="/">` | Refused by the board privacy validator (no static links) | Plain `<span>`; the original source is therefore refused by `board-import`, which is why the copy exists |
| 11 | "Sequence counter" that discarded older responses | Not serialization: requests still overlapped; fast edits could be reverted or lost | Single promise-chain queue: one write in flight, applied in the order the user acted; re-render only when the queue drains, keeping focus and typed values |
| 12 | Failed save: control disabled, Retry per request | Typed value lost on re-render | Failed values are remembered and re-applied after every render (`aria-invalid`, red outline); **one Retry re-sends the same set actions** (idempotent, so no double count) |
| 13 | 404/409 from an action unhandled | Stuck board | 404 (job removed in the chat meanwhile): refresh with "changed in your chat"; 409 (opted out/unavailable): session ends |
| 14 | Sign-out cleared only the Gifts panel; in-flight requests could repaint data; expiry checked only while rendering | **Private data left in the DOM** after sign-out/expiry | `endSession()` clears all three panels, readiness and status, empties the queue, aborts requests and bumps a generation so late responses are dropped; any 401 from any call ends the session; a timer ends it at the link's expiry; returning to the tab refreshes only when idle and signed in |
| 15 | No keyboard model for tabs | Arrow keys did nothing | WAI-ARIA tabs: roving tabindex, Left/Right (wrapping), Home, End; panels focusable |
| 16 | Focus ring `--gold` on cream (about 1.6:1); muted text 4.0:1 on the masthead; every status in red | Hard to see focus; "Saved" looked like an error | Ring is 3 px evergreen (9.5:1) with white halo; muted colour `#68776d` to `#5a695f` (4.97:1 on the masthead, 5.7:1 on paper); success green, errors red |
| 17 | Mobile CSS hid the "Needed" column below 520 px | A key number vanished on phones | "needs N" is printed inside the item cell on mobile; desktop keeps the column; no horizontal scroll at 320 px |
| 18 | `aria-live` on the readiness block and on the tab bar `nav` with `role=tablist` | Noisy announcements, invalid role use | Live region only for `#status`; `div role=tablist` |
| 19 | No `noscript`, no `referrer`/`robots` meta, load error without retry | Silent blank page | Added; load failure offers "Try again" |
| 20 | `api()` used a non-literal fetch target | The validator could only emit notes | Three literal `fetch('/api/board')`, `fetch('/api/board/action', …)`, `fetch('/api/board/signout', …)` calls |

**Unchanged on purpose:** authentication (cookie session, same-origin POST, `no-store`, CSP, `no-referrer`), no browser storage, no external dependency, no analytics, no fabricated data. The page never sees the capability token (the server swaps it for an HttpOnly cookie before the page loads).

## How it was tested (labelled)
- **Fixture, real code, real Chromium 143:** `node scripts/board-acceptance.mjs` (80 checks). It bundles the real Worker board routes, real `boardView`/`applyBoardAction` and the generated UI, serves them locally with an invented four-gift household built by the real core, and injects faults (failed saves, delays, expiry, revocation). Scenarios: populated Gifts/Shopping/Tonight; AA 2 → 4 → 12; tool ownership; prep completion; unresolved AAA; failed save + retry (one apply, not two); concurrent edits (never more than one write in flight, order preserved, no stale revert); empty state; expired and revoked sessions; sign out including in-flight write and refresh; source link safety; 320 px layout (no overflow, 44 px targets); keyboard navigation; zero console, CSP or external-request events.
- **Real workerd + Durable Object, real Chromium:** `E2E_BROWSER=1 node scripts/e2e-local.mjs` adds a browser phase to the existing board scenario (the page shows the real household, an edit on the page is what text `SHOP` reports, sign out clears the page).
- **Mutation check:** the same acceptance script run against the unrepaired Shelled files fails at once (all four gifts reported "Ready", then no gift cards/links), so the suite does distinguish them.
- **Unit:** `test/board/shelled.test.ts` guards that the original never changes, is refused by the validator, that the integration copy passes with zero notes, that `src/board/ui.ts` equals the validated integration output, and that `BOARD_ENABLED` is not in `wrangler.jsonc`.
- **Not proven:** anything on the deployed Worker, a real phone, real iOS Safari or Android Chrome rendering, screen-reader behaviour with real assistive technology, or a household that is not a fixture. Those need the deployment below.

## Package 012 addendum (server side, not the Shelled files)
The Shelled page was not at fault in the 0.10.0 phone failure: the session cookie (`SameSite=Strict`) was dropped on the redirect after a link tap from another app. Fixed in the Worker (`SameSite=Lax`); the original, integration files and hashes above are unchanged. Browser acceptance now includes an externally initiated tap in Chromium (desktop and mobile), WebKit and Firefox.

## Remaining known limits
- Sign-out ends the browser session and clears the cookie; the capability link itself stays valid until it expires (7 days), is rotated by texting `BOARD` again, or is revoked by `DELETE`/`STOP`. This is the existing backend design (a bookmarked link keeps working until then), and the owner should know it.
- Contrast was computed for the palette pairs used, not audited with a screen reader.
- The page cannot add gifts or requirements; that stays in the text conversation (by design).
