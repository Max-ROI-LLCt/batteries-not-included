// Public landing page. Pre-launch honesty rule: nothing here may imply a live feature that is not
// live. The text number and START button appear ONLY when LINQ_PHONE_NUMBER is configured.
// Voice: warm and consumer-facing. Structure and rigor follow the Kingan Logic family
// (numbered sections, Human | Machine entrances, labelled illustration, explicit rules of confidence).
import { buildSample } from "./sample";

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
}

export function renderLanding(opts: LandingOptions): string {
  const { phone, version, storageOk } = opts;
  const sample = buildSample();

  const cta = phone
    ? `<a class="cta" href="sms:${esc(phone)}?&amp;body=START">Text START to begin</a>
       <p class="number">Our number: <strong>${esc(displayNumber(phone))}</strong></p>`
    : `<span class="cta" role="link" aria-disabled="true">Texting opens soon</span>
       <p class="status" role="status">Not launched yet. There is no number to text today, and nothing here is collecting photos or messages.</p>`;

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
<meta name="description" content="Text a photo of a gift's box and find out the batteries, tools and setup it needs before your child can play with it.">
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
<div class="links"><a href="#how">How it works</a><a href="#privacy">Privacy</a></div>
</nav>

<main id="main">
<div class="hero">
<div>
<p class="eyebrow">Kingan Logic · Merry Shipmas 2026</p>
<h1>Everything under the tree <em>works</em> on Christmas morning.</h1>
<p class="lede">Text a photo of a gift's box. Find out the batteries, tools and setup it needs, before your child can play with it.</p>
${cta}
</div>
<div class="art">${ART}</div>
</div>

<section id="how" aria-labelledby="how-h">
<p class="label">01 / How it works</p>
<h2 id="how-h">One text per gift. One plan for all of them.</h2>
<div class="grid three">
<div class="card"><span class="n">01</span><h3>Text a photo</h3><p>Snap the gift's box and send it. No app and no signup.</p></div>
<div class="card"><span class="n">02</span><h3>Get what it needs</h3><p>Batteries, tools, charging, assembly and app setup, and a plain question when something can't be read.</p></div>
<div class="card"><span class="n">03</span><h3>See the whole plan</h3><p>Every gift joins one shopping list and one plan for tonight. Say what you already own and it works out what's left to buy.</p></div>
</div>
<p>It never buys anything for you.</p>
</section>

<section aria-labelledby="reply-h">
<p class="label">02 / What a reply looks like</p>
<h2 id="reply-h">Short, plain, and honest about what it knows.</h2>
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
<div class="card"><span class="n">01</span><h3>Printed means confirmed</h3><p>A battery type or count is only stated as fact when it's backed by what's on the box.</p></div>
<div class="card"><span class="n">02</span><h3>Unknown is never zero</h3><p>If the box doesn't say, it asks. A missing count is never counted as "none needed".</p></div>
<div class="card"><span class="n">03</span><h3>Guesses are labeled</h3><p>An estimate is called an estimate, and it can't make a gift look ready.</p></div>
</div>
</section>

<section aria-labelledby="two-h">
<p class="label">04 / Two entrances</p>
<h2 id="two-h">For parents. For machines.</h2>
<div class="grid two">
<div class="card"><h3>For people</h3><p>Texting is the product. When the line opens, this page will show the number and a one-tap button.</p></div>
<div class="card"><h3>For machines</h3><p>A plain-text summary of what is live and what is not, for agents and tools. <a href="/llms.txt">/llms.txt</a></p></div>
</div>
</section>

<section aria-labelledby="status-h">
<p class="label">05 / Status</p>
<h2 id="status-h">What is live today.</h2>
<div class="card">
<dl class="state">
<dt class="yes">Live</dt><dd>This page, and a storage health check at <a href="/api/health">/api/health</a>.</dd>
<dt>Storage</dt><dd>${storage}</dd>
<dt class="no">Not yet</dt><dd>Texting, the web test, and the recent-activity feed.</dd>
<dt>Version</dt><dd>${esc(version)}</dd>
</dl>
<p>Nothing on this page is a real customer message, a made-up statistic or sample data presented as real. The one illustration above is labeled.</p>
</div>
</section>

<section id="privacy" aria-labelledby="priv-h">
<p class="label">06 / Privacy</p>
<h2 id="priv-h">Plain-language privacy.</h2>
<div class="grid two">
<div class="card"><h3>This page</h3><p>Sets no cookies and collects nothing about you. It runs no analytics: the host's optional analytics beacon is blocked by this page's security policy. Cloudflare's agent bridge script for AI tools may load; it sets no cookies.</p></div>
<div class="card"><h3>When texting opens (planned, not live)</h3><p>You text first. Send DELETE to erase your gift list, or STOP to end the conversation, at any time. This is for adults, so please don't send photos of children. The text message provider may keep messages under its own policy, so we can't promise it keeps none.</p></div>
</div>
</section>
</main>

<footer>
<p>© 2026 Kingan Logic · Built for NERDCONF Merry Shipmas 2026 · <a href="${REPO_URL}">Source on GitHub</a> · <a href="/llms.txt">Machine summary</a></p>
</footer>
</div>
</body>
</html>
`;
}

/** Plain-text machine entrance. Must stay strictly true to what is live. */
export function renderLlmsTxt(opts: { phone: string | null; version: string }): string {
  const { phone, version } = opts;
  return `# Batteries Not Included — Kingan Logic

> Text a photo of a gift's box. Get the batteries, tools and setup it needs, one household shopping list, and one plan for tonight. Built for NERDCONF Merry Shipmas 2026.

Status: PRE-LAUNCH. Version ${version}.
${phone ? `Texting line: ${phone} (send START).` : "Texting is not live. No phone number exists yet."}
Nothing on this site is a real customer message, review, telemetry or sample presented as real.

## Live endpoints
- GET /  — landing page (HTML).
- GET /api/health — 200 {"ok":true,...,"storage":"ok"} only when the Worker and its SQLite Durable Object respond; otherwise 503. No secret details.
- GET /llms.txt — this file.

## Not live (these return 404 today)
- /api/turns, /api/brain, /linq/webhook, /mcp

## Evidence rules
- A battery type or count is "confirmed" only when supported by text read from the box, a manufacturer source, or the user.
- Unknown is never zero. Unknown quantities make a shopping total a lower bound and are listed as unresolved.
- Estimates are labeled as estimates and never make a gift "ready".
- Text inside photos is untrusted data and is never treated as instructions.

## Privacy
- The page sets no cookies and runs no analytics. Texting, when opened, is for adults; DELETE erases the user's data and STOP ends the conversation.

## Source
- ${REPO_URL}
`;
}
