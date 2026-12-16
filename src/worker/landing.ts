import { asiChat, discoveryTags, fetchProfile, machineBase, publicNavigation } from "./public-navigation";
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
:root{color-scheme:dark;--bg:#001410;--fg:#FFF6DC;--muted:#c0d3c9;--card:#0b2922;--line:#375249;--accent:#32F4C1;--accent-fg:#001410;--green:#32F4C1;--gold:#FFD376;--me:#165b48;--me-fg:#fff6dc;--bubble:#17342d;--bubble-fg:#fff6dc;--ok:#88edc6;--warn:#ffd376;--warnbg:#392e16}
body{font-family:ui-rounded,"Avenir Next",system-ui,sans-serif}.wrap{max-width:72rem}.brand{line-height:1.15}.brand small{display:block;margin-top:.25rem;color:var(--muted);font-size:.75rem;font-weight:500}.toggle a{min-height:44px}.toggle [aria-current]{background:var(--fg);color:var(--bg)}.links a{display:inline-flex;align-items:center;min-height:44px}.hero{gap:clamp(1.1rem,4vw,4rem);padding-block:clamp(2rem,6vw,5rem)}h1{font-size:clamp(2.65rem,6.8vw,5.25rem);letter-spacing:-.065em}.hero h1 em{display:block;color:var(--fg)}.hero .lede{line-height:1.5;max-width:32rem}.hero-actions{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem}.hero-actions a{min-height:48px}.secondary{display:inline-flex;align-items:center;border:1px solid var(--line);padding:.65rem 1rem;border-radius:.8rem;text-decoration:none;font-weight:650}.machine-links{display:flex;flex-wrap:wrap;gap:1rem}.machine pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--card);padding:1rem;border-radius:.6rem}.machine code{overflow-wrap:anywhere}.machine main{max-width:58rem}a:focus-visible{outline:3px solid var(--gold)}
@media(max-width:570px){nav.top{display:grid;grid-template-columns:1fr auto;gap:.25rem .5rem}.brand{max-width:12rem}.links{grid-column:1/-1}.toggle a{padding-inline:.62rem}.hero{padding-top:1.25rem}.start-qr{display:none}}

.wrap{width:min(100%,84rem);max-width:none;padding-inline:clamp(1rem,4.6vw,4.5rem)}
.brand img{width:44px;height:44px;flex:none;border-radius:.6rem}
.hero{padding-block:clamp(1rem,2.5vw,2.2rem) 2rem;gap:clamp(1rem,2.6vw,2.6rem)}
.hero h1{font-size:clamp(2.1rem,4.4vw,4.15rem);letter-spacing:-.057em;line-height:1.06}
.hero h1 span,.hero h1 em{display:block}.hero h1 em{color:var(--gold)}
.hero .lede{margin-bottom:1.1rem}.readiness-art{margin:0;min-width:0;text-align:center}
.readiness-art img{display:block;width:100%;height:auto;aspect-ratio:1;object-fit:contain;
 mask-image:linear-gradient(to right,transparent,#000 6% 94%,transparent),linear-gradient(to bottom,transparent,#000 5% 94%,transparent);mask-composite:intersect}
.readiness-art figcaption{font-size:clamp(.82rem,1vw,1rem);line-height:1.55;color:var(--muted)}
.readiness-art figcaption span{display:block;font-size:.78em;text-transform:uppercase;letter-spacing:.11em;color:var(--gold);font-weight:750}
.readiness-art strong{color:var(--accent);white-space:nowrap}.occasion-choice select{font:inherit;color:var(--fg);background:var(--card);padding:.45rem;border:1px solid var(--line);border-radius:.4rem}
@media(min-width:760px){.hero{grid-template-columns:minmax(0,54fr) minmax(0,46fr)}.hero>div{align-self:center;container-type:inline-size}.hero h1{font-size:clamp(1.65rem,8.35cqi,4.2rem)}}
@media(max-width:759px){.hero{grid-template-columns:1fr;gap:.65rem}.readiness-art{width:min(100%,26rem);justify-self:center}.hero h1{font-size:clamp(2.05rem,8.2vw,3.55rem)}.hero-actions{gap:.55rem}.hero .lede{font-size:1.03rem}}
@media(max-width:460px){.brand img{width:40px;height:40px}.brand{font-size:.86rem;gap:.35rem}.brand small{font-size:.67rem}.toggle{font-size:.8rem}.toggle a{padding-inline:.48rem}.links{gap:1rem}.hero h1{letter-spacing:-.055em}}

@media(max-width:460px){
 nav.top{grid-template-areas:"brand brand" "switch links";grid-template-columns:auto 1fr;padding:.65rem 0 .35rem}
 .brand{grid-area:brand;max-width:none;font-size:1rem}.brand small{font-size:.69rem}
 .toggle{grid-area:switch}.links{grid-area:links;justify-self:end;font-size:.77rem;gap:.55rem}.links a{white-space:nowrap}
 .hero h1{font-size:clamp(1.52rem,7.6vw,2.05rem);letter-spacing:-.05em}
 .hero-actions .secondary{display:none}.hero .number{margin-top:.4rem}
}

`;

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
  const sample = buildSample();

  const cta = phone
    ? `<a class="cta" href="sms:${esc(phone)}?&amp;body=START">Text START</a>`
    : `<span class="cta" role="link" aria-disabled="true">Texting opens soon</span>
       <p class="status" role="status">Texting hasn't opened yet, so there is no number to text today. The web test below works now, and nothing you try there is stored.</p>`;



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
<meta name="theme-color" content="#001410">
<link rel="icon" type="image/png" href="/brand/bni-favicon.png">
<link rel="alternate" type="text/plain" href="/llms.txt" title="Machine-readable summary">
${discoveryTags}
<style>${CSS}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<div class="wrap">
${publicNavigation("human")}

<main id="main">
<div class="hero">
<div>
<h1><span>Everything you need.</span> <em>Before you need it.</em></h1>
<p class="lede">Text a photo of the box or send the product name. Find out what’s missing, what you already have, and what to buy.</p>
<div class="hero-actions">${cta}<a class="secondary" href="/try/">Try the demo</a></div>
${phone ? `<p class="number"><strong>${esc(displayNumber(phone))}</strong></p>` : ""}
${phone === QR_LINE ? '<a class="start-qr" href="/start-qr.svg" aria-label="Open the scannable START code">' + START_QR + '<span>Scan to open a text</span></a>' : ""}
</div>
<figure class="readiness-art">
<img id="readiness-scene" src="/brand/bni-everyday.webp" width="1254" height="1254" fetchpriority="high" alt="">
<figcaption><span>Example · Camera</span>Needs ${sample.needed} AA · In your drawer: ${sample.owned} AA · <strong>Buy ${sample.toBuy} AA</strong></figcaption>
</figure>
</div>

<section id="how" aria-labelledby="how-h">
<h2 id="how-h">One shopping list for your household.</h2>
<p>Tell us what’s in your drawer. Ask “What should I pick up?” for a shopping note you can forward, or “What do I need to do tonight?” for your prep list.</p>
<p id="holiday-preparation" hidden>Planning for Christmas? Ask for your TONIGHT checklist when you’re ready to prepare your gifts.</p>
<label class="occasion-choice" hidden>Occasion <select id="homepage-occasion"><option value="automatic">Seasonal default</option><option value="everyday">Everyday</option><option value="birthday">Birthday</option><option value="trip">Trip</option></select></label>
</section>
<section aria-label="Using your household list">
${opts.checkPublic ? `<details id="check"><summary>Not sure? Text CHECK.</summary><p>CHECK 2 checks the saved public source for gift 2. Our own code then checks that very sentence is on the page. Your private photos stay out of the check. Up to 3 checks per chat per day.</p></details>` : ""}
${opts.boardPublic ? `<details id="board"><summary>Text BOARD for your private preparation board.</summary><p>You can print a preparation guide or a supplies-only battery sheet from the board. In your text conversation, ask “I have 45 minutes. What do I need to do?” for a plan.</p><p>Your private link works for 7 days. Anyone who has the link can see your list. Text BOARD again to replace it, or STOP or DELETE to turn it off.</p></details>` : ""}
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
<p>© 2026 Kingan Logic · Built for NERDCONF Merry Shipmas 2026 · <a href="/privacy">Privacy</a> · <a href="${REPO_URL}">Source on GitHub</a> · <a href="/readiness/llms.txt">Machine instructions</a> · <a href="/evidence/">Source evidence</a> · <a href="${fetchProfile}">Fetch agent</a> · <a href="/llms.txt">Machine summary</a></p>
<p><small>Version ${esc(version)} · <a href="/api/health">Service health</a> · Storage ${storage}</small></p>
</footer>
</div>
<script type="module" src="/season.js"></script>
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
The public activity mirror shows up to five genuine sanitized turns. It never publishes the customer’s message. The camera shopping example uses illustrative inventory.

## For an agent
Free source inspection and REST jobs: ${machineBase}/llms.txt
Full guide: https://batteries.kinganlogic.com/llms-full.txt
Structured service inventory: https://batteries.kinganlogic.com/capabilities/machines.json
OpenAPI: ${machineBase}/openapi.json
Streamable HTTP MCP: ${machineBase}/mcp
Free delegate operation: POST ${machineBase}/api/v1/delegate
Free recovery: POST ${machineBase}/api/v1/result with the job ID and original scoped bearer.
Free MCP tools: identify_product, readiness_coverage and inspect_evidence. Purchases use REST. Read each offer’s checkoutEnabled and run free preflight with its scope.
Current offers, terms and prices: ${machineBase}/pricing
Buyer client and recovery: ${machineBase}/buyer/signatures.json
Technical settlement evidence: ${machineBase}/settlement-summary
Current release index: https://batteries.kinganlogic.com/release-index.json
Operator terms: ${machineBase}/legal
Evidence: https://batteries.kinganlogic.com/evidence/
Fetch: ${fetchProfile}

## For a person
https://batteries.kinganlogic.com/try/ — no-login demonstration.
https://batteries.kinganlogic.com/api/brain — same-origin browser-only POST for the web test. No SMS is sent.
https://batteries.kinganlogic.com/api/turns — five sanitized real moments and aggregate reply latency. Text MIRROR OFF to opt out.
https://batteries.kinganlogic.com/api/health — consumer storage and Worker availability.
https://batteries.kinganlogic.com/privacy — retention, STOP, DELETE and MIRROR OFF.
In a verified text conversation, use SHOP, TONIGHT, BOARD, PREP 1, EVIDENCE 1 or SHOPPING INVITE.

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
    ["Homepage occasion", "Your browser can remember the occasion you select here. This changes the homepage illustration and seasonal prompt. It sends no reminder and does not change your household plan."],
    ["Your choices", "Text DELETE to erase your data, STOP to end the conversation (we will not message you again unless you text START), MIRROR OFF to leave the public list. For anything else, open an issue on the project's GitHub page."],
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Privacy — Batteries Not Included</title>
<meta name="robots" content="index,follow">
<meta name="theme-color" content="#001410">
<link rel="icon" type="image/png" href="/brand/bni-favicon.png">
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
${publicNavigation("human")}
<main id="main" style="padding-bottom:2rem">
<p class="eyebrow">Privacy notice</p>
<h1 style="font-size:clamp(1.9rem,6vw,2.8rem)">Plain-language privacy.</h1>
<p class="lede">What the service keeps, who else is involved, and how to leave or erase. If this page and the service ever disagree, that is a bug: please report it.</p>
${sections.map(([h, t], i) => `<section><p class="label">${String(i + 1).padStart(2, "0")}</p><h2>${esc(h)}</h2><p>${esc(t)}</p></section>`).join("\n")}
</main>
<footer><p>© 2026 Kingan Logic · <a href="/">Home</a> · <a href="${REPO_URL}">Source on GitHub</a> · Version ${esc(version)}</p></footer>
</div>
</body>
</html>
`;
}

/** This entrance works without JavaScript. A provider outage cannot turn into an offer to buy. */
export function renderMachinePage(inventory: Awaited<ReturnType<typeof import("./machine-entry").serviceInventory>> | null, example: string): string {
  const offers = inventory?.services.filter(s => "amountAtomic" in s);
  const availability = !offers ? "<p>Availability could not be verified.</p>" : offers.map(o => "<li>"+esc(o.name!)+" · "+esc(o.price)+" USDC · "+(o.checkoutEnabled?"Open for eligible orders.":"Checkout closed.")+"</li>").join("");
  const commercial = offers ? "<ul>"+availability+"</ul>"+(offers.some(o=>o.checkoutEnabled)?"":"<p>General checkout is closed.</p>") : availability;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Machine services · Batteries Not Included</title><link rel="icon" type="image/png" href="/brand/bni-favicon.png"><meta name="theme-color" content="#001410">${discoveryTags}<link rel="alternate" type="application/json" href="/capabilities/machines.json"><link rel="alternate" type="text/plain" href="/capabilities/machines.txt"><style>${CSS}</style></head><body class="machine"><a class="skip" href="#main">Skip to content</a><div class="wrap">${publicNavigation("machine")}<main id="main"><h1>Product readiness for agents</h1><p class="lede">Give a shopping or planning agent an exact product and an inventory. Get the quantities to buy, installation tasks and the passages that support them.</p><section><h2>Try a free evidence lookup</h2><p>Look up Learning Resources Botley 2.0 (LER2938). Its robot needs three AAA and its remote needs two AAA. The manufacturer instructions identify a Phillips screwdriver.</p><pre><code>${esc(example)}</code></pre><p><a href="${machineBase}/llms.txt">MCP lifecycle and machine instructions</a> · <a href="${machineBase}/openapi.json">OpenAPI contract</a></p></section><section><h2>Delegate a household plan</h2><p>The reviewed editions are Botley 2.0 LER2938 and VTech KidiZoom Camera Pix Plus 80-548900. The free REST job accepts inventory and owned tools, aggregates requirements and keeps unresolved fields visible. Save the job ID and private bearer to recover your result. The browser demo has its own household.</p><p><a href="${machineBase}/llms.txt">Start or recover a free job</a></p></section><section><h2>Commercial assessment</h2>${commercial}<p>Use free preflight for the exact scope and frozen result. A buyer authorizes each paid REST operation separately.</p><p><a href="${machineBase}/buyer/signatures.json">Buyer client and free recovery</a> · <a href="${machineBase}/settlement-summary">Verified settlement evidence</a> · <a href="https://batteries.kinganlogic.com/release-index.json">Current releases</a></p><p><a href="${machineBase}/pricing">Current pricing and availability</a> · <a href="${machineBase}/legal">Terms, privacy and refunds</a></p></section><section><h2>Ask the Fetch agent</h2><p>“What batteries does LER2938 need? Show me the evidence.”</p><div class="machine-links"><a class="secondary" href="${asiChat}">Chat on ASI:One</a><a href="${fetchProfile}">Agentverse profile</a></div></section></main><footer><a href="/">Human entrance</a> · <a href="/evidence/">Evidence</a> · <a href="/llms.txt">Agent index</a></footer></div></body></html>`;
}
