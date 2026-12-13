# Linq sandbox notices seen by the first outside tester (investigation)

Date 2026-12-13. Evidence level: reported by the owner from the tester's screenshots; I have not seen the messages themselves.

## What our service does and does not send
Every outbound message from this Worker comes from the readiness core (`src/core/render.ts`, `engine.ts`) through one function. There is no code path that sends an activation notice, a "sandbox number" message or a promotional link. So both messages came from Linq's side.

## Likely source (strong, not proven)
The line carries Linq's own subscription `chat.created -> https://webhook.linqapp.com/sandbox-welcome` (found read-only in Package 003, preserved on the owner's instruction). A new chat on a sandbox line triggers it. The wording described by the owner ("your Linq sandbox number") matches a welcome sent by that handler. I could not read the handler's output.

## Is it mandatory? Can it be suppressed?
- Linq's public docs (`llms.txt`, `llms-full.txt`, 3.3 MB, searched for sandbox, welcome, activation, branding, promotional) say nothing about these messages or a setting to change them. They describe the sandbox only as: recipients must message first (error 2008), a daily cap and a per-minute cap, and "request production access" through the sandbox sign-up page.
- Nothing in the Merry Shipmas MCP rules/dates mentions a sponsor entitlement that changes sandbox messaging. I found no documented sponsor option.
- Paths, none taken: (a) ask Linq (sponsor contact) whether the event line can drop the sandbox welcome or be moved to a production number; (b) delete or disable subscription `eb560740-6804-4775-91fa-62b7a033ff0d` through the API: it is Linq's own configuration on the working line and its effect on the sandbox entitlement is unknown; (c) production upgrade: possible cost and contract change. All three need owner approval.

## Mitigation shipped (copy only, reversible)
The START welcome now begins "Hi! If you got a note from Linq (our text-message provider) first, that is their automatic notice, not me." (`PROVIDER_NOTICE=1`; remove the var when the line is no longer a test line.)

## Suggested message to Linq (owner to send)
"Our Merry Shipmas line +14152946420 is a sandbox line. New customers receive a Linq activation message ('your Linq sandbox number') and a Linq promotional link before our first reply, which confuses non-developers. Can the sandbox welcome be switched off or customised for event lines, or can the line be moved to production for the event at no cost? Also, the dashboard says the sandbox expires Dec 20 but the event page says Jan 1: which is right?"

## Branded contact card (iMessage "Name and Photo Sharing")
Documented: `POST /v3/contact_card` (name, optional image URL) once per number, then `POST /v3/chats/{id}/share_contact_card` after our first outbound message, at most once a day; iMessage chats only (no effect on RCS/SMS). It would replace "+1 (415) 294-6420" with "Batteries Not Included" and the gift mark on the tester's phone. Cost: none documented. It does not remove Linq's own sandbox messages.
Prepared, not run: `scripts/contact-card.mjs` (dry run by default; `--apply` needs the owner's key typed in their own terminal), public brand image `/brand/contact-card.png`, Worker code that shares the card once per day per chat behind `CONTACT_CARD_SHARE=1` (unset). Needs approval because creating the card changes the line's configuration.

## Evidence added 2026-12-13 (Package 006, read-only Linq GETs via our own Worker; no content, handles or ids read)
For the tester's chat, Linq's own record shows 1 inbound message (text START, no media parts) and 5 outbound messages, all `delivered`, created 02:43:45Z. Our START welcome is 3 messages, so the extra outbound items (one more text, one message with no text/media parts at 02:43:49) are consistent with Linq-originated notices, but their origin is inference, not proof. The subscription `eb560740-...` (`chat.created` -> `webhook.linqapp.com/sandbox-welcome`) is untouched. Nothing here was changed; the owner is discussing the notices, the promo link and the Dec 20 / Jan 1 expiry with Linq directly.
