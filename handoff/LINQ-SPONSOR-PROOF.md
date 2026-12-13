# Linq sponsor proof — Batteries Not Included

Recorded 2026-12-13 (sanitized; no secrets, no personal numbers other than the intentionally public service line).

| Item | Value |
|---|---|
| Companion URL (public HTTPS, no login) | https://batteries.kinganlogic.com/ |
| Public service number | +1 (415) 294-6420 (`sms:+14152946420?&body=START` one-tap button on the page) |
| Webhook | `POST /linq/webhook`, Standard Webhooks signature verified (unsigned/bad request -> 401), subscription `message.received` on that line, version `2026-02-03` |
| Health | `GET /api/health` -> 200 `{"ok":true,"version":"0.5.0","storage":"ok"}` |
| Live activity | `GET /api/turns` (genuine, generic lines only; empty until real use) |
| Web test | `POST /api/brain` (real core, no Linq, nothing stored) |
| Merry Shipmas | version 1 recorded 2026-12-13 02:12 UTC via the authenticated MCP |

## Real exchanges on the line (owner's Android phone, RCS; owner-excluded from telemetry)
| When (UTC) | Message | Receipt -> first reply | Notes |
|---|---|---|---|
| 01:12:27 | START | 91 ms | welcome sent (3 messages) |
| 01:17:43 | photo, real ZURU Robo Alive Brain Rot Brian box | 2,152 ms (vision 1,827 ms) | **BEFORE** (v0.3.x): misread name, invented "UNKNOWN" battery, asked for another photo |
| 01:54:18-24 | DELETE / START | 101 / 97 ms | clean slate |
| 01:54:38 | same photo | **1,832 ms** first reply (vision 1,609 ms); lookup 2,347 ms; **4,380 ms** receipt -> final reply | **AFTER** (v0.4.0): automatic lookup of the maker's page, 3 x AA included, stored `manufacturer`/`confirmed`, 0 unsent replies |

Latency is measured inside the Worker (webhook receipt -> Linq API accepting the send); carrier/RCS delivery time is not included. Genuine iMessage (iPhone) exchange: **not yet tested**.

## Presentation after Package 005 (v0.5.0), checked live through the web test with a clearly synthetic front-of-box render (not a photo) of the same product name
```
Gift 1: ZURU ROBO ALIVE BRAIN ROT BRIAN. Nothing about batteries on this part of the box, so I'm checking online.
Robo Alive Brain Rot Brian, from the maker's site:
3 AA batteries — included
https://zurutoys.com/en-US/products/robo-alive-brain-rot-brian-71172
Nothing to buy for this one: the batteries come in the box. Send the next box whenever you're ready.
```
Server time 4.4 s (vision 1.5 s, lookup 2.9 s). LIST -> "1 gift: 1 ready. 1. Robo Alive Brain Rot Brian: ready. 3 AA batteries (included in the box)"; SHOP -> nothing to buy; TONIGHT -> nothing to prepare. This exact phrasing has **not** yet been seen on the owner's phone.
