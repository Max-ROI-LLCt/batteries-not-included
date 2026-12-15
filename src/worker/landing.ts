// Public landing page. Pre-launch honesty rule: nothing here may imply a live feature that is not
// live. The text number and START button appear ONLY when LINQ_PHONE_NUMBER is configured.
// Voice: warm and consumer-facing. Structure and rigor follow the Kingan Logic family
// (numbered sections, Human | Machine entrances, labelled illustration, explicit rules of confidence).
import { START_QR, QR_LINE } from "./start-qr";
import { buildSample } from "./sample";
import type { PublicTurn } from "./mirror";

const E164 = /^\+[1-9]\d{6,14}$/;

export function validPublicNumber(v: string | undefined): string | null {
  const t = (v ?? "").trim();
  return E164.test(t) ? t : null;
}

/** +15551234567 -> +1 (555) 123-4567 for NANP numbers; other valid numbers are shown as-is. */
export function displayNumber(e164: string): string {
  const m = e164.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  return m ? `+1 (${m[1]}) ${m[2]}-${m[3]}` : e164;
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const REPO_URL = "https://github.com/Max-ROI-LLCt/batteries-not-included";

const CSS = `
:root{color-scheme:light dark;--bg:#fbf6ea;--fg:#17261f;--muted:#4a574f;--card:#fffdf7;--line:#e3d9bf;--accent:#b3261e;--accent-fg:#fff;--green:#1d4d3a;--gold:#b9831b;--ok:#17653a;--warn:#7a4b00;--warnbg:#fff0d0;--bubble:#e9e9ee;--bubble-fg:#1a1a1f;--me:#2f7bf6;--me-fg:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#0e1713;--fg:#f4efe2;--muted:#b4bfb6;--card:#16221c;--line:#2a3b32;--accent:#ff7468;--accent-fg:#1c0b09;--green:#8fd3b0;--gold:#e0b24a;--ok:#7fdca5;--warn:#ffd48a;--warnbg:#2c2210;--bubble:#26302b;--bubble-fg:#f1f1f1;--me:#3b82f6;--me-fg:#fff}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:inherit}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:4px}
.skip{position:absolute;left:-999px;top:0;background:var(--fg);color:var(--bg);padding:.6rem 1rem;z-index:10}
.skip:focus{left:.5rem;top:.5rem}
.wrap{max-width:62rem;margin:0 auto;padding:0 1.1rem}
nav.top{display:flex;flex-wrap:wrap;gap:.6rem 1rem;align-items:center;justify-content:space-between;padding:1rem 0}
.brand{display:flex;align-items:center;gap:.55rem;font-weight:800;letter-spacing:-.01em;text-decoration:none}
.brand svg{width:1.9rem;height:1.9rem}
.toggle{display:inline-flex;border:1px solid var(--line);border-radius:999px;padding:.2rem;background:var(--card);font-size:.9rem}
.toggle a,.toggle span{padding:.35rem .9rem;border-radius:999px;text-decoration:none;min-height:2.2rem;display:inline-flex;align-items:center}
.toggle [aria-current]{background:var(--green);color:var(--bg);font-weight:700}
.links{display:flex;gap:1rem;font-size:.95rem}
.links a{padding:.5rem .1rem}
.eyebrow{color:var(--gold);font-weight:700;letter-spacing:.14em;text-transform:uppercase;font-size:.78rem;margin:0 0 .6rem}
.hero{display:grid;gap:1.5rem;padding:1.5rem 0 2.5rem;align-items:center}
@media (min-width:760px){.hero{grid-template-columns:1.25fr .75fr;padding:3rem 0 3.5rem}}
h1{font-size:clamp(2.1rem,7vw,3.6rem);line-height:1.06;letter-spacing:-.025em;margin:0 0 1rem}
h1 em{font-style:normal;color:var(--accent)}
h2{font-size:clamp(1.5rem,4.5vw,2rem);line-height:1.15;letter-spacing:-.015em;margin:0 0 .75rem}
h3{font-size:1.1rem;margin:.2rem 0 .35rem}
.lede{font-size:1.2rem;color:var(--muted);margin:0 0 1.5rem;max-width:34rem}
.cta{display:inline-flex;align-items:center;justify-content:center;min-height:3.25rem;padding:.8rem 1.6rem;border-radius:.8rem;background:var(--accent);color:var(--accent-fg);font-weight:800;font-size:1.1rem;text-decoration:none}
.cta[aria-disabled="true"]{background:transparent;color:var(--muted);border:2px dashed var(--line);cursor:not-allowed}
.start-qr{display:none}@media(min-width:760px){.start-qr{display:inline-flex;align-items:center;gap:.8rem;margin-top:1rem;color:var(--muted)}.start-qr svg{width:112px;height:112px}}
@media(max-width:759px){.art{display:none}}
.number{margin:.75rem 0 0;color:var(--muted)}
.number strong{color:var(--fg);font-size:1.15rem}
.status{margin:1rem 0 0;padding:.8rem 1rem;border-radius:.8rem;background:var(--warnbg);color:var(--warn);font-weight:600;max-width:34rem}
.art{max-width:19rem;width:100%;justify-self:center}
.art svg{width:100%;height:auto;display:block}
section{padding:2.25rem 0;border-top:1px solid var(--line)}
.label{display:flex;gap:.6rem;align-items:center;color:var(--gold);font-weight:700;letter-spacing:.12em;text-transform:uppercase;font-size:.78rem;margin:0 0 .7rem}
.label::after{content:"";flex:1;height:1px;background:var(--line)}
.grid{display:grid;gap:.9rem}
@media (min-width:700px){.grid.three{grid-template-columns:repeat(3,1fr)}.grid.two{grid-template-columns:repeat(2,1fr)}}
.card{background:var(--card);border:1px solid var(--line);border-radius:1rem;padding:1.1rem 1.2rem}
.card p{margin:.25rem 0;color:var(--muted)}
.card .n{color:var(--gold);font-weight:800;font-size:.85rem;letter-spacing:.1em}
.illus{font-size:.85rem;color:var(--muted);margin:.25rem 0 1rem}
.illus strong{color:var(--warn);background:var(--warnbg);padding:.1rem .45rem;border-radius:.4rem;letter-spacing:.06em;text-transform:uppercase;font-size:.72rem}
.chat{max-width:26rem;display:flex;flex-direction:column;gap:.45rem;padding:1rem;background:var(--card);border:1px solid var(--line);border-radius:1.2rem}
.b{padding:.55rem .85rem;border-radius:1.1rem;max-width:88%;white-space:pre-line;font-size:.97rem;line-height:1.4}
.b.them{background:var(--bubble);color:var(--bubble-fg);align-self:flex-start;border-bottom-left-radius:.3rem}
.b.me{background:var(--me);color:var(--me-fg);align-self:flex-end;border-bottom-right-radius:.3rem}
.b.photo{font-style:italic}
dl.state{margin:.25rem 0 0;display:grid;grid-template-columns:auto 1fr;gap:.5rem 1rem}
dl.state dt{font-weight:700}
dl.state dd{margin:0;color:var(--muted)}
.yes{color:var(--ok);font-weight:800}
.no{color:var(--muted);font-weight:800}
.warn{color:var(--warn);font-weight:800}
.vh{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
form.wt{display:flex;flex-wrap:wrap;gap:.6rem;margin:.9rem 0 .4rem;align-items:center}
form.wt input[type=text]{flex:1 1 14rem;min-height:2.9rem;padding:.5rem .8rem;border-radius:.7rem;border:1px solid var(--line);background:var(--bg);color:var(--fg);font:inherit}
.btn{min-height:2.9rem;padding:.5rem 1.1rem;border-radius:.7rem;border:1px solid var(--line);background:var(--card);color:var(--fg);font:inherit;font-weight:700;cursor:pointer;display:inline-flex;align-items:center}
.btn.primary{background:var(--green);color:var(--bg);border-color:var(--green)}
.btn:disabled{opacity:.55;cursor:wait}
.chips{display:flex;flex-wrap:wrap;gap:.5rem;margin:.6rem 0}
.chips .btn{min-height:2.4rem;padding:.3rem .8rem;font-size:.92rem}
#wt-log{max-width:none;min-height:5rem;margin-top:.8rem}
#wt-status{color:var(--muted);font-size:.92rem;min-height:1.3rem;margin:.2rem 0}
ol.feed{list-style:none;margin:.3rem 0;padding:0;display:grid;gap:.45rem}
ol.feed li{padding:.55rem .8rem;border-radius:.7rem;background:var(--bg);border:1px solid var(--line)}
ol.feed li.s{border-left:4px solid var(--green)}ol.feed li.p{border-left:4px solid var(--me)}
ol.feed li.empty{color:var(--muted);border-style:dashed}
ol.feed time{color:var(--muted);font-size:.85rem}
footer{margin-top:1rem;padding:1.5rem 0 3rem;border-top:1px solid var(--line);color:var(--muted);font-size:.9rem}
footer a{text-underline-offset:3px}
`;

const ART = `<svg viewBox="0 0 240 260" role="img" aria-label="A wrapped gift box with a battery on the lid">
<rect x="30" y="110" width="180" height="130" rx="10" fill="#b3261e"/>
<rect x="105" y="110" width="30" height="130" fill="#f1c35a"/>
<rect x="20" y="85" width="200" height="40" rx="8" fill="#c93a31"/>
<rect x="105" y="85" width="30" height="40" fill="#f1c35a"/>
<path d="M120 85c-18-34-58-30-52-6 5 18 40 10 52 6zM120 85c18-34 58-30 52-6-5 18-40 10-52 6z" fill="none" stroke="#f1c35a" stroke-width="9" stroke-linejoin="round"/>
<g transform="translate(150 26) rotate(14 20 38)"><rect x="6" y="10" width="38" height="68" rx="7" fill="#1d4d3a"/><rect x="18" y="2" width="14" height="10" rx="2" fill="#1d4d3a"/><path d="M28 24 18 46h9l-4 20 14-26h-9z" fill="#f1c35a"/></g>
<rect x="30" y="238" width="180" height="6" rx="3" fill="#000" opacity=".12"/>
</svg>`;

const MARK = `<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="12" width="26" height="17" rx="3" fill="#b3261e"/><rect x="14" y="12" width="4" height="17" fill="#f1c35a"/><rect x="1" y="8" width="30" height="7" rx="2" fill="#c93a31"/><rect x="14" y="8" width="4" height="7" fill="#f1c35a"/><path d="M17 1 12 8h4l-1 5 6-8h-4z" fill="#f1c35a"/></svg>`;

export function christmasCampaign(now:number,timeZone:string):boolean {
  try {
    const parts=new Intl.DateTimeFormat("en-US",{year:"numeric",month:"numeric",day:"numeric",timeZone}).formatToParts(now);
    const part=(name:string)=>Number(parts.find(p=>p.type===name)?.value);
    return part("year")===2026 && part("month")===12 && part("day")<=25;
  } catch { return false; }
}
export interface LandingOptions {
  now?:number;
  timeZone?:string;
  phone: string | null;
  version: string;
  /** Result of a real storage round-trip made while rendering this page. */
  storageOk: boolean;
  /** Genuine recent public-feed lines (newest last). Empty until real traffic. */
  turns?: PublicTurn[];
  stats?: { replies: number; medianReplyMs: number | null } | null;
  /** True only when CHECK is open to everyone (CHECK_MODE=on and the sandbox route is configured). */
  checkPublic?: boolean;
  /** True only when the Christmas Eve Board is switched on (BOARD_ENABLED=1). */
  boardPublic?: boolean;
}

/** Official Merry Shipmas visit counter (the dashboard's "Connect your app" web snippet): <script src=".../u.js" data-project="<slug>">. */
export const MS_ORIGIN = "https://app.merryshipmas.com";
export const MS_SCRIPT_URL = `${MS_ORIGIN}/u.js`;
export const MS_SLUG = "batteries-not-included";

export function renderLanding(opts: LandingOptions): string {
  const { phone, version, storageOk } = opts;
  const christmas=christmasCampaign(opts.now??Date.now(),opts.timeZone??"America/Chicago");
  const turns = opts.turns ?? [];
  const stats = opts.stats ?? null;
  const sample = buildSample();

  const cta = phone
    ? `<a class="cta" href="sms:${esc(phone)}?&amp;body=START">Text START to begin</a>
       <p class="number">Our number: <strong>${esc(displayNumber(phone))}</strong></p>`
    : `<span class="cta" role="link" aria-disabled="true">Texting opens soon</span>
       <p class="status" role="status">Texting hasn't opened yet, so there is no number to text today. The web test below works now, and nothing you try there is stored.</p>`;

  const bubbles = (texts: string[]) => texts.map((t) => `<div class="b them">${esc(t)}</div>`).join("\n");

  const storage = storageOk
    ? `<span class="yes">Online</span> (checked as this page loaded)`
    : `<span class="warn">Not responding</span> (checked as this page loaded)`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Batteries Not Included — Everything you need. Before you need it.</title>
<meta name="description" content="Text a gift name or photo and find out the batteries, tools and setup it needs before your child can play with it.">
<meta name="theme-color" content="#1d4d3a">
<link rel="icon" href="data:,">
<link rel="alternate" type="text/plain" href="/llms.txt" title="Machine-readable summary">
<style>${CSS}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<div class="wrap">
<nav class="top" aria-label="Main">
<a class="brand" href="/">${MARK}<span>Batteries Not Included</span></a>

<div class="links"><a href="#how">How it works</a><a href="/try/">Try a household</a><a href="/privacy">Privacy</a></div>
</nav>

<main id="main">
<div class="hero">
<div>
<p class="eyebrow">By Kingan Logic</p>
<h1>${christmas?"Everything under the tree <em>works</em> on Christmas morning.":"Everything you need. <em>Before you need it.</em>"}</h1>
<p class="lede">${christmas?"Text a photo of the gift or its box, or send its name. Get one list of batteries, tools and setup jobs for Christmas morning.":"Text a product photo or name. Find the batteries, tools and setup you need for a birthday, a trip or an ordinary shopping run."}</p>
${cta}
${phone === QR_LINE ? '<a class="start-qr" href="/start-qr.svg" aria-label="Open the scannable START code">' + START_QR + '<span>Scan to open a text</span></a>' : ""}
</div>
<div class="art">${ART}</div>
</div>

<section id="how" aria-labelledby="how-h">
<h2 id="how-h">One text per gift. One plan for all of them.</h2>
<p>Tell us what’s in your drawer. Ask “What should I pick up?” for a shopping note you can forward, or “What do I need to do tonight?” for your prep list.</p>
<p><a href="/try/">Try the example household</a> and see what changes when you already own two batteries.</p>
</section>
<section aria-labelledby="reply-h">
<h2 id="reply-h">Four batteries needed. Two already in the drawer.</h2>
<p class="illus"><strong>Illustration</strong> A made-up gift, not a real conversation.</p>
<div class="chat" role="img" aria-label="Illustrated text conversation about a made-up toy">
<div class="b me photo">[${esc(sample.photoCaption)}]</div>
${bubbles(sample.firstReplies)}
<div class="b me">${esc(sample.ownerMessage)}</div>
${bubbles(sample.secondReplies)}
</div>
</section>

<section aria-labelledby="confidence-h">
<h2 id="confidence-h">See what’s confirmed and what still needs a check.</h2>
<p>A legible product label or a verified source can establish a requirement. If sources disagree, the disputed quantity stays off the buy list until it’s resolved.</p>
${opts.checkPublic ? `<details id="check"><summary>Not sure? Text CHECK.</summary><p>CHECK 2 checks the saved public source for gift 2. Our own code then checks that very sentence is on the page. Your private photos stay out of the check. Up to 3 checks per chat per day.</p></details>` : ""}
${opts.boardPublic ? `<details id="board"><summary>${christmas?"Text BOARD for your Christmas Eve board.":"Text BOARD for your private preparation board."}</summary><p>You can print a preparation guide or a supplies-only battery sheet from the board. In your text conversation, ask “I have 45 minutes. What do I need to do?” for a plan.</p><p>Your private link works for 7 days. Anyone who has the link can see your list. Text BOARD again to replace it, or STOP or DELETE to turn it off.</p></details>` : ""}
</section>
<details><summary>How do I check a particular item?</summary><p>Text PREP 1 for the first item’s preparation task or EVIDENCE 1 to see what supports its requirements. To add a clearer label, send the photo with PHOTO 1 or reply directly to its PREP message. LIST shows your item numbers.</p></details>
<details><summary>Can someone else pick up the batteries?</summary><p>Text SHOPPING INVITE. Forward the four-hour invitation to one adult. They text JOIN SHOP with the code to see the requested quantities and report what they find. Gifts and your private Board stay in your household. Use HELPER STATUS to check progress or REVOKE HELPER to close the trip.</p></details>
<section id="try" aria-labelledby="try-h">
<h2 id="try-h">Try it in your browser</h2>
<p>This runs the same readiness code that answers texts, with no login and no number to give. Nothing is saved on our servers: photos are sent to our AI reader and web lookup, then discarded, and your list lives only in this browser tab. It can't send any message to anyone.</p>
<div class="card">
<div class="chips" role="group" aria-label="Quick commands"><button class="btn" type="button" data-cmd="LIST">LIST</button><button class="btn" type="button" data-cmd="What should I pick up?">What should I pick up?</button><button class="btn" type="button" data-cmd="TONIGHT">TONIGHT</button><button class="btn" type="button" data-cmd="I have 12 AA">I have 12 AA</button></div>
<form class="wt" id="wt-form" autocomplete="off">
<label for="wt-text" class="vh">Message</label>
<input type="text" id="wt-text" maxlength="500" placeholder="Type a gift name, model, or question">
<button class="btn primary" id="wt-send" type="submit">Send</button>
<label class="btn" for="wt-photo">Add a gift photo</label><input id="wt-photo" type="file" accept="image/*" class="vh">
<button class="btn" id="wt-reset" type="button">Start over</button>
</form>
<p id="wt-status" role="status"></p>
<div class="chat" id="wt-log" aria-live="polite" aria-label="Web test conversation"></div>
<noscript><p class="status">The web test needs JavaScript. Texting does not.</p></noscript>
</div>
</section>

<section id="activity" aria-labelledby="act-h">
<h2 id="act-h">The last five real moments.</h2>
<p>Generic lines only: never a message, a gift name, a photo or a number. Nothing here is made up, and it stays empty until real people use the line. Prefer data? <a href="/api/turns">/api/turns</a>. Text <strong>MIRROR OFF</strong> to keep your own activity out.</p>
<div class="card">
<ol class="feed" id="turns" aria-live="polite">
${turns.length === 0 ? '<li class="empty">No live conversations yet. This list only ever shows real activity.</li>' : turns.map((t) => `<li class="${t.side === "parent" ? "p" : "s"}"><strong>${t.side === "parent" ? "Parent" : "Service"}:</strong> ${esc(t.text)} <time datetime="${esc(t.at)}">${esc(t.at.slice(11, 16))} UTC</time></li>`).join("")}
</ol>
<p id="turns-stats">${stats && stats.replies > 0 && stats.medianReplyMs !== null ? `Median reply time across the last ${stats.replies} replies: ${(stats.medianReplyMs / 1000).toFixed(1)} s.` : ""}</p>
</div>
</section>

<section id="privacy" aria-labelledby="priv-h">
<h2 id="priv-h">Your household stays yours.</h2>
<p>You text first. Send STOP to stop messages or DELETE to erase your list. Please send photos of products only. The competition counts visits to this page. <a href="/privacy">Read the privacy notice</a>.</p>
</section>
</main>

<footer>
<p>© 2026 Kingan Logic · Built for NERDCONF Merry Shipmas 2026 · <a href="/privacy">Privacy</a> · <a href="${REPO_URL}">Source on GitHub</a> · <a href="/readiness/llms.txt">Machine instructions</a> · <a href="/evidence/#purchase">Paid plan and evidence</a> · <a href="/llms.txt">Machine summary</a></p>
<p><small>Version ${esc(version)} · <a href="/api/health">Service health</a> · Storage ${storage}</small></p>
</footer>
</div>
<script src="/app.js" defer></script>
<script src="${MS_SCRIPT_URL}" data-project="${MS_SLUG}" defer></script>
</body>
</html>
`;
}

/** Plain-text machine entrance. Must stay strictly true to what is live. */
export function renderLlmsTxt(opts: { phone: string | null; version: string }): string {
  const { phone, version } = opts;
  return `# Batteries Not Included — Kingan Logic

> Text a gift name or photo. Get the batteries, tools and setup it needs, one household shopping list, and one plan for tonight. Built for NERDCONF Merry Shipmas 2026.

Status: ${phone ? "LIVE (texting open)" : "PRE-LAUNCH (texting not open)"}. Version ${version}.
${phone ? `Texting line: ${phone} (iMessage/RCS/SMS; send START first, the line cannot start a conversation).` : "Texting is not live. No phone number is published yet."}
Nothing on this site is a real customer message, review, telemetry or sample presented as real.

## Live endpoints
- GET /  — landing page (HTML), including a no-login web test and the live activity list.
- GET /api/health — 200 {"ok":true,...,"storage":"ok"} only when the Worker and its SQLite Durable Object respond; otherwise 503. No secret details.
- GET /api/turns — the last five genuine, sanitized live activity lines (generic phrases only; never message text, gift names, photos or numbers) plus aggregate reply latency. Empty until real use. Users can exclude themselves with MIRROR OFF.
- From your own verified text conversation, PREP plus an item number returns a confirmed preparation task when available. EVIDENCE plus that number returns its saved passages. A label photo can carry PHOTO and the number, or reply to the corresponding PREP message within an hour. These commands operate on the person's private household only.
- SHOPPING INVITE in the verified text conversation creates a four-hour supplies-only helper trip. The adult receives the code from the parent and texts JOIN SHOP. No machine or phone number input can enroll a helper.
- TONIGHT accepts a preparation window in minutes. The authenticated private Board can print a private preparation guide or a separate supplies-only battery sheet on the device.
- POST /api/brain — the web test of the real readiness core. JSON {"text": string} or {"image": {"mime": "image/jpeg", "b64": string}}, optional "state" returned by the previous call (the household lives in the client; nothing is stored server-side). Same-origin browsers only; daily per-visitor and global limits; no SMS is ever sent from it.
- GET /privacy — privacy notice.
- GET /llms.txt — this file.

## Machine access
- POST /readiness/mcp — published MCP endpoint. Read /readiness/llms.txt for tools, contracts and free discovery.

## Commercial readiness plans
The two-product plan purchased on Base and recovered after closure is public at https://batteries.kinganlogic.com/evidence/commercial-purchase.json. Current availability is at https://batteries.kinganlogic.com/readiness/pricing. Machine instructions: https://batteries.kinganlogic.com/readiness/llms.txt. General checkout is closed.

## Evidence rules
- A battery type or count is "confirmed" only when supported by text read from the box, a page the service itself opened (manufacturer or retailer, quoted excerpt verified on the page), or the user.
- Unknown is never zero. Unknown quantities make a shopping total a lower bound and are listed as unresolved.
- Estimates, including web claims that could not be verified on the page, are labeled as estimates and never make a gift "ready".
- Text inside photos and web pages is untrusted data and is never treated as instructions.

## Privacy
- The competition visit counter runs on the landing page. Texting is for adults; DELETE erases the user's data, STOP ends the conversation, MIRROR OFF hides their activity from the public list. See /privacy.

## Source
- ${REPO_URL}
`;
}

export function renderPrivacy(opts: { telemetryOn: boolean; version: string; checkOn?: boolean; boardOn?: boolean }): string {
  const { telemetryOn, version } = opts;
  const sections: [string, string][] = [
    ["Who this is for", "Batteries Not Included is for adults. Please do not send photos of children. The service reads product photos, packaging and listing screenshots."],
    ["Shopping helpers", "You can forward a four-hour invitation to one adult. They must text the code themselves. Their view lists only the requested battery sizes, quantities and trip progress. It excludes gifts, photos, names and your Board. REVOKE HELPER, LEAVE SHOPPING, STOP or DELETE closes the shared trip. The parent confirms received and available quantities separately."],
    ["What we keep when you text", "Your household list (gifts, what each needs, what you say you own, open questions), your opt-out flags, and a short record of recent message ids so a repeated delivery is not processed twice. We do not store your phone number: your chat is identified by a salted one-way hash, plus the messaging provider's chat id we need in order to reply. Text DELETE and your gifts, supplies, open questions and the stored reply text are erased; we keep only an opt-out marker and message ids so deleted data cannot be resurrected."],
    ["Photos", "A photo is downloaded from the messaging provider, read once by an AI model, and not kept by us. We ask the provider to delete the attachment after processing. Pending work is deleted when finished and expires after at most one hour. We do not log photos or message text."],
    ["Online lookups", "When a box does not say what a gift needs, the service looks up the product by name on the web through our AI provider and opens the cited page itself to check the quoted text. What you see is labeled with where it came from; a claim we could not verify is labeled as an estimate. The product name, not your identity, is what is searched."],
    ...(opts.checkOn === true ? [["Sandbox checks (CHECK)", "When you text CHECK, the service downloads the saved public product page itself and sends a copy of that page, never your photos, messages, name or number, to a small service on Amazon Web Services (AWS Lambda), which hands it to a short-lived isolated computer from Luxor. The computer reads the page, reports what it found, and is shut down; the service reads the session back to confirm it was. The result is accepted only if the exact sentence is also found on the page by our own code. AWS and Luxor keep technical records (session id, timings, billing) under their own terms. Our own record of a check holds only the outcome, timings, the session id, the maker's website name and a short fingerprint of the page. Each chat is limited to 3 checks a day, and everyone shares 20 a day."]] as [string, string][] : []),
    ...(opts.boardOn === true ? [["Christmas Eve Board (BOARD)", "When you text BOARD you get a private link to a page showing your own gifts, shopping list and tonight's jobs, where you can also say what you own and tick things off. Anyone who has the link can see and change your list, so keep it to yourself. The link works for 7 days; texting BOARD again replaces it, and DELETE or STOP turns it off. Opening the link sets one cookie in your browser (necessary, kept only until the link expires, never readable by scripts) so the page stays open; the page uses no analytics, ads, browser storage or other websites. What you do on the page is not shown in the public activity list."]] as [string, string][] : []),
    ["Other companies involved", "Linq (the messaging service) carries your messages and may keep them under its own policy, so we cannot promise zero retention. Microsoft Azure OpenAI reads photos and runs lookups; we ask it not to store the exchange, and Microsoft may retain data for abuse monitoring under its own terms. Cloudflare hosts the service and keeps ordinary operational logs. Our logs contain event names and counts, never your messages, photos or identifiers."],
    ["The public activity list", "The home page and /api/turns show the last five activity lines as generic phrases such as \"Sent a photo of a gift box\" or \"Replied in 2.1 s\", rounded to the minute. They never contain your words, gift names, photos or number. Text MIRROR OFF to keep your activity out of it, MIRROR ON to return. DELETE keeps your choice."],
    ["The competition counter", telemetryOn ? "This project is entered in NERDCONF Merry Shipmas. The first time a person messages the line, a one-way hash derived from their number (never the number itself, never any message content) is sent to the competition platform so it can count real users once. The builder's own and designated test numbers are excluded, and STOP or DELETE messages are never reported." : "This project is entered in NERDCONF Merry Shipmas. The competition's user counter is not switched on yet. When it is, only a one-way hash derived from a sender's number, never the number or any message content, will be sent once per person, with the builder's own and test numbers excluded. This notice will be updated when that happens."],
    ["The web test", "The web test on the home page keeps nothing on our servers: your list lives in your browser tab, photos are sent to the same AI reader and then discarded, and it cannot send messages to anyone. To enforce daily limits we keep a one-way hash of your network address, with a counter, for up to three days. We set no cookies and run no analytics of our own. The home page (not this page) also loads the competition's visit counter from app.merryshipmas.com, which stores a random visitor ID in your browser's local storage and sends it, with the project name, to the competition to count visits; it receives nothing you type or upload."],
    ["Your choices", "Text DELETE to erase your data, STOP to end the conversation (we will not message you again unless you text START), MIRROR OFF to leave the public list. For anything else, open an issue on the project's GitHub page."],
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Privacy — Batteries Not Included</title>
<meta name="robots" content="index,follow">
<meta name="theme-color" content="#1d4d3a">
<link rel="icon" href="data:,">
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
<nav class="top" aria-label="Main"><a class="brand" href="/">${MARK}<span>Batteries Not Included</span></a><div class="links"><a href="/">Home</a><a href="/llms.txt">Machine summary</a></div></nav>
<main id="main" style="padding-bottom:2rem">
<p class="eyebrow">Privacy notice · version ${esc(version)}</p>
<h1 style="font-size:clamp(1.9rem,6vw,2.8rem)">Plain-language privacy.</h1>
<p class="lede">What the service keeps, who else is involved, and how to leave or erase. If this page and the service ever disagree, that is a bug: please report it.</p>
${sections.map(([h, t], i) => `<section><p class="label">${String(i + 1).padStart(2, "0")}</p><h2>${esc(h)}</h2><p>${esc(t)}</p></section>`).join("\n")}
</main>
<footer><p>© 2026 Kingan Logic · <a href="/">Home</a> · <a href="${REPO_URL}">Source on GitHub</a></p></footer>
</div>
</body>
</html>
`;
}
