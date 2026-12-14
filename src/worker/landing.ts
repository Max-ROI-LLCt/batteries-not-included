// Public landing page. Pre-launch honesty rule: nothing here may imply a live feature that is not
// live. The text number and START button appear ONLY when LINQ_PHONE_NUMBER is configured.
// Voice: warm and consumer-facing. Structure and rigor follow the Kingan Logic family
// (numbered sections, Human | Machine entrances, labelled illustration, explicit rules of confidence).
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

export const REPO_URL = "https://github.com/tlogandavis-crypto/batteries-not-included";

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

export interface LandingOptions {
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
  const turns = opts.turns ?? [];
  const stats = opts.stats ?? null;
  const launched = phone !== null;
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
<title>Batteries Not Included — know what each gift needs before Christmas morning</title>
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
<div class="toggle" role="group" aria-label="Audience"><span aria-current="page">Human</span><a href="/llms.txt">Machine</a></div>
<div class="links"><a href="#how">How it works</a><a href="/try/">Try a household</a><a href="/privacy">Privacy</a></div>
</nav>

<main id="main">
<div class="hero">
<div>
<p class="eyebrow">Kingan Logic · Merry Shipmas 2026</p>
<h1>Everything under the tree <em>works</em> on Christmas morning.</h1>
<p class="lede">Text a gift name or photo. Find out the batteries, tools and setup it needs, before your child can play with it.</p>
${cta}
</div>
<div class="art">${ART}</div>
</div>

<section id="how" aria-labelledby="how-h">
<p class="label">01 / How it works</p>
<h2 id="how-h">One text per gift. One plan for all of them.</h2>
<div class="grid three">
<div class="card"><span class="n">01</span><h3>Text a photo</h3><p>Send the gift itself, its packaging, or a retailer screenshot. A name or model works too.</p></div>
<div class="card"><span class="n">02</span><h3>Get what it needs</h3><p>Batteries, tools, charging, assembly and app setup, and a plain question when something can't be read.</p></div>
<div class="card"><span class="n">03</span><h3>Hand off the store run</h3><p>Say “I have 4 AA,” then ask “What should I pick up?” Forward the shopping note to whoever is at the store. Your private board stays in your chat.</p></div>
</div>
<p>It never buys anything for you.</p>
</section>

${opts.boardPublic === true ? `<section id="board" aria-labelledby="board-h">
<p class="label">On a bigger screen</p>
<h2 id="board-h">Text BOARD for your Christmas Eve board.</h2>
<div class="grid three">
<div class="card"><span class="n">01</span><h3>Your list, on a page</h3><p>Gifts with where each requirement came from, the combined shopping list, and tonight's jobs, in one page that opens on your phone.</p></div>
<div class="card"><span class="n">02</span><h3>Tick things off</h3><p>Say what you already own, mark a tool or a job done. It is the same list you get by text, so LIST and SHOP match what the page shows.</p></div>
<div class="card"><span class="n">03</span><h3>Private by link</h3><p>The link is only for you and works for 7 days. Text BOARD again for a new one, which turns the old one off. DELETE or STOP turns it off too. Anyone who has the link can see your list, so keep it to yourself.</p></div>
</div>
<p>It is not shown in the public activity list, and it never buys anything.</p>
</section>
` : ""}${opts.checkPublic === true ? `<section id="check" aria-labelledby="check-h">
<p class="label">Double-check</p>
<h2 id="check-h">Not sure? Text CHECK.</h2>
<div class="grid three">
<div class="card"><span class="n">01</span><h3>It checks the source</h3><p>For a gift you've added, it opens the saved product page and identifies a known maker or retailer source. You get the link, so you can read it yourself.</p></div>
<div class="card"><span class="n">02</span><h3>In a locked-down sandbox</h3><p>A copy of that public page goes to a separate, throwaway computer that exists for that one job and is shut down afterwards. Your photos and messages never go there.</p></div>
<div class="card"><span class="n">03</span><h3>Confirmed before it counts</h3><p>The sandbox reports the exact sentence it found. Our own code then checks that very sentence is on the page. A maker's document can update the list. For a retailer listing, you get a comparison with what you have.</p></div>
</div>
<p>Text <strong>CHECK</strong> or <strong>CHECK 2</strong> (the gift number). Up to 3 checks per chat per day.</p>
</section>
` : ""}
<section aria-labelledby="reply-h">
<p class="label">02 / What a reply looks like</p>
<h2 id="reply-h">What will your gifts need?</h2>
<p><a href="/try/">Try the example household</a> to change the battery drawer, check a missing box or compare conflicting sources.</p>
<p class="illus"><strong>Illustration</strong> A made-up toy, not a real conversation and not a real person. These replies are produced by the same readiness code that will answer real texts.</p>
<div class="chat" role="img" aria-label="Illustrated text conversation about a made-up toy">
<div class="b me photo">[${esc(sample.photoCaption)}]</div>
${bubbles(sample.firstReplies)}
<div class="b me">${esc(sample.ownerMessage)}</div>
${bubbles(sample.secondReplies)}
</div>
</section>

<section aria-labelledby="rules-h">
<p class="label">03 / Rules of confidence</p>
<h2 id="rules-h">Clear answers, including when the answer is "I don't know."</h2>
<div class="grid three">
<div class="card"><span class="n">01</span><h3>Printed means confirmed</h3><p>A battery type or count is only stated as fact when it's backed by product text or a verified source.</p></div>
<div class="card"><span class="n">02</span><h3>Unknown is never zero</h3><p>If a detail is missing, it searches for the manual or an exact listing. A missing count is never counted as "none needed".</p></div>
<div class="card"><span class="n">03</span><h3>Guesses are labeled</h3><p>An estimate is called an estimate, and it can't make a gift look ready.</p></div>
</div>
</section>

<section aria-labelledby="two-h">
<p class="label">04 / Two entrances</p>
<h2 id="two-h">For parents. For machines.</h2>
<div class="grid two">
<div class="card"><h3>For people</h3><p>Texting is the product.${launched ? " Tap the button at the top to start." : " When the line opens, this page will show the number and a one-tap button."} Or try it right here in the web test.</p></div>
<div class="card"><h3>For machines</h3><p>A plain-text summary of what is live and what is not, for agents and tools. <a href="/llms.txt">/llms.txt</a></p></div>
</div>
</section>

<section id="try" aria-labelledby="try-h">
<p class="label">05 / Try it on the web</p>
<h2 id="try-h">No iPhone? Try the real thing here.</h2>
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
<p class="label">06 / Live activity</p>
<h2 id="act-h">The last five real moments.</h2>
<p>Generic lines only: never a message, a gift name, a photo or a number. Nothing here is made up, and it stays empty until real people use the line. Prefer data? <a href="/api/turns">/api/turns</a>. Text <strong>MIRROR OFF</strong> to keep your own activity out.</p>
<div class="card">
<ol class="feed" id="turns" aria-live="polite">
${turns.length === 0 ? '<li class="empty">No live conversations yet. This list only ever shows real activity.</li>' : turns.map((t) => `<li class="${t.side === "parent" ? "p" : "s"}"><strong>${t.side === "parent" ? "Parent" : "Service"}:</strong> ${esc(t.text)} <time datetime="${esc(t.at)}">${esc(t.at.slice(11, 16))} UTC</time></li>`).join("")}
</ol>
<p id="turns-stats">${stats && stats.replies > 0 && stats.medianReplyMs !== null ? `Median reply time across the last ${stats.replies} replies: ${(stats.medianReplyMs / 1000).toFixed(1)} s.` : ""}</p>
</div>
</section>

<section aria-labelledby="status-h">
<p class="label">07 / Status</p>
<h2 id="status-h">What is live today.</h2>
<div class="card">
<dl class="state">
<dt class="${launched ? "yes" : "warn"}">${launched ? "Texting" : "Not yet"}</dt><dd>${launched ? "Live. Text START to the number above." : "Texting has not opened."}</dd>
<dt class="yes">Live</dt><dd>This page, the web test, the activity feed and a health check at <a href="/api/health">/api/health</a>.</dd>
${opts.boardPublic === true ? '<dt class="yes">Live</dt><dd>BOARD: a private page for your gifts, shopping list and tonight\'s jobs.</dd>' : ""}
${opts.checkPublic === true ? '<dt class="yes">Live</dt><dd>CHECK: check a gift\'s batteries against the saved product page in an isolated sandbox.</dd>' : ""}
<dt>Storage</dt><dd>${storage}</dd>
<dt>Version</dt><dd>${esc(version)}</dd>
</dl>
<p>Nothing on this page is a real customer message, a made-up statistic or sample data presented as real. The one illustration above is labeled.</p>
</div>
</section>

<section id="privacy" aria-labelledby="priv-h">
<p class="label">08 / Privacy</p>
<h2 id="priv-h">Plain-language privacy.</h2>
<div class="grid two">
<div class="card"><h3>This page</h3><p>We set no cookies and collect nothing about you ourselves. This page loads the competition's visit counter (<code>app.merryshipmas.com/u.js</code>), which keeps a random visitor ID in your browser and sends it, with the project name, to the competition so it can count visits. It never sees your photos or messages. The host's own analytics beacon is blocked. Cloudflare's agent bridge script for AI tools may load; it sets no cookies.</p></div>
<div class="card"><h3>Texting</h3><p>You text first. Text DELETE to erase your gift list, or STOP to end the conversation, any time. For adults only: please don't send photos of children. The text message provider may keep messages under its own policy, so we can't promise it keeps none. <a href="/privacy">Read the full privacy notice.</a></p></div>
</div>
</section>
</main>

<footer>
<p>© 2026 Kingan Logic · Built for NERDCONF Merry Shipmas 2026 · <a href="/privacy">Privacy</a> · <a href="${REPO_URL}">Source on GitHub</a> · <a href="/llms.txt">Machine summary</a></p>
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
- POST /api/brain — the web test of the real readiness core. JSON {"text": string} or {"image": {"mime": "image/jpeg", "b64": string}}, optional "state" returned by the previous call (the household lives in the client; nothing is stored server-side). Same-origin browsers only; daily per-visitor and global limits; no SMS is ever sent from it.
- GET /privacy — privacy notice.
- GET /llms.txt — this file.

## Not live
- /mcp, any account or login. (Both return 404.)

## Evidence rules
- A battery type or count is "confirmed" only when supported by text read from the box, a page the service itself opened (manufacturer or retailer, quoted excerpt verified on the page), or the user.
- Unknown is never zero. Unknown quantities make a shopping total a lower bound and are listed as unresolved.
- Estimates, including web claims that could not be verified on the page, are labeled as estimates and never make a gift "ready".
- Text inside photos and web pages is untrusted data and is never treated as instructions.

## Privacy
- The page sets no cookies and runs no analytics. Texting is for adults; DELETE erases the user's data, STOP ends the conversation, MIRROR OFF hides their activity from the public list. See /privacy.

## Source
- ${REPO_URL}
`;
}

export function renderPrivacy(opts: { telemetryOn: boolean; version: string; checkOn?: boolean; boardOn?: boolean }): string {
  const { telemetryOn, version } = opts;
  const sections: [string, string][] = [
    ["Who this is for", "Batteries Not Included is for adults. Please do not send photos of children. The service reads product photos, packaging and listing screenshots."],
    ["What we keep when you text", "Your household list (gifts, what each needs, what you say you own, open questions), your opt-out flags, and a short record of recent message ids so a repeated delivery is not processed twice. We do not store your phone number: your chat is identified by a salted one-way hash, plus the messaging provider's chat id we need in order to reply. Text DELETE and your gifts, supplies, open questions and the stored reply text are erased; we keep only an opt-out marker and message ids so deleted data cannot be resurrected."],
    ["Photos", "A photo is downloaded from the messaging provider, read once by an AI model, and not kept by us. We ask the provider to delete the attachment after processing. Pending work is deleted when finished and expires after at most one hour. We do not log photos or message text."],
    ["Online lookups", "When a gift needs research, the service looks up the product by name on the web through our AI provider and opens the cited page itself to check the quoted text. What you see is labeled with where it came from; unverified web guesses stay out of your shopping list. The product name, not your identity, is what is searched."],
    ...(opts.checkOn === true ? [["Sandbox checks (CHECK)", "When you text CHECK, the service downloads the saved public product page itself and sends a copy of that page, never your photos, messages, name or number, to a small service on Amazon Web Services (AWS Lambda), which hands it to a short-lived isolated computer from Luxor. The computer reads the page, reports what it found, and is shut down; the service reads the session back to confirm it was. The result is accepted only if the exact sentence is also found on the page by our own code. AWS and Luxor keep technical records (session id, timings, billing) under their own terms. Our own record of a check holds only the outcome, timings, the session id, the maker's website name and a short fingerprint of the page. Each chat is limited to 3 checks a day, and everyone shares 20 a day."]] as [string, string][] : []),
    ...(opts.boardOn === true ? [["Christmas Eve Board (BOARD)", "When you text BOARD you get a private link to a page showing your own gifts, shopping list and tonight's jobs, where you can also say what you own and tick things off. Anyone who has the link can see and change your list, so keep it to yourself. The link works for 7 days; texting BOARD again replaces it, and DELETE or STOP turns it off. Opening the link sets one cookie in your browser (necessary, kept only until the link expires, never readable by scripts) so the page stays open; the page uses no analytics, ads, browser storage or other websites. What you do on the page is not shown in the public activity list."]] as [string, string][] : []),
    ["Other companies involved", "Linq (the messaging service) carries your messages and may keep them under its own policy, so we cannot promise zero retention. Microsoft Azure OpenAI reads photos, interprets free-form gift questions with recent gift names and models, and runs product lookups; we ask it not to store the exchange, and Microsoft may retain data for abuse monitoring under its own terms. Cloudflare hosts the service and keeps ordinary operational logs. Our logs contain event names and counts, never your messages, photos or identifiers."],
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
