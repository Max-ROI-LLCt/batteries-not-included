// Public landing page. Pre-launch honesty rule: nothing here may imply a live feature that is not
// live. The text number and START button appear ONLY when LINQ_PHONE_NUMBER is configured.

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

const CSS = `
:root{color-scheme:light dark;--bg:#fffaf0;--fg:#1d2433;--muted:#4b5568;--card:#ffffff;--line:#e4dcc8;--accent:#b3261e;--accent-fg:#ffffff;--ok:#1b6b3a;--warn:#7a4b00;--warnbg:#fff1d6}
@media (prefers-color-scheme:dark){:root{--bg:#10151f;--fg:#f2efe6;--muted:#b5bccb;--card:#182030;--line:#2b3750;--accent:#ff6b5f;--accent-fg:#1a0b09;--ok:#6fd49a;--warn:#ffd48a;--warnbg:#2c2210}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:inherit}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:4px}
.wrap{max-width:44rem;margin:0 auto;padding:1.25rem 1.1rem 3rem}
header{display:flex;flex-wrap:wrap;gap:.25rem .75rem;align-items:baseline;justify-content:space-between;padding:.5rem 0 1.25rem}
.brand{font-weight:800;letter-spacing:-.01em;font-size:1.1rem}
.by{color:var(--muted);font-size:.9rem}
h1{font-size:clamp(2rem,7vw,3rem);line-height:1.1;letter-spacing:-.02em;margin:.25rem 0 .75rem}
h2{font-size:1.25rem;margin:2.25rem 0 .5rem}
.lede{font-size:1.15rem;color:var(--muted);margin:0 0 1.5rem}
.cta{display:inline-flex;align-items:center;justify-content:center;min-height:3rem;padding:.75rem 1.5rem;border-radius:.75rem;background:var(--accent);color:var(--accent-fg);font-weight:700;font-size:1.1rem;text-decoration:none}
.cta[aria-disabled="true"]{background:transparent;color:var(--muted);border:2px dashed var(--line);cursor:not-allowed}
.number{margin:.75rem 0 0;color:var(--muted)}
.number strong{color:var(--fg);font-size:1.15rem}
.status{margin:1rem 0 0;padding:.75rem 1rem;border-radius:.75rem;background:var(--warnbg);color:var(--warn);font-weight:600}
.card{background:var(--card);border:1px solid var(--line);border-radius:1rem;padding:1rem 1.15rem;margin:.75rem 0}
ol.steps{padding-left:1.25rem;margin:.5rem 0}
ol.steps li{margin:.4rem 0}
ul.state{list-style:none;padding:0;margin:.5rem 0}
ul.state li{padding:.35rem 0;border-top:1px solid var(--line)}
ul.state li:first-child{border-top:0}
.yes{color:var(--ok);font-weight:700}
.no{color:var(--muted);font-weight:700}
footer{margin-top:2.5rem;color:var(--muted);font-size:.9rem}
`;

export function renderLanding(opts: { phone: string | null; version: string }): string {
  const { phone, version } = opts;
  const cta = phone
    ? `<a class="cta" href="sms:${esc(phone)}?&amp;body=START">Text START to begin</a>
       <p class="number">Our number: <strong>${esc(displayNumber(phone))}</strong></p>`
    : `<span class="cta" role="link" aria-disabled="true">Texting opens soon</span>
       <p class="status" role="status">Not launched yet. There is no number to text today, and nothing here is collecting photos or messages.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Batteries Not Included — know what each gift needs before Christmas morning</title>
<meta name="description" content="Text a photo of a gift's box and find out the batteries, tools and setup it needs before your child can play with it.">
<meta name="theme-color" content="#b3261e">
<link rel="icon" href="data:,">
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
<header><span class="brand">Batteries Not Included</span><span class="by">A Kingan Logic project · Merry Shipmas 2026</span></header>
<main>
<h1>Everything under the tree works on Christmas morning.</h1>
<p class="lede">Text a photo of a gift's box. Find out the batteries, tools and setup it needs, before your child can play with it.</p>
${cta}

<h2>How it will work</h2>
<ol class="steps">
<li>Text a photo of a gift's box.</li>
<li>Get the batteries, tools, charging, assembly and app setup it needs, and a clear question when something can't be read, instead of a guess.</li>
<li>Every gift joins one shopping list and one plan for tonight. Tell it what you already own and it works out what's left to buy.</li>
</ol>
<p>No app. No signup. It never buys anything for you.</p>

<h2>What is live today</h2>
<div class="card">
<ul class="state">
<li><span class="yes">Live:</span> this page and a storage health check at <a href="/api/health">/api/health</a>.</li>
<li><span class="no">Not yet:</span> texting, the web test, and the recent-activity feed.</li>
</ul>
<p>Nothing on this page is sample data or a made-up result.</p>
</div>

<h2 id="privacy">Privacy</h2>
<div class="card">
<p><strong>This page</strong> sets no cookies, runs no analytics and collects nothing about you.</p>
<p><strong>When texting opens</strong> (planned, not live): you text first and can send DELETE to erase your gift list or STOP to end the conversation at any time. Please don't send photos of children; this is for adults. The text message provider may keep messages under its own policy, so we can't promise it keeps none.</p>
</div>
</main>
<footer>Version ${esc(version)} · Built by Kingan Logic for NERDCONF Merry Shipmas 2026.</footer>
</div>
</body>
</html>
`;
}
