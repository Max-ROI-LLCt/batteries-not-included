# Shelled brief: Christmas Eve Board (private page)

Status 2026-12-13: **backend built and tested, switched off** (`BOARD_ENABLED` is unset in production, so the text command BOARD answers "isn't open yet"). The page itself is the part the owner builds at app.shelled.ai; there is deliberately **no substitute UI** in this repo. When you hand over a Shelled share link or commit, it goes into `src/board/ui.ts` (`BOARD_HTML`, optional `BOARD_JS`), then `BOARD_ENABLED=1`.

## What the backend already does
- Text `BOARD` -> one private link `https://batteries.kinganlogic.com/b/<chat>.<secret>` (256-bit secret, only its SHA-256 is stored, 7-day expiry). Texting BOARD again issues a new link and turns the old one off; `DELETE` and `STOP` turn it off.
- Opening the link exchanges it for an `HttpOnly; Secure; SameSite=Strict` cookie (`__Host-bni_board`) and 303-redirects to `/board`, so the secret leaves the address bar. Every response is `no-store, private`, `Referrer-Policy: no-referrer`, `noindex`. Wrong/expired/rotated/deleted links all give the same 404 page.
- Revocation is checked on every request against the chat's stored hash, so it takes effect immediately.

## Contract the UI is built against (same-origin, cookie, JSON)
`GET /api/board` -> `200 { view, expiresAt }` or `401`.
```
view = {
  gifts:   [{ number, name, identifier|null, sourcePage:{url,host}|null, question|null,
              requirements:[{ key, kind:"battery|supply|tool|prep", label, count|null,
                              state:"ready|needs_action|unresolved", detail, source, resolution, done }] }],
  shopping:[{ kind, item, label, needed, owned, toBuy, estimated, unresolvedGifts:[n] }],
  tools:   [{ name, owned, giftNumbers:[n] }],
  tonight: { jobs:[{ giftNumber, giftName, job:"charge|setup|assemble", label, done }], openCount, estimatedMinutes },
  inventory: { "AA": 12 },
  counts:  { ready, needsAction, unresolved }
}
```
`POST /api/board/action` (needs `Origin` = the site, `Content-Type: application/json`, body <= 2 KB) returns `200 { ok, view }` or `400 invalid | 401 | 403 | 404 not_found | 409`. Actions are "set" operations, so a retried save never double-counts:
- `{ "type":"prep", "giftNumber":1, "job":"charge", "done":true }`
- `{ "type":"owned", "item":"AA", "qty":12 }` (0 removes)
- `{ "type":"tool", "name":"phillips screwdriver", "owned":true }`

`POST /api/board/signout` clears the cookie. Text `LIST`, `SHOP`, `TONIGHT` show exactly the same state.

## What the page must do (from CLAUDE.md)
Mobile first. Gifts with requirement source/status (`source`: user, manufacturer, photo_text, listing, estimate; show the maker/listing label and the `sourcePage` link), the combined shopping list with owned quantities, tonight's tasks with checkboxes. Loading, empty and all-done states. A failed save keeps the user's input and offers retry (re-send the same action). No third-party scripts, fonts or analytics, no link back that leaks the URL. CSP on `/board` allows only same-origin script, style (inline), `connect-src 'self'` and `data:` images.

## Prompt to paste into Shelled
"Build a mobile-first single-page 'Christmas Eve Board' for a parent. It reads JSON from GET /api/board (shape above) and writes with POST /api/board/action (shape above). Sections: Gifts (name, requirement rows with a status chip ready / needs action / to check and a small source label), Shopping list (item, need, you have [editable number], to buy), Tonight (checkbox per job; ticking posts a prep action; strike-through when done). States: loading skeleton, empty ('No gifts yet. Text a box photo'), all-done celebration, error with Retry that keeps the input. Plain HTML/CSS/JS, no external requests, accessible (labels, focus, 44 px targets). Brand: cream #faf5e9, red #b3261e, green #1d4d3a, gold #f1c35a; gift-box mark."

Private three-field feedback from Shelled stays out of this public repo.

## Import tooling (added in Package 006, no UI generated)
When you have the Shelled output (an export folder with `index.html` plus local css/js, or a single HTML file):
```
node scripts/board-import.mjs <folder|file.html> --source "<Shelled share link or commit>"          # validate only
node scripts/board-import.mjs <folder|file.html> --source "<...>" --write                              # regenerate src/board/ui.ts
```
It **refuses** (with the reason) anything that would break the board's privacy rules: external scripts, fonts, images, links or `@import`/`url()`; inline `onclick=` handlers (the CSP blocks them); iframes, `<base>`, form actions, meta refresh; `eval`/`Function`/`document.write`/dynamic import; WebSocket/EventSource/XHR/`sendBeacon`; localStorage/sessionStorage/IndexedDB and `document.cookie`; analytics libraries; module scripts; a page that never references `/api/board`; size over 200 KB HTML / 300 KB JS. It inlines local CSS, merges all scripts into one `/board.js`, and reports any `fetch` target it cannot verify statically. It does not design or edit the UI. After `--write`: `npm run check`, then (with your approval) `BOARD_ENABLED=1` in `wrangler.jsonc` and a deploy. Keep the three-field private feedback outside this repo.

Fixture used by the tests (`test/board/fixtures/sample`) is a stub labeled TEST FIXTURE, not the product UI.
