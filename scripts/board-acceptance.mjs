#!/usr/bin/env node
// Browser acceptance for the Christmas Eve Board UI (Shelled design + Claude Code integration repairs).
//
// WHAT THIS IS: a FIXTURE test. It bundles the REAL Worker board routes (src/worker/board.ts), the REAL board view and
// action logic (src/core) and the REAL generated UI (src/board/ui.ts), serves them from a local Node HTTP server with an
// in-memory household (built by the real core from invented fixture extractions), and drives genuine Chromium with
// playwright-core. Faults (failed saves, delays, expiry, revocation) are injected at the HTTP layer.
// WHAT THIS IS NOT: production evidence. No Durable Object, no Linq, no real household, no deployed Worker.
// The same UI against real workerd + Durable Objects is covered by `E2E_BROWSER=1 node scripts/e2e-local.mjs`.
//
// Usage: node scripts/board-acceptance.mjs [--screens <dir>]
import { build } from "esbuild";
import { chromium, webkit, firefox, devices } from "playwright-core";
import { createServer } from "node:https";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // test only: Node fetch to our own self-signed localhost server (section 11)
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const screensDir = process.argv.includes("--screens") ? resolve(process.argv[process.argv.indexOf("--screens") + 1]) : null;
const work = mkdtempSync(join(tmpdir(), "bni-board-acc-"));
// The page is served over HTTPS (self-signed, test-only) because production is HTTPS and the session cookie is Secure + __Host-.
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(work, "k.pem"), "-out", join(work, "c.pem"), "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1"], { stdio: "ignore" });
const TLS = { key: readFileSync(join(work, "k.pem")), cert: readFileSync(join(work, "c.pem")) };

await build({
  stdin: {
    contents: `
      export { handleBoard } from "./src/worker/board";
      export { BOARD_ORIGIN, PUBLIC_ORIGIN } from "./src/site";
      export { emptyState, handleEvent, boardView, applyBoardAction } from "./src/core";
      export { newSecret, sha256Hex } from "./src/board/session";
      export { BOARD_HTML, BOARD_JS } from "./src/board/ui";
      export * as fx from "./test/fixtures/extractions";`,
    resolveDir: root, loader: "ts",
  },
  bundle: true, platform: "node", format: "esm", target: "node22", outfile: join(work, "bundle.mjs"), logLevel: "error",
});
const B = await import(pathToFileURL(join(work, "bundle.mjs")).href);
if (B.BOARD_HTML === null || B.BOARD_JS === null) { console.error("src/board/ui.ts is not imported (BOARD_HTML/BOARD_JS null). Run scripts/board-import.mjs --write first."); process.exit(2); }

// ---------------------------------------------------------------- fixture household + fake chat storage
const SALT = "acceptance-test-salt";
const chats = new Map();
const faults = { statuses: [], failActions: 0, actionDelay: 0, getDelay: 0, maxActive: 0, active: 0, actions: [], gets: 0 };

function fixtureState({ empty = false } = {}) {
  let s = B.emptyState();
  if (empty) return s;
  const noInfo = { ...B.fx.glowGlobe, product_name: "Star Projector Lamp", model_or_identifier_if_visible: "SP-9", batteries: [], question_for_user: "If it needs batteries, send the back or side of the box." };
  [B.fx.roboPup, B.fx.turboCar, B.fx.glowGlobe, noInfo].forEach((f, i) => { s = B.handleEvent(s, { eventId: `acc-${i}`, kind: "photo", extraction: f }, { lookup: false }).state; });
  s.inventory = { AA: 2 };
  s.gifts[0].sourcePage = { url: "https://example.com/robo-pup/manual", host: "example.com", region: "US" };
  s.gifts[1].sourcePage = { url: "http://insecure.example.com/x", host: "insecure.example.com", region: null }; // http: must NOT become a link
  s.gifts[2].sourcePage = { url: "javascript:alert(1)", host: "x", region: null }; // must NOT become a link
  return s;
}
async function newChat(opts = {}) {
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const secret = B.newSecret();
  const c = { id, secret, hash: await B.sha256Hex(secret), state: fixtureState(opts), live: true, expiresAt: Date.now() + (opts.ttlMs ?? 3600_000) };
  chats.set(id, c);
  return c;
}
const env = {
  BOARD_ENABLED: "1", LOCAL_TEST_MODE: "1", ID_SALT: SALT,
  CHAT: { getByName: (n) => {
    const c = chats.get(n);
    const ok = (h) => c && c.live && c.hash === h && c.expiresAt > Date.now();
    return {
      boardCheck: async (h) => (ok(h) ? c.expiresAt : null),
      boardRead: async (h) => (ok(h) ? B.boardView(c.state) : null),
      boardWrite: async (h, a) => { if (!ok(h)) return { ok: false, error: "unauthorized" }; const r = B.applyBoardAction(c.state, a); return r.ok ? { ok: true, view: B.boardView(c.state) } : r; },
    };
  } },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let recordTap = false;
const tapRequests = [];
const server = createServer(TLS, async (req, res) => {
  try {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const branded = req.headers.host === `127.0.0.1:${port}`;
    const url = (branded ? B.PUBLIC_ORIGIN : base) + req.url;
    if (recordTap) tapRequests.push({ branded, path: req.url, referrer: req.headers.referer ?? "" });
    if (req.url === "/.webmcp/bridge.js") {
      res.writeHead(200, { "content-type": "text/javascript" });
      res.end("window.fixtureBridgeLoaded = true;");
      return;
    }
    const isAction = req.url === "/api/board/action" && req.method === "POST";
    if (isAction) {
      faults.active++; faults.maxActive = Math.max(faults.maxActive, faults.active);
      faults.actions.push({ body: body.toString(), t: Date.now() });
      try {
        if (faults.actionDelay) await sleep(faults.actionDelay);
        if (faults.failActions > 0) { faults.failActions--; res.writeHead(503, { "content-type": "application/json" }); res.end('{"error":"down"}'); return; }
      } finally { faults.active--; }
    }
    if (req.url === "/api/board" && req.method === "GET") { faults.gets++; if (faults.getDelay) await sleep(faults.getDelay); }
    const r = await B.handleBoard(new Request(url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body }), env);
    const h = {}; r.headers.forEach((v, k) => { if (k !== "set-cookie") h[k] = v; });
    const sc = r.headers.getSetCookie(); if (sc.length) h["set-cookie"] = sc;
    if (isAction) faults.statuses.push(r.status);
    if (branded && h.location?.startsWith(B.BOARD_ORIGIN + "/")) h.location = base + h.location.slice(B.BOARD_ORIGIN.length);
    if (branded && h["content-type"]?.startsWith("text/html")) {
      const bridge = brand + "/.webmcp/bridge.js";
      const policy = h["content-security-policy"];
      const target = policy.includes("script-src-elem ") ? /script-src-elem [^;]+/ : /script-src [^;]+/;
      h["content-security-policy"] = policy.replace(target, (sources) => sources + " " + bridge);
      const html = (await r.text()).replace("<head>", `<head><script type="module" async src="${bridge}"></script>`);
      res.writeHead(r.status, h); res.end(html); return;
    }
    res.writeHead(r.status, h); res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const port = server.address().port;
const base = `https://localhost:${port}`;
const brand = `https://127.0.0.1:${port}`;

// ---------------------------------------------------------------- tiny test harness
let pass = 0, fail = 0; const failures = [];
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok   ${name}`); } else { fail++; failures.push(name); console.log(`  FAIL ${name}${detail ? `  [${detail}]` : ""}`); } };
const section = (s) => console.log(`\n${s}`);
const browser = await chromium.launch({ args: ["--no-sandbox"] });
console.log(`Chromium ${browser.version()} · ${base} · fixture households only (not production evidence)`);

async function session(chat, { width = 1024, height = 900, hasTouch = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch, ignoreHTTPSErrors: true });
  const noise = { console: [], errors: [], csp: [], origins: new Set(), blocked: [] };
  await ctx.route(/^https?:\/\/(?!localhost:|127\.0\.0\.1:)/, (r) => { noise.blocked.push(r.request().url()); r.abort(); }); // never reach merryshipmas /u.js or anything external
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") noise.console.push(m.text()); });
  page.on("pageerror", (e) => noise.errors.push(String(e)));
  page.on("request", (r) => noise.origins.add(new URL(r.url()).origin));
  await page.addInitScript(() => { document.addEventListener("securitypolicyviolation", (e) => (window.__csp = (window.__csp || []).concat(e.violatedDirective))); });
  await page.goto(`${base}/b/${chat.id}.${chat.secret}`);
  return { ctx, page, noise };
}
const ready = (page) => page.waitForSelector("#panel-gifts .gift-card, #panel-gifts p.quiet:not(:has-text('Loading'))");
const status = (page) => page.locator("#status").innerText();
const savedAfter = (page) => page.waitForFunction(() => /^Saved$/.test(document.querySelector("#status").textContent.trim()), null, { timeout: 5000 });
const tab = async (page, name) => { await page.click(`#tab-${name}`); await page.waitForSelector(`#panel-${name}:not([hidden])`); };
const setOwned = async (page, item, v) => { const i = page.locator(`#panel-shopping input[data-key="owned:${item}"]`); await i.fill(String(v)); await i.press("Tab"); };
const anyPrivateLeft = (page) => page.evaluate(() => /Robo-Pup|Turbo|Glow Globe|Star Projector|AA batteries|screwdriver/i.test(document.body.innerText));
const buyText = (r) => (r.needed > 0 ? (r.unresolvedGifts.length ? (r.toBuy > 0 ? `at least ${r.toBuy}` : "none so far") : String(r.toBuy)) : r.unresolvedGifts.length ? "unknown" : "—");
const settle = (page) => page.waitForFunction(() => !/Saving/.test(document.querySelector("#status").textContent), null, { timeout: 5000 });

// ---------------------------------------------------------------- 1. populated views = the real backend contract
section("1. Populated Gifts view (real board view, real UI)");
{
  const chat = await newChat();
  const { ctx, page, noise } = await session(chat);
  await ready(page);
  const view = B.boardView(chat.state);
  // Exercise the real private print controls without opening a platform print dialog.
  await page.evaluate(()=>{window.print=()=>{window.printedSheet=document.getElementById("printout").innerText||document.getElementById("printout").textContent}});
  await page.locator("#print-guide").click();
  const printed=await page.evaluate(()=>window.printedSheet||"");
  check("private guide includes the actual first gift and setup section",printed.includes(view.gifts[0].name)&&printed.includes("Setup and evidence"));
  await page.locator("#print-supplies").click();
  const safe=await page.evaluate(()=>window.printedSheet||"");
  check("helper sheet excludes all product names and source links",safe.includes("Supplies to find")&&view.gifts.every(g=>!safe.includes(g.name))&&!safe.includes("https://"));
  await page.emulateMedia({media:"print"});
  check("print layout includes only the selected document",await page.locator("#printout").isVisible()&&!await page.locator("main").isVisible());
  await page.emulateMedia({media:"screen"});
  await page.evaluate(()=>window.dispatchEvent(new Event("afterprint")));
  check("after printing the temporary document is cleared",await page.locator("#printout").textContent()==="");

  check("redirected to the clean /board URL (no token in the address bar)", new URL(page.url()).pathname === "/board" && !page.url().includes(chat.secret));
  const cards = page.locator("#panel-gifts .gift-card");
  check("one card per gift", (await cards.count()) === view.gifts.length && view.gifts.length === 4, String(await cards.count()));
  const names = await cards.locator("h3").allInnerTexts();
  check("gift names come from the real view", JSON.stringify(names) === JSON.stringify(view.gifts.map((g) => g.name)), JSON.stringify(names));
  // readiness uses the LIST rule per gift: >=1 requirement and all ready
  const readyCount = view.gifts.filter((g) => g.requirements.length > 0 && g.requirements.every((r) => r.state === "ready")).length;
  const line = await page.locator("#readiness .readiness-line").innerText();
  check(`readiness line is per gift (${readyCount} of ${view.gifts.length}), not requirement counts`, line.replace(/\s+/g, " ").includes(`${readyCount} of ${view.gifts.length} ready`), line);
  for (const g of view.gifts) {
    const want = g.requirements.length === 0 ? "Nothing found yet" : g.requirements.some((r) => r.state === "needs_action") ? "Needs action" : g.requirements.some((r) => r.state === "unresolved") ? "Still to check" : "Ready";
    const got = await cards.nth(g.number - 1).locator(".badge").first().innerText();
    check(`gift ${g.number} (${g.name}) badge "${want}"`, got === want, got);
  }
  const g1 = cards.nth(0);
  const t1 = await g1.innerText();
  check("identifier shown", t1.includes(view.gifts[0].identifier));
  check("requirement text, state word and source shown (state is not colour-only)", /Needs action/.test(t1) && /AA batteries/.test(t1) && /read from the box/.test(t1), t1.slice(0, 200));
  const link = g1.locator("a.source-link");
  check("https source page is a safe link", (await link.count()) === 1 && (await link.getAttribute("href")) === "https://example.com/robo-pup/manual" && (await link.getAttribute("target")) === "_blank" && /noopener/.test(await link.getAttribute("rel")) && /noreferrer/.test(await link.getAttribute("rel")) && /example\.com/.test(await link.innerText()));
  check("http: and javascript: source pages are not links", (await cards.nth(1).locator("a").count()) === 0 && (await cards.nth(2).locator("a").count()) === 0);
  const withQuestion = view.gifts.find((g) => g.question);
  check("pending question is shown prominently", !!withQuestion && (await cards.nth(withQuestion.number - 1).locator(".question").innerText()).includes(withQuestion.question), withQuestion ? "" : "fixture has no question");
  check("wordmark is not a link to /", (await page.locator(".wordmark").evaluate((n) => n.tagName)) === "SPAN" && (await page.locator("a[href='/']").count()) === 0);
  check("no HTML injection: names are text", (await page.locator("#panel-gifts script, #panel-gifts img").count()) === 0);
  check("no console errors, page errors or CSP violations", noise.console.length === 0 && noise.errors.length === 0 && ((await page.evaluate(() => window.__csp || [])).length === 0), JSON.stringify([noise.console, noise.errors]));
  check("only same-origin requests were made (external hosts, incl. merryshipmas, never contacted)", [...noise.origins].every((o) => o === base) && noise.blocked.length === 0, JSON.stringify([...noise.origins, ...noise.blocked]));
  check("no browser storage used", (await page.evaluate(() => localStorage.length + sessionStorage.length)) === 0 && (await page.evaluate(() => document.cookie)) === "");
  await ctx.close();
}

// ---------------------------------------------------------------- 2. shopping + inventory
section("2. Shopping list: AA 2 -> 4 -> 12, tools, unresolved AAA, input validation");
{
  const chat = await newChat();
  const { ctx, page } = await session(chat);
  await ready(page); await tab(page, "shopping");
  const rowOf = (item) => page.locator(`#panel-shopping tr:has(input[data-key="owned:${item}"])`);
  const v0 = B.boardView(chat.state);
  const aa = v0.shopping.find((s) => s.item === "AA");
  check("AA row uses the authoritative needed/owned/toBuy", /AA/.test(await rowOf("AA").innerText()) && (await rowOf("AA").locator("td.remaining").innerText()) === buyText(aa) && (await page.locator('input[data-key="owned:AA"]').inputValue()) === "2", JSON.stringify(aa));
  const aaa = v0.shopping.find((s) => s.item === "AAA");
  if (aaa) {
    const rt = await rowOf("AAA").innerText();
    check("unresolved AAA is flagged as still unknown, never silently zero", /still unknown/.test(rt) && /Gift \d/.test(rt), rt.replace(/\s+/g, " "));
  } else check("fixture has an AAA row", false);
  for (const n of [4, 12]) {
    await setOwned(page, "AA", n); await savedAfter(page);
    check(`AA owned -> ${n}: persisted to household state`, chat.state.inventory.AA === n, JSON.stringify(chat.state.inventory));
    const vv = B.boardView(chat.state).shopping.find((s) => s.item === "AA");
    check(`AA owned ${n}: UI input and "to buy" match the backend (toBuy ${vv.toBuy})`, (await page.locator('input[data-key="owned:AA"]').inputValue()) === String(n) && (await rowOf("AA").locator("td.remaining").innerText()) === buyText(vv));
  }
  // validation: nothing invalid is ever sent; blank must not delete the entry
  const sent0 = faults.actions.length;
  for (const bad of ["", "-1", "1.5", "10001"]) {
    const i = page.locator('input[data-key="owned:AA"]');
    await i.fill(bad); await i.press("Tab");
    await sleep(60);
  }
  check("blank / negative / fractional / over-limit input is not sent (blank cannot delete the entry)", faults.actions.length === sent0 && chat.state.inventory.AA === 12, `${faults.actions.length - sent0} sent`);
  check("invalid entry is kept visible with a message", /whole number/.test(await status(page)));
  // tool toggle
  await page.locator('input[data-key="owned:AA"]').fill("12"); // restore input
  const tool = page.locator('button[data-key="tool:phillips screwdriver"]');
  check("tool starts not owned", (await tool.getAttribute("aria-pressed")) === "false");
  await tool.click(); await savedAfter(page);
  check("tool toggled on and persisted", (await page.locator('button[data-key="tool:phillips screwdriver"]').getAttribute("aria-pressed")) === "true" && B.boardView(chat.state).tools.find((t) => t.name === "phillips screwdriver").owned === true);
  await page.locator('button[data-key="tool:phillips screwdriver"]').click(); await savedAfter(page);
  check("tool toggled off and persisted", B.boardView(chat.state).tools.find((t) => t.name === "phillips screwdriver").owned === false);
  await ctx.close();
}

// Installation choices use the same persisted stock as SHOP and the private Board.
for (const width of [390,1280]) {
  const chat = await newChat();
  const {ctx,page} = await session(chat,{width,hasTouch:width===390});
  await ready(page);
  const install = (choice) => page.locator('button[data-key="installation-1-'+choice+'"]').click();
  await install("drawer");
  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("Check the battery"));
  check(width+" insufficient drawer keeps the private session open", chat.state.inventory.AA===2 && !chat.state.gifts[0].installation);
  await install("separate"); await savedAfter(page);
  check(width+" separate batteries fulfill the gift without consuming drawer AA",chat.state.inventory.AA===2 && chat.state.gifts[0].installation?.source==="separate");
  await install("undo"); await savedAfter(page);
  await tab(page,"shopping"); await setOwned(page,"AA",6); await savedAfter(page);
  await tab(page,"gifts"); await install("drawer"); await savedAfter(page);
  check(width+" actual drawer cells are consumed",chat.state.inventory.AA===2 && chat.state.gifts[0].installation?.cells.AA===4);
  await install("undo"); await savedAfter(page);
  check(width+" undo restores four counted cells exactly once",chat.state.inventory.AA===6 && !chat.state.gifts[0].installation);
  await ctx.close();
}

// ---------------------------------------------------------------- 3. tonight
section("3. Tonight: label-associated checkboxes, authoritative counts, done state");
{
  const chat = await newChat();
  const { ctx, page } = await session(chat);
  await ready(page); await tab(page, "tonight");
  const v = B.boardView(chat.state);
  const rows = page.locator("#panel-tonight label.task-row");
  check("one row per backend prep job (view.tonight.jobs)", (await rows.count()) === v.tonight.jobs.length && v.tonight.jobs.length > 0, `${await rows.count()} vs ${v.tonight.jobs.length}`);
  check("open-job count and estimated minutes come from the backend, marked as an estimate", (await page.locator("#panel-tonight .section-heading").innerText()).includes(`${v.tonight.openCount} job`) && (v.tonight.estimatedMinutes === 0 || /estimate/i.test(await page.locator("#panel-tonight").innerText())));
  const first = v.tonight.jobs[0];
  const box = page.locator(`#panel-tonight input[data-key="prep:${first.giftNumber}:${first.job}"]`);
  const lbl = await rows.first().boundingBox(); const cb = await box.boundingBox();
  check("whole row is a >=44px tap target; checkbox >=24px", lbl.height >= 44 && cb.width >= 24 && cb.height >= 24, JSON.stringify({ lbl, cb }));
  await rows.first().locator("span").click(); // click the label TEXT: must toggle through <label>
  await savedAfter(page);
  const after = B.boardView(chat.state).tonight;
  check("clicking the label text completes the job and persists", after.jobs[0].done === true && after.openCount === v.tonight.openCount - 1);
  check("checkbox reflects the saved state", await page.locator(`#panel-tonight input[data-key="prep:${first.giftNumber}:${first.job}"]`).isChecked());
  for (const j of after.jobs.filter((j) => !j.done)) { await page.locator(`#panel-tonight input[data-key="prep:${j.giftNumber}:${j.job}"]`).check(); await savedAfter(page); }
  const done = B.boardView(chat.state);
  check("all done -> celebration, and it mentions unresolved gifts instead of claiming everything is ready", done.tonight.openCount === 0 && /All the preparation jobs are done/.test(await page.locator("#panel-tonight .celebration").innerText()) && (done.counts.unresolved === 0 || /still need a check/.test(await page.locator("#panel-tonight .celebration").innerText())));
  await ctx.close();
}

// ---------------------------------------------------------------- 4. failed save + retry
section("4. Failed save keeps the input; Retry re-sends the same action once");
{
  const chat = await newChat();
  const { ctx, page } = await session(chat);
  await ready(page); await tab(page, "shopping");
  faults.failActions = 1; const n0 = faults.actions.length;
  await setOwned(page, "AA", 9);
  await page.waitForSelector("#status button.retry");
  check("failure message + Retry offered", /Could not save/.test(await status(page)));
  check("typed value preserved after the failure", (await page.locator('input[data-key="owned:AA"]').inputValue()) === "9" && chat.state.inventory.AA === 2);
  check("failed control is marked not saved", (await page.locator('input[data-key="owned:AA"]').getAttribute("aria-invalid")) === "true");
  await page.click("#status button.retry"); await savedAfter(page);
  const sent = faults.actions.slice(n0).map((a) => JSON.parse(a.body));
  check("retry re-sent the identical set action (2 attempts total, same payload)", sent.length === 2 && JSON.stringify(sent[0]) === JSON.stringify(sent[1]) && sent[1].qty === 9, JSON.stringify(sent));
  check("saved exactly once: owned AA is 9, not 18", chat.state.inventory.AA === 9);
  // failure then a different edit: failed value still preserved
  faults.failActions = 1; await setOwned(page, "AA", 5); await page.waitForSelector("#status button.retry");
  await tab(page, "tonight"); const j = B.boardView(chat.state).tonight.jobs[0];
  await page.locator(`#panel-tonight input[data-key="prep:${j.giftNumber}:${j.job}"]`).check(); await savedAfter(page).catch(() => {}); await settle(page);
  await tab(page, "shopping");
  check("an earlier failed entry survives later successful saves", (await page.locator('input[data-key="owned:AA"]').inputValue()) === "5");
  await ctx.close();
}

// ---------------------------------------------------------------- 5. concurrency
section("5. Concurrent edits are serialized, ordered and never reverted by stale responses");
{
  const chat = await newChat();
  const { ctx, page } = await session(chat);
  await ready(page); await tab(page, "shopping");
  faults.actionDelay = 250; faults.maxActive = 0; const n0 = faults.actions.length;
  await setOwned(page, "AA", 3); await setOwned(page, "AA", 6); await setOwned(page, "AA", 7);
  await page.locator('button[data-key="tool:phillips screwdriver"]').click();
  await tab(page, "tonight"); const j = B.boardView(chat.state).tonight.jobs[0];
  await page.locator(`#panel-tonight input[data-key="prep:${j.giftNumber}:${j.job}"]`).check();
  await savedAfter(page); faults.actionDelay = 0;
  const sent = faults.actions.slice(n0).map((a) => JSON.parse(a.body));
  check("never more than one write in flight at the server", faults.maxActive === 1, `max ${faults.maxActive}`);
  check("writes arrived in the order the user made them", JSON.stringify(sent.map((s) => s.type === "owned" ? s.qty : s.type)) === JSON.stringify([3, 6, 7, "tool", "prep"]), JSON.stringify(sent));
  const v = B.boardView(chat.state);
  check("final household state has every edit (AA 7, tool owned, job done)", v.inventory.AA === 7 && v.tools.find((t) => t.name === "phillips screwdriver").owned && v.tonight.jobs.find((x) => x.giftNumber === j.giftNumber && x.job === j.job).done);
  await tab(page, "shopping");
  check("UI shows the final values, not an intermediate one", (await page.locator('input[data-key="owned:AA"]').inputValue()) === "7" && (await page.locator('button[data-key="tool:phillips screwdriver"]').getAttribute("aria-pressed")) === "true");
  // stale item -> 404 -> refresh instead of a broken state
  const chat2 = await newChat(); const s2 = await session(chat2);
  await ready(s2.page); await tab(s2.page, "tonight");
  const jb = B.boardView(chat2.state).tonight.jobs[0];
  chat2.state.gifts = chat2.state.gifts.filter((g) => g.number !== jb.giftNumber); // gift removed by text REMOVE in the meantime
  await s2.page.locator(`#panel-tonight input[data-key="prep:${jb.giftNumber}:${jb.job}"]`).check();
  await s2.page.waitForFunction((n) => !document.querySelector(`#panel-tonight input[data-gift="${n}"]`), jb.giftNumber, { timeout: 5000 });
  check("a job removed in the chat meanwhile: board refreshes and says so", /changed in your chat/.test(await status(s2.page)));
  await s2.ctx.close(); await ctx.close();
}

// ---------------------------------------------------------------- 6. empty
section("6. Empty household");
{
  const chat = await newChat({ empty: true });
  const { ctx, page } = await session(chat);
  await ready(page);
  check("gifts empty state", /No gifts yet/.test(await page.locator("#panel-gifts").innerText()));
  check("empty household has no misleading readiness count", (await page.locator("#readiness").innerText()) === "");
  await tab(page, "shopping"); check("shopping empty state, no table", /Nothing to shop for yet/.test(await page.locator("#panel-shopping").innerText()) && (await page.locator("#panel-shopping table").count()) === 0);
  await tab(page, "tonight"); const t = await page.locator("#panel-tonight").innerText();
  check("tonight empty state is not a celebration", /Nothing to prepare yet/.test(t) && (await page.locator(".celebration").count()) === 0, t);
  await ctx.close();
}

// ---------------------------------------------------------------- 7. expiry / revocation
{
  const chat = await newChat({ empty: true });
  const extraction = { ...B.fx.glowGlobe, batteries: [{ type: "AA", count: 3, included: "yes", evidence: "3 AA batteries included", source: "manufacturer" }] };
  chat.state = B.handleEvent(chat.state, { eventId: "included-fixture", kind: "photo", extraction }).state;
  const { ctx, page } = await session(chat, { width: 375, height: 667 });
  await ready(page);
  const req = await page.locator(".req").first().innerText();
  check("included battery quantity, inclusion and maker attribution are visible together", /3 × AA batteries — included in the box/.test(req) && /maker's site, confirmed/.test(req));
  await tab(page, "shopping");
  check("included batteries let the shopper skip the store run", /skip the store run/.test(await page.locator("#panel-shopping").innerText()));
  await tab(page, "tonight");
  check("a confirmed ready gift has a ready-to-wrap outcome", /ready to wrap/.test(await page.locator("#panel-tonight").innerText()));
  await ctx.close();
}
section("7. Expired and revoked sessions clear every private panel");
{
  const chat = await newChat();
  const { ctx, page } = await session(chat);
  await ready(page); await tab(page, "shopping");
  chat.live = false; // owner texted DELETE / BOARD rotated the link
  await setOwned(page, "AA", 8);
  await page.waitForFunction(() => /expired|no longer available/.test(document.querySelector("#panel-gifts").innerText), null, { timeout: 5000 });
  check("401 on a write ends the session", true);
  check("no gift, shopping or tonight data left anywhere in the page", !(await anyPrivateLeft(page)));
  check("shopping/tonight panels and readiness are empty", (await page.locator("#panel-shopping").innerText()) === "" && (await page.locator("#panel-tonight").innerText()) === "" && (await page.locator("#readiness").innerText()) === "");
  check("write was rejected server-side (AA unchanged)", chat.state.inventory.AA === 2);
  await ctx.close();
  const chat2 = await newChat({ ttlMs: 2500 });
  const s = await session(chat2);
  await ready(s.page);
  const t0 = Date.now();
  await s.page.waitForFunction(() => /expired/.test(document.querySelector("#panel-gifts").innerText), null, { timeout: 6000 });
  check("the page clears itself at the link's expiry time with no interaction", Date.now() - t0 < 4500 && !(await anyPrivateLeft(s.page)));
  await s.ctx.close();
  const chat3 = await newChat();
  const s3 = await session(chat3); await ready(s3.page);
  chat3.live = false; await s3.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const noop = await s3.page.evaluate(() => document.visibilityState);
  await s3.page.reload();
  check("reloading a revoked session shows the generic invalid-link page, no data", /doesn't work/.test(await s3.page.locator("body").innerText()) && !(await anyPrivateLeft(s3.page)), noop);
  await s3.ctx.close();
}

// ---------------------------------------------------------------- 8. sign out
section("8. Sign out: immediate clear, cookie gone, no late restore");
{
  const chat = await newChat();
  const { ctx, page } = await session(chat);
  await ready(page); await tab(page, "shopping");
  await page.click("#signout");
  check("private data gone immediately", !(await anyPrivateLeft(page)) && /signed out/i.test(await page.locator("#panel-gifts").innerText()));
  await sleep(200);
  const r = await ctx.request.get(`${base}/api/board`);
  check("server session is closed (401 with the browser's own cookies)", r.status() === 401);
  await page.reload();
  check("reloading shows the invalid-link page", /doesn't work/.test(await page.locator("body").innerText()));
  await ctx.close();

  // in-flight write + in-flight refresh when signing out must not bring data back
  const c2 = await newChat(); const s2 = await session(c2); await ready(s2.page); await tab(s2.page, "shopping");
  faults.actionDelay = 600; faults.getDelay = 600;
  await setOwned(s2.page, "AA", 11);
  await s2.page.evaluate(() => Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }));
  await s2.page.click("#signout");
  await sleep(1500); faults.actionDelay = 0; faults.getDelay = 0;
  check("late write/refresh responses do not restore private data", !(await anyPrivateLeft(s2.page)) && (await s2.page.locator("#panel-shopping").innerText()) === "" && (await s2.page.locator("#panel-tonight").innerText()) === "");
  await s2.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await sleep(300);
  check("returning to the tab after sign-out does not reload the board", !(await anyPrivateLeft(s2.page)));
  await s2.ctx.close();

  const c3 = await newChat(); const s3 = await session(c3); await ready(s3.page);
  faults.getDelay = 500; await s3.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); // starts a refresh
  await s3.page.click("#signout"); await sleep(1200); faults.getDelay = 0;
  check("sign-out during a refresh leaves nothing behind", !(await anyPrivateLeft(s3.page)));
  await s3.ctx.close();
}

// ---------------------------------------------------------------- 9. mobile 320px
section("9. Mobile layout at 320px");
{
  const chat = await newChat();
  const { ctx, page } = await session(chat, { width: 320, height: 700, hasTouch: true });
  await ready(page);
  const firstRequirement = await page.locator(".gift-card .req").first().boundingBox();
  check("first requirement fits on the first 320px-wide screen", firstRequirement && firstRequirement.y + firstRequirement.height <= 568, Math.round(firstRequirement?.y ?? -1));
  for (const name of ["gifts", "shopping", "tonight"]) {
    await tab(page, name);
    const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    check(`${name}: no horizontal overflow at 320px`, m.sw <= m.cw, JSON.stringify(m));
    if (screensDir) { mkdirSync(screensDir, { recursive: true }); await page.screenshot({ path: join(screensDir, `board-320-${name}.png`), fullPage: true }); }
  }
  await tab(page, "shopping");
  check("'Needed' information stays visible on mobile (inside the item cell)", (await page.locator("#panel-shopping tbody tr").first().locator(".needs").isVisible()) && /needs \d/.test(await page.locator("#panel-shopping tbody tr").first().locator(".needs").innerText()));
  const small = await page.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll("button, input[type=number], label.task-row, a")) {
      const b = el.getBoundingClientRect(); if (!b.width) continue;
      if (b.height < 44 - 0.5 || b.width < 44 - 0.5) bad.push(`${el.tagName}.${el.className} ${Math.round(b.width)}x${Math.round(b.height)}`);
    }
    return bad;
  });
  const allowedSmallLinks = small.filter((s) => !/^A\./.test(s));
  check("buttons, inputs and task rows are >=44px in both dimensions", allowedSmallLinks.length === 0, allowedSmallLinks.join("; "));
  await tab(page, "tonight");
  const cb = await page.locator("#panel-tonight input[type=checkbox]").first().boundingBox();
  check("prep checkbox is larger than the original 24px", cb.width >= 28 && cb.height >= 28, JSON.stringify(cb));
  await tab(page, "gifts");
  if (screensDir) { await ctx.close(); const w = await session(await newChat(), { width: 1024, height: 900 }); await ready(w.page); for (const name of ["gifts", "shopping", "tonight"]) { await tab(w.page, name); await w.page.screenshot({ path: join(screensDir, `board-1024-${name}.png`), fullPage: true }); } await w.ctx.close(); } else await ctx.close();
}

// ---------------------------------------------------------------- 10. keyboard
section("10. Keyboard operation");
{
  const chat = await newChat();
  const { ctx, page } = await session(chat);
  await ready(page);
  await page.focus("#tab-gifts");
  await page.keyboard.press("ArrowRight");
  check("ArrowRight moves to Shopping List and focuses it", (await page.evaluate(() => document.activeElement.id)) === "tab-shopping" && (await page.locator("#tab-shopping").getAttribute("aria-selected")) === "true" && (await page.locator("#panel-shopping").isVisible()));
  await page.keyboard.press("End");
  check("End moves to Tonight", (await page.evaluate(() => document.activeElement.id)) === "tab-tonight" && (await page.locator("#panel-tonight").isVisible()));
  await page.keyboard.press("ArrowRight");
  check("ArrowRight wraps to Gifts", (await page.evaluate(() => document.activeElement.id)) === "tab-gifts");
  await page.keyboard.press("ArrowLeft");
  check("ArrowLeft wraps back to Tonight; only the active tab is in the tab order", (await page.evaluate(() => document.activeElement.id)) === "tab-tonight" && (await page.evaluate(() => [...document.querySelectorAll(".tab")].filter((t) => t.tabIndex === 0).length)) === 1);
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight"); // shopping
  await page.keyboard.press("Tab"); // panel (tabindex 0) then controls
  const reach = [];
  for (let i = 0; i < 6; i++) { reach.push(await page.evaluate(() => (document.activeElement.dataset && document.activeElement.dataset.key) || document.activeElement.id || document.activeElement.tagName)); await page.keyboard.press("Tab"); }
  check("Tab reaches the owned-quantity input and the tool button in the shopping panel", reach.some((r) => /^owned:/.test(r)) && reach.some((r) => /^tool:/.test(r)), reach.join(","));
  const tool = page.locator('button[data-key="tool:phillips screwdriver"]');
  await tool.focus(); await page.keyboard.press("Enter"); await savedAfter(page);
  check("Enter on the tool button toggles and saves", B.boardView(chat.state).tools.find((t) => t.name === "phillips screwdriver").owned === true);
  const ring = await page.locator('button[data-key="tool:phillips screwdriver"]').evaluate((e) => { e.focus(); const c = getComputedStyle(e); return { w: c.outlineWidth, s: c.outlineStyle, c: c.outlineColor }; });
  check("focus ring is visible, 3px, dark evergreen (not the old pale gold)", ring.s === "solid" && ring.w === "3px" && ring.c === "rgb(29, 77, 58)", JSON.stringify(ring));
  await tab(page, "tonight");
  const j = B.boardView(chat.state).tonight.jobs[0];
  const cb = page.locator(`#panel-tonight input[data-key="prep:${j.giftNumber}:${j.job}"]`);
  await cb.focus(); await page.keyboard.press("Space"); await savedAfter(page);
  check("Space on a prep checkbox toggles and saves", B.boardView(chat.state).tonight.jobs[0].done === true);
  check("focus stays on the control after the board re-renders", (await page.evaluate(() => document.activeElement && document.activeElement.dataset && document.activeElement.dataset.key)) === `prep:${j.giftNumber}:${j.job}`);
  await ctx.close();
}

// ---------------------------------------------------------------- 11. headers
section("11. Response privacy headers (served by the real Worker route)");
{
  const chat = await newChat();
  const ex = await fetch(`${base}/b/${chat.id}.${chat.secret}`, { redirect: "manual" });
  const ck = ex.headers.getSetCookie()[0].split(";")[0];
  const pg = await fetch(`${base}/board`, { headers: { cookie: ck } });
  const csp = pg.headers.get("content-security-policy");
  check("/board: no-store, no-referrer, noindex, strict CSP", pg.status === 200 && /no-store/.test(pg.headers.get("cache-control")) && pg.headers.get("referrer-policy") === "no-referrer" && /noindex/.test(pg.headers.get("x-robots-tag")) && /script-src 'nonce-[\w-]+' 'strict-dynamic'/.test(csp) && /default-src 'none'/.test(csp) && !/unsafe-eval|unsafe-inline.*script/.test(csp.replace(/style-src[^;]*/, "")));
  const html = await pg.text();
  check("page has no external URL, inline script or inline handler", !/https?:\/\//.test(html) && !/<script(?![^>]*src=)/.test(html) && !/\son[a-z]+=/i.test(html));
  const js = await (await fetch(`${base}/board.js`)).text();
  check("script has no storage, beacon, eval or external URL", !/localStorage|sessionStorage|indexedDB|sendBeacon|eval\(|new Function|https?:\/\//.test(js.replace(/https:'/g, "")));
}

// ---------------------------------------------------------------- 12. the link is opened from ANOTHER app/site (a text message), in every engine
section("12. Link opened from another site or app (externally initiated navigation), fresh browser contexts");
{
  const ext = createServer(TLS, (req, res) => {
    const to = new URL(req.url, "https://x").searchParams.get("to") ?? "";
    res.writeHead(200, { "content-type": "text/html" });
    // stands in for the messaging app: a different site that links to the board and (for the attack tests) tries cross-site requests
    res.end(`<!doctype html><title>messages</title><a id="go" href="${to.replace(/"/g, "&quot;")}">Open your Christmas Eve board</a>`);
  });
  await new Promise((ok) => ext.listen(0, "127.0.0.1", ok));
  const extUrl = `https://127.0.0.1:${ext.address().port}`;
  const engines = [["Chromium desktop", chromium, {}], ["Chromium mobile (Pixel 7)", chromium, devices["Pixel 7"]], ["WebKit mobile (iPhone 14)", webkit, devices["iPhone 14"]], ["Firefox desktop", firefox, {}]];
  const linkOf = (c) => `${base}/b/#${c.id}.${c.secret}`;
  const tapFrom = async (page, link) => { await page.goto(extUrl); await page.locator("#go").evaluate((a, href) => { a.href = href; }, link); await page.click("#go"); await page.waitForLoadState("load"); await sleep(400); await page.waitForLoadState("load"); };
  const boardUp = (page) => page.waitForSelector("#panel-gifts .gift-card", { timeout: 4000 }).then(() => true, () => false);
  const invalid = async (page) => { await page.waitForLoadState("load"); return /doesn.t work|not valid|no longer/i.test(await page.locator("body").innerText()); };
  for (const [label, type, dev] of engines) {
    let b; try { b = await type.launch({ args: type === chromium ? ["--no-sandbox"] : [] }); } catch (e) { check(`${label}: engine available`, false, String(e).split("\n")[0]); continue; }
    const mk = async () => { const c = await b.newContext({ ...dev, ignoreHTTPSErrors: true }); await c.route(/^https?:\/\/(?!localhost:|127\.0\.0\.1:)/, (r) => r.abort()); return [c, await c.newPage()]; };
    const chat = await newChat();
    let [c1, p1] = await mk();
    tapRequests.length = 0;
    recordTap = true;
    await tapFrom(p1, `${brand}/b/#${chat.id}.${chat.secret}`);
    recordTap = false;
    check(`${label}: the capability reaches no board-server URL or referrer`, tapRequests.some((r) => r.path === "/api/board/session") && !tapRequests.some((r) => (r.path + r.referrer).includes(chat.secret)));
    const up = await boardUp(p1);
    check(`${label}: tapping the link from another site opens the board (fresh context)`, up, up ? "" : `landed on ${new URL(p1.url()).pathname}: ${(await p1.locator("body").innerText()).slice(0, 60).replace(/\s+/g, " ")}`);
    check(`${label}: address bar is the clean /board (no token)`, !up || (new URL(p1.url()).pathname === "/board" && !p1.url().includes(chat.secret)));
    check(`${label}: branded fragment crosses to the private origin with only the fixed entry requested on the brand`,
      new URL(p1.url()).origin === base && tapRequests.filter((r) => r.branded).map((r) => r.path).join() === "/b/");
    const privatePage = () => p1.evaluate(() => document.scripts.length === 1 && window.fixtureBridgeLoaded !== true &&
      !document.querySelector('script[src$="/.webmcp/bridge.js"]'));
    check(`${label}: authenticated household is on the origin without the zone module`, up && await privatePage());
    await p1.goto(brand + "/b/");
    await p1.waitForFunction(() => document.getElementById("message")?.textContent.includes("full link"));
    check(`${label}: the anonymous entry also arrives on the private origin`, p1.url() === base + "/b/" && await privatePage());
    await c1.clearCookies();
    await tapFrom(p1, `${brand}/b/${chat.id}.${chat.secret}`);
    check(`${label}: a previously issued path link opens a fresh private-host session`, await boardUp(p1) && p1.url() === base + "/board");
    if (up) {
      await p1.click("#signout"); await sleep(200);
      check(`${label}: after sign-out the session is closed`, (await p1.evaluate(async () => (await fetch("/api/board")).status)) === 401);
      await tapFrom(p1, linkOf(chat));
      check(`${label}: the same link works again after sign-out (valid until it expires)`, await boardUp(p1));
      // cross-site attacks while signed in: nothing may be read or changed
      const before = JSON.stringify(chat.state.inventory); const st0 = faults.statuses.length;
      await p1.goto(`${extUrl}/?to=${encodeURIComponent(base)}`);
      const attack = await p1.evaluate(async (b) => {
        const out = {};
        try { const r = await fetch(`${b}/api/board`, { credentials: "include" }); out.readStatus = r.status; out.read = await r.text(); } catch { out.read = "blocked"; }
        try { await fetch(`${b}/api/board/action`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "owned", item: "AA", qty: 99 }) }); out.json = "sent"; } catch { out.json = "blocked"; }
        try { await fetch(`${b}/api/board/action`, { method: "POST", mode: "no-cors", credentials: "include", headers: { "content-type": "text/plain" }, body: JSON.stringify({ type: "owned", item: "AA", qty: 99 }) }); out.plain = "sent"; } catch { out.plain = "blocked"; }
        return out;
      }, base);
      const f = await p1.evaluate((b) => { const fm = document.createElement("form"); fm.method = "POST"; fm.action = `${b}/api/board/action`; fm.enctype = "text/plain"; const i = document.createElement("input"); i.name = '{"type":"owned","item":"AA","qty":98,"x":"'; i.value = '"}'; fm.appendChild(i); document.body.appendChild(fm); setTimeout(() => fm.submit(), 0); return "submitted"; }, base);
      await sleep(400);
      check(`${label}: another site cannot read the board data (CORS blocks it)`, attack.read === "blocked" && !/Robo-Pup/.test(JSON.stringify(attack)));
      check(`${label}: another site cannot change the household (JSON fetch, text/plain fetch, form POST)`, JSON.stringify(chat.state.inventory) === before && !faults.statuses.slice(st0).includes(200), `${f} ${JSON.stringify(faults.statuses.slice(st0))}`);
    }
    await c1.close();
    // rotation: texting BOARD again replaces the link
    const chat2 = await newChat(); const old = linkOf(chat2);
    const newSecretValue = B.newSecret(); chat2.hash = await B.sha256Hex(newSecretValue);
    [c1, p1] = await mk(); await tapFrom(p1, old);
    check(`${label}: a rotated (replaced) link shows the link-not-valid page`, !(await boardUp(p1)) && await invalid(p1));
    await tapFrom(p1, `${base}/b/#${chat2.id}.${newSecretValue}`);
    check(`${label}: the new link works`, await boardUp(p1));
    await c1.close();
    // expired link
    const chat3 = await newChat(); chat3.expiresAt = Date.now() - 1000;
    [c1, p1] = await mk(); await tapFrom(p1, linkOf(chat3));
    check(`${label}: an expired link shows the link-not-valid page`, !(await boardUp(p1)) && await invalid(p1));
    await c1.close();
    // forged cookie
    const chat4 = await newChat();
    [c1, p1] = await mk();
    await c1.addCookies([{ name: "__Host-bni_board", value: `${chat4.id}.${"a".repeat(64)}.9999999999999.${"b".repeat(64)}`, url: base, secure: true, httpOnly: true }]);
    await p1.goto(`${base}/board`);
    check(`${label}: a forged session cookie is rejected`, !(await boardUp(p1)) && (await p1.evaluate(async () => (await fetch("/api/board")).status)) === 401);
    await c1.close(); await b.close();
  }
  ext.close();
}

await browser.close();
server.close();
rmSync(work, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed (fixture households; not production evidence)`);
if (fail) { console.log("FAILED:\n - " + failures.join("\n - ")); process.exit(1); }
