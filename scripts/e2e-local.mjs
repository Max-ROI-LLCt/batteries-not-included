#!/usr/bin/env node
// Local END-TO-END test in the real Workers runtime (workerd via `wrangler dev --local`).
// A signed Standard-Webhooks request goes through the real Worker -> real SQLite Durable Object -> alarm ->
// processor, talking to LOCAL MOCKS of Linq (send/typing/attachments), the Linq CDN and Azure OpenAI.
// Everything is fake and local: fake keys, fake sender (Ofcom drama number), no network beyond 127.0.0.1.
// This proves wiring and idempotency. It is NOT live proof: nothing here touched Linq, Azure or Cloudflare.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash, createHmac } from "node:crypto";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(root + "/");
const { Webhook } = require("standardwebhooks");

const WH_SECRET = "whsec_" + Buffer.from("local-e2e-secret-not-real-0123456789").toString("base64");
const ADMIN = "e".repeat(48);
const LINE = "+15555550123"; // fictional 555 line, local only
const SENDER = "+447700900123"; // Ofcom drama range
const MOCK_PORT = 8795, DEV_PORT = 8796;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0]);

const EXTRACTION = {
  product_name: "Robo-Pup Walker", model_or_identifier_if_visible: "RP-200", identified: true,
  batteries: [{ type: "AA", count: 4, included: "no", evidence: "Requires 4 x AA batteries (not included)" }],
  tools: [], other_items: [], charge_needed: "no", account_or_app_setup: "no", assembly: "no",
  estimated_prep_minutes: null, question_for_user: null, prep_evidence: { charge: "", setup: "", assemble: "" },
};

// ---- local stand-in for Luxor (Connect JSON over HTTP): runs the REAL in-VM parser with real python3. Proves our client in workerd, not Luxor. ----
const PARSER_PY = /String\.raw`([\s\S]*)`;/.exec(readFileSync(path.join(root, "src/luxor/parser-source.ts"), "utf8"))[1];
const luxor = { sessions: 0, terminated: 0, writes: 0, runs: 0, failRun: false, createBodies: [], dataAuth: [], controlAuth: [], dir: mkdtempSync(path.join(tmpdir(), "bni-e2e-luxor-")), state: "RUNNING" };
const lenv = (flags, obj) => { const p = Buffer.from(JSON.stringify(obj)); const h = Buffer.alloc(5); h[0] = flags; h.writeUInt32BE(p.length, 1); return Buffer.concat([h, p]); };
// ---- E2E_EXEC=1: the Worker talks to a local stand-in for the full-Node executor (signed requests; real parser) instead of the fetch client ----
const EXEC_MODE = process.env.E2E_EXEC === "1";
const EXEC_SECRET = "e2e-exec-secret";
function execHandler(req, res, raw) {
  if (req.url !== "/exec") return false;
  const body = raw.toString();
  const ts = String(req.headers["x-bni-ts"] ?? "");
  const want = createHmac("sha256", EXEC_SECRET).update(`${ts}.${body}`).digest("hex");
  const out = (st, o) => { res.writeHead(st, { "content-type": "application/json" }); res.end(JSON.stringify(o)); return true; };
  luxor.execCalls = (luxor.execCalls ?? 0) + 1;
  if (req.headers["x-bni-sig"] !== want || Math.abs(Date.now() / 1000 - Number(ts)) > 60) return out(401, { error: "unauthorized" });
  const r = JSON.parse(body);
  const bytes = Buffer.from(r.bytes, "base64");
  if (createHash("sha256").update(bytes).digest("hex") !== r.sha256) return out(400, { error: "sha_mismatch" });
  luxor.sessions++; luxor.terminated++;
  const id = "sess-exec-" + luxor.sessions;
  if (luxor.failRun) return out(200, { ok: false, reason: "sandbox_unavailable", stage: "execfail:internal", closed: { sessionId: id, verified: "terminated" } });
  writeFileSync(path.join(luxor.dir, "parse.py"), PARSER_PY); writeFileSync(path.join(luxor.dir, "doc.bin"), bytes);
  const stdout = execFileSync("python3", ["-I", path.join(luxor.dir, "parse.py"), path.join(luxor.dir, "doc.bin")], { encoding: "utf8", timeout: 20000 });
  const j = JSON.parse(stdout.trim().split("\n").pop());
  return out(200, { ok: true, rejected: 0, findings: j.findings.map((f) => ({ type: f.type, count: f.count, included: f.included, quote: f.quote })), closed: { sessionId: id, verified: "terminated" },
    provenance: { sha256: j.sha256, bytes: j.bytes, retrievedAt: new Date().toISOString(), mode: "transfer", parser: j.parser, engine: j.engine, sessionId: id, vmMs: 900, finalUrl: r.finalUrl } });
}
function luxorHandler(req, res, raw) {
  if (execHandler(req, res, raw)) return true;
  const url = req.url ?? "";
  const m = /^\/tenki\.sandbox\.v1\.(SandboxService|SandboxSessionDataPlaneService)\/(\w+)$/.exec(url);
  if (!m) return false;
  const [, svc, method] = m;
  const stream = (req.headers["content-type"] ?? "").startsWith("application/connect+json");
  const json = (o, st = 200) => { res.writeHead(st, { "content-type": "application/json" }); res.end(JSON.stringify(o)); return true; };
  if (svc === "SandboxService") {
    luxor.controlAuth.push(req.headers["authorization"]);
    if (req.headers["authorization"] !== "Bearer fake-luxor") return json({ code: "unauthenticated" }, 401);
    const body = stream ? null : JSON.parse(raw.toString() || "{}");
    if (method === "CreateSession") { luxor.sessions++; luxor.createBodies.push(body); return json({ session: { id: "sess-e2e-" + luxor.sessions, state: "SESSION_STATE_RUNNING" }, dataPlaneEndpoint: `http://127.0.0.1:${MOCK_PORT}`, credential: { credential: "cert-e2e" } }); }
    if (method === "TerminateSession") { luxor.terminated++; luxor.state = "TERMINATED"; return json({}); }
    if (method === "GetSession") return json({ session: { id: "x", state: luxor.state === "TERMINATED" ? "SESSION_STATE_TERMINATED" : "SESSION_STATE_RUNNING" } });
    return json({ code: "unimplemented" }, 404);
  }
  luxor.dataAuth.push({ cert: req.headers["x-tenki-session-cert"], auth: req.headers["authorization"] ?? null });
  if (req.headers["x-tenki-session-cert"] !== "cert-e2e" || req.headers["authorization"]) return json({ code: "unauthenticated" }, 401);
  if (method === "WriteFile") { luxor.writes++; const r = JSON.parse(raw.toString()).request; writeFileSync(path.join(luxor.dir, path.basename(r.path)), Buffer.from(r.content, "base64")); return json({}); }
  if (method === "Run") {
    luxor.runs++;
    const len = raw.readUInt32BE(1); const start = JSON.parse(raw.subarray(5, 5 + len).toString()).frame.start;
    const [cmd, ...a] = start.cmd;
    let stdout = "", exitCode = 0;
    if (luxor.failRun) { res.writeHead(200, { "content-type": "application/connect+json" }); res.end(lenv(2, { error: { code: "internal", message: "x" } })); return true; }
    if (cmd === "python3" && a[0] !== "-m") {
      writeFileSync(path.join(luxor.dir, "parse.py"), PARSER_PY);
      try { stdout = execFileSync("python3", a.map((x) => (x.startsWith("/home/tenki/bni/") ? path.join(luxor.dir, path.basename(x)) : x)), { encoding: "utf8", timeout: 20000 }); } catch { exitCode = 1; }
    }
    const parts = [lenv(0, { frame: { started: {} } })];
    if (stdout) parts.push(lenv(0, { frame: { stdout: Buffer.from(stdout).toString("base64") } }));
    parts.push(lenv(0, { frame: { exit: { exitCode, timedOut: false } } }), lenv(2, {}));
    res.writeHead(200, { "content-type": "application/connect+json" }); res.end(Buffer.concat(parts)); return true;
  }
  return json({ code: "unimplemented" }, 404);
}

// ---- mocks ----
const mock = { visionMode: "full", pageHasQuote: true, search: 0, pages: 0, linq: [], azure: 0, media: 0, deletes: [], typing: 0, failNextSend: 0, azureStatus: 200 };
const server = createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks);
    if (luxorHandler(req, res, raw)) return;
    const body = raw.toString();
    const url = req.url ?? "";
    if (req.method === "GET" && url.startsWith("/media/")) { mock.media++; res.writeHead(200, { "content-type": "image/jpeg" }); return res.end(JPEG); }
    if (req.method === "GET" && url.startsWith("/page/")) {
      mock.pages++;
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(mock.pageHasQuote ? "<html><h1>Zeta Widget Brain Rot Brian</h1><p>Model ZW-21</p><p>Batteries 3 &times; AA required, included</p></html>" : "<html><p>Zeta Widget Brain Rot Brian, model ZW-21. No battery specification.</p></html>");
    }
    if (req.method === "POST" && url.endsWith("/responses") && body.includes("web_search_preview")) {
      mock.search++;
      const claim = { product_match: "exact", product_name: "Zeta Widget Brain Rot Brian", source_url: `http://127.0.0.1:${MOCK_PORT}/page/zeta`, source_type: "retailer",
        identified: true, model_or_identifier_if_visible: null, batteries: [{ type: "AA", count: 3, included: "yes", evidence: "Batteries 3 × AA required, included" }],
        tools: [], other_items: [], charge_needed: "unknown", account_or_app_setup: "unknown", assembly: "unknown", estimated_prep_minutes: null, question_for_user: null, prep_evidence: { charge: "", setup: "", assemble: "" } };
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(claim) }] }], usage: { input_tokens: 9000, output_tokens: 150 } }));
    }
    if (req.method === "POST" && url.endsWith("/responses")) {
      mock.azure++;
      if (mock.azureStatus !== 200) { res.writeHead(mock.azureStatus, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { code: "x", message: "x" } })); }
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(mock.visionMode === "noinfo" ? { ...EXTRACTION, product_name: "Zeta Widget Brian", model_or_identifier_if_visible: "ZW-21", batteries: [], charge_needed: "unknown" } : EXTRACTION) }] }], usage: { input_tokens: 1700, output_tokens: 120 } }));
    }
    if (req.method === "POST" && /\/chats\/[^/]+\/messages$/.test(url)) {
      let j = {}; try { j = JSON.parse(body); } catch { /* ignore */ }
      if (mock.failNextSend > 0) { mock.failNextSend--; mock.linq.push({ failed: true, key: j?.message?.idempotency_key }); res.writeHead(503, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { status: 503, code: 4004, message: "try later" }, success: false })); }
      mock.linq.push({ failed: false, key: j?.message?.idempotency_key, text: (j?.message?.parts ?? []).map((p) => p.value).join("\n"), override: j?.override_optout === true, chat: url });
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ chat_id: decodeURIComponent(url.match(/\/chats\/([^/]+)\/messages$/)[1]), message: { id: "m" + mock.linq.length } }));
    }
    if (req.method === "POST" && /\/chats\/[^/]+\/typing$/.test(url)) { mock.typing++; res.writeHead(204); return res.end(); }
    if (req.method === "DELETE" && /\/attachments\//.test(url)) { mock.deletes.push(url.split("/").pop()); res.writeHead(204); return res.end(); }
    res.writeHead(404); res.end();
  });
});
await new Promise((r) => server.listen(MOCK_PORT, "127.0.0.1", r));

// ---- harness ----
let failed = 0, total = 0;
const check = (name, ok, detail = "") => { total++; if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  [${detail}]` : ""}`); };
const sent = () => mock.linq.filter((m) => !m.failed);
async function waitFor(cond, ms = 20000) { const end = Date.now() + ms; while (Date.now() < end) { if (cond()) return true; await sleep(100); } return cond(); }

let n = 0;
const base = `http://127.0.0.1:${DEV_PORT}`;
function event(parts, over = {}, line = LINE) {
  n++;
  return { event_type: "message.received", webhook_version: "2026-02-03", event_id: `evt_local_${n}_${Date.now()}`, ...over,
    data: { direction: "inbound", chat: { id: "chat_local_1", is_group: false, owner_handle: { handle: line } }, sender_handle: { handle: SENDER, is_me: false }, parts } };
}
async function post(ev, { sign = true } = {}) {
  const raw = JSON.stringify(ev);
  const headers = { "content-type": "application/json" };
  if (sign) {
    const ts = new Date();
    headers["webhook-id"] = "msg_" + n; headers["webhook-timestamp"] = String(Math.floor(ts.getTime() / 1000));
    headers["webhook-signature"] = new Webhook(WH_SECRET).sign("msg_" + n, ts, raw);
  }
  const t0 = Date.now();
  const res = await fetch(`${base}/linq/webhook`, { method: "POST", headers, body: raw });
  return { status: res.status, json: await res.json().catch(() => null), ms: Date.now() - t0 };
}
const text = (t) => [{ type: "text", value: t }];
const media = (host = `127.0.0.1:${MOCK_PORT}`) => [{ type: "media", id: "att_" + n, url: `http://${host}/media/box.jpg`, mime_type: "image/jpeg", size_bytes: JPEG.length }];

const vars = {
  LOCAL_TEST_MODE: "1", LOCAL_LINQ_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`, LOCAL_MEDIA_HOSTS: `127.0.0.1:${MOCK_PORT}`,
  AZURE_OPENAI_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`, AZURE_OPENAI_DEPLOYMENT: "local-mock", AZURE_OPENAI_API_KEY: "fake-azure",
  ...(EXEC_MODE ? { CHECK_EXECUTOR_URL: `http://127.0.0.1:${MOCK_PORT}/exec`, CHECK_EXEC_SECRET: EXEC_SECRET } : { CHECK_EXECUTOR_URL: "", LUXOR_API_KEY: "fake-luxor", LOCAL_LUXOR_BASE_URL: `http://127.0.0.1:${MOCK_PORT}` }), CHECK_MODE: "on", LINQ_API_KEY: "fake-linq", LINQ_WEBHOOK_SECRET: WH_SECRET, ID_SALT: "local-e2e-salt", LINQ_PHONE_NUMBER: LINE, OPS_TOKEN: ADMIN, BOARD_ENABLED: "1",
};
const args = ["dev", "--local", "--ip", "127.0.0.1", "--port", String(DEV_PORT), "--persist-to", `/tmp/bni-e2e-${process.pid}`, ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`])];
const child = spawn(path.join(root, "node_modules/.bin/wrangler"), args, { cwd: root, env: { ...process.env, WRANGLER_SEND_METRICS: "false", NO_COLOR: "1", CI: "1" }, stdio: ["ignore", "pipe", "pipe"], detached: true });
let log = ""; child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d));
const exited = new Promise((r) => child.on("exit", r));

try {
  let up = false;
  for (const end = Date.now() + 90000; Date.now() < end && child.exitCode === null;) {
    try { const r = await fetch(`${base}/api/health`); if (r.status === 200) { up = true; break; } } catch { /* not yet */ }
    await sleep(500);
  }
  check("wrangler dev (local) is up", up, up ? "" : log.slice(-400));
  if (!up) throw new Error("no dev server");

  // 1. rejection paths
  const un = await post(event(text("START")), { sign: false });
  check("unsigned webhook -> 401, nothing sent", un.status === 401 && sent().length === 0);
  const other = await post(event(text("START"), {}, "+15555550999"));
  check("event for a different line -> 200 ignored, nothing sent", other.status === 200 && other.json?.ignored === "other_line" && sent().length === 0);
  const group = event(text("START")); group.data.chat.is_group = true;
  check("group chat -> ignored", (await post(group)).json?.ignored === "group_or_unknown");

  // 2. START
  const start = event(text("START"));
  const rs = await post(start);
  check("signed START -> 200 queued, acknowledged quickly", rs.status === 200 && rs.json?.outcome === "queued" && rs.ms < 1500, `${rs.ms}ms`);
  check("START: full welcome sent through the processor (alarm)", await waitFor(() => sent().some((m) => m.key?.includes(start.event_id) && /DELETE/.test(m.text))));
  check("START reply: plain text, explains privacy/DELETE/STOP", /DELETE/.test(sent().map((m) => m.text).join(" ")) && /STOP/.test(sent().map((m) => m.text).join(" ")));
  check("replies went to the inbound chat id and carry event-derived idempotency keys", sent().every((m) => /chat_local_1/.test(m.chat) && m.key?.includes(start.event_id)));
  const afterStart = sent().length;

  // 3. duplicate delivery of the same event
  const dup = await post(start);
  await sleep(1500);
  check("duplicate delivery of the same event_id sends nothing more", dup.status === 200 && sent().length === afterStart, `outcome=${dup.json?.outcome}`);

  // 4. photo -> gift
  const base0 = { azure: mock.azure, media: mock.media, sent: sent().length };
  const photo = event(media());
  const t0 = Date.now();
  const rp = await post(photo);
  check("signed photo -> 200 queued", rp.status === 200 && rp.json?.outcome === "queued", `${rp.ms}ms`);
  check("photo: replies arrive", await waitFor(() => sent().length >= base0.sent + 2));
  const photoMs = Date.now() - t0;
  const photoText = sent().slice(base0.sent).map((m) => m.text).join("\n");
  check("photo: typing indicator, one media fetch, exactly one vision call", mock.typing >= 1 && mock.media === base0.media + 1 && mock.azure === base0.azure + 1);
  check("photo: reply names the gift and the evidence-backed battery need", /Robo-Pup/i.test(photoText) && /AA/.test(photoText), photoText.replace(/\n/g, " | ").slice(0, 160));
  check("photo: inbound attachment deleted after processing", await waitFor(() => mock.deletes.includes(photo.data.parts[0].id)));
  console.log(`      (local mock round trip receipt->replies: ${photoMs} ms; NOT a live latency)`);


  // 4b. photo whose box says nothing about power -> automatic lookup with page verification
  mock.visionMode = "noinfo";
  const lbase = { sent: sent().length, search: mock.search, pages: mock.pages, azure: mock.azure };
  const lp = event(media());
  await post(lp);
  check("no-info photo: immediate 'checking online' reply, then a sourced result", await waitFor(() => sent().length >= lbase.sent + 2 && sent().slice(lbase.sent).some((m) => /AA/.test(m.text))));
  const ltexts = sent().slice(lbase.sent).map((m) => m.text);
  check("lookup: first reply is the short 'checking online' note", /checking online/i.test(ltexts[0] ?? ""), (ltexts[0] ?? "").slice(0, 100));
  check("lookup: ran exactly one search, fetched the cited page itself, one vision call", mock.search === lbase.search + 1 && mock.pages === lbase.pages + 1 && mock.azure === lbase.azure + 1);
  check("lookup: result is attributed to its source, carries the verified requirement, corrects the name", /from a retailer listing/.test(ltexts.join(" ")) && /3 AA batteries — included/.test(ltexts.join(" ")) && /3|AA/.test(ltexts.join(" ")) && /Zeta Widget Brain Rot Brian/.test(ltexts.join(" ")), ltexts.join(" | ").replace(/\n/g, " / ").slice(0, 200));
  check("lookup: no internal 'UNKNOWN' wording reaches the user", !/unknown/i.test(ltexts.join(" ")));
  const lkeys = sent().slice(lbase.sent).map((m) => m.key);
  check("lookup: reply keys are distinct and the second stage has its own key", new Set(lkeys).size === lkeys.length && lkeys.some((k) => k.includes(":lookup")));
  // same box but the page does NOT contain the model's quote -> only a qualified estimate, never confirmed
  mock.pageHasQuote = false;
  const l2 = { sent: sent().length };
  await post(event(media()));
  check("unverifiable claim: reply says it could not be confirmed on the page", await waitFor(() => sent().length >= l2.sent + 2) && /couldn't confirm it on the page/i.test(sent().slice(l2.sent).map((m) => m.text).join(" ")));
  mock.visionMode = "full"; mock.pageHasQuote = true;

  // 5. LIST reflects state
  const before = sent().length;
  await post(event(text("LIST")));
  check("LIST shows the gift", await waitFor(() => sent().length > before) && /Robo-Pup/i.test(sent().slice(before).map((m) => m.text).join(" ")));

  // 6. redelivery of the PHOTO event after it completed: no new vision call
  const azBefore = mock.azure, sBefore = sent().length;
  await post(photo);
  await sleep(1500);
  check("late redelivery of a completed photo event: no new vision call, no new reply", mock.azure === azBefore && sent().length === sBefore);

  const photoOps = await fetch(base + "/ops/photos", { headers: { authorization: "Bearer " + ADMIN } });
  const trace = await photoOps.json();
  const added = trace.stages?.find(row => row.stage === "persist" && row.result === "added");
  const steps = trace.stages?.filter(row => row.trace === added?.trace).map(row => row.stage) ?? [];
  check("ops: a photo has an end-to-end trace through persistence", photoOps.ok && ["declared","sniffed","size","budget","provider","schema","persist"].every(s => steps.includes(s)));
  check("ops: photo traces contain only operational fields", trace.stages?.length > 0 && trace.stages.every(row =>
    Object.keys(row).every(k => ["ts","trace","stage","result","http","ms","attempt"].includes(k))) &&
    !JSON.stringify(trace).includes("/media/") && !JSON.stringify(trace).includes("Robo-Pup"));

  // 7. send failure then success: same idempotency key retried, one vision call
  mock.failNextSend = 1;
  const az2 = mock.azure, s2 = sent().length;
  const flaky = event(media());
  await post(flaky);
  check("transient send failure is retried and then delivered", await waitFor(() => sent().length >= s2 + 2, 30000));
  const fkeys = mock.linq.filter((m) => m.key?.includes(flaky.event_id));
  const failedKey = fkeys.find((m) => m.failed)?.key;
  check("the failed send was retried with the SAME idempotency key", !!failedKey && fkeys.some((m) => !m.failed && m.key === failedKey));
  check("the retry did not repeat the vision call", mock.azure === az2 + 1);
  const goodKeys = fkeys.filter((m) => !m.failed).map((m) => m.key);
  check("no reply key was delivered twice", new Set(goodKeys).size === goodKeys.length);

  // 8. unsafe media host
  const az3 = mock.azure;
  const badHost = event(media("localhost:" + MOCK_PORT));
  const repliesTo = ev => sent().filter(message => message.key?.includes(ev.event_id));
  await post(badHost);
  check("media from a non-allowlisted host: never fetched, user asked to resend", await waitFor(() => repliesTo(badHost).length > 0) && mock.azure === az3);

  // Keep the simulated outage active until the reply for this specific photo arrives.
  mock.azureStatus = 500;
  const outage = event(media());
  await post(outage);
  check("vision provider down: honest 'can't read photos' reply", await waitFor(() => repliesTo(outage).some(message => /can't read|couldn't read|try again|resend|send it again/i.test(message.text)),30000));
  mock.azureStatus = 200;

  // 10. metrics (read-only ops, token-gated)
  const m = await (await fetch(`${base}/ops/metrics`, { headers: { authorization: `Bearer ${ADMIN}` } })).json();
  check("receipt-to-reply latency recorded in the aggregate store (photo + vision)", m?.photo?.n >= 1 || JSON.stringify(m).includes("photo"), JSON.stringify(m).slice(0, 200));

  // 10a. CHECK: the maker's page parsed inside a (local stand-in) sandbox, in workerd, through the real processor and Durable Object
  {
    const cb = { sent: sent().length, sessions: luxor.sessions, pages: mock.pages };
    const ck = event(text("CHECK 2"));
    await post(ck);
    check("CHECK: progress message, then the sandbox result", await waitFor(() => repliesTo(ck).length >= 3, 30000));
    const ctexts = repliesTo(ck).map((m) => m.text);
    check("CHECK: first reply is the short progress note", /^Checking gift 2/.test(ctexts[0] ?? ""), (ctexts[0] ?? "").slice(0, 90));
    check("CHECK: result states the retailer listing said 3 AA included and that it matches the list", /Checked in an isolated sandbox: the retailer listing/.test(ctexts.join(" ")) && /3 AA batteries \(included\)/.test(ctexts.join(" ")) && /matches your list/.test(ctexts.join(" ")), ctexts.join(" | ").replace(/\n/g, " / ").slice(0, 220));
    check("CHECK: exactly one sandbox, one document write, one parser run, session terminated", luxor.sessions === cb.sessions + 1 && (EXEC_MODE || (luxor.writes >= 1 && luxor.runs >= 2)) && luxor.terminated >= 1, `sessions=${luxor.sessions} terminated=${luxor.terminated} ops=${JSON.stringify((await (await fetch(`${base}/ops/checks`, { headers: { authorization: `Bearer ${ADMIN}` } })).json()).checks?.at(-1) ?? null)}`);
    const cbody = luxor.createBodies.at(-1) ?? {};
    if (!EXEC_MODE) check("CHECK: the sandbox was created closed to inbound and (transfer mode) outbound, with no env or secrets", cbody.allowInbound === false && cbody.allowOutbound === false && !("env" in cbody) && !JSON.stringify(cbody).includes("fake-"), JSON.stringify(cbody).slice(0, 160));
    if (!EXEC_MODE) check("CHECK: the API key reached only the control plane; the session cert only the data plane", luxor.controlAuth.every((a) => a === "Bearer fake-luxor") && luxor.dataAuth.every((d) => d.cert === "cert-e2e" && d.auth === null));
    const ckeys = sent().slice(cb.sent).map((m) => m.key);
    check("CHECK: reply keys are distinct, the result stage has its own key", new Set(ckeys).size === ckeys.length && ckeys.some((k) => k.includes(":check:")));
    // redelivery of the same CHECK message: no second sandbox, no second reply
    const sc = luxor.sessions, s5 = sent().length;
    await post(ck); await sleep(2000);
    check("CHECK: a redelivered CHECK event starts no second sandbox and sends nothing", luxor.sessions === sc && sent().length === s5);
    // a sandbox failure is explicit and still cleans up
    luxor.failRun = true;
    const t1 = luxor.terminated, s6 = sent().length;
    await post(event(text("CHECK 2")));
    check("CHECK: sandbox failure -> explicit message, list unchanged, session still terminated", await waitFor(() => sent().length >= s6 + 2, 30000) && /couldn't finish the sandbox check/.test(sent().slice(s6).map((m) => m.text).join(" ")) && luxor.terminated > t1);
    luxor.failRun = false;
    const ops = await (await fetch(`${base}/ops/checks`, { headers: { authorization: `Bearer ${ADMIN}` } })).json();
    check("ops: /ops/checks has content-free rows (one ok, one failed with a stage) and never the key", ops.checks?.length >= 2 && ops.checks.some((c) => c.ok && c.terminated === "terminated") && ops.checks.some((c) => !c.ok && (EXEC_MODE ? /^exec:execfail/ : /data_Run/).test(c.stage ?? "")) && !JSON.stringify(ops).includes("fake-luxor"), JSON.stringify(ops).slice(0, 240));
  }

  // 10b. public feed: genuine, generic, leaks nothing
  const feed = await (await fetch(`${base}/api/turns`)).json();
  const ftext = JSON.stringify(feed);
  check("public feed has real, generic lines for the activity above", feed.live === true && feed.turns.length > 0 && feed.turns.length <= 5, `${feed.turns.length} turns`);
  check("public feed never contains product names, message text, evidence, ids or the sender", !/Robo-Pup|Zeta|Widget|AA|LIST|START|evt_local|7700|chat_local|127\.0\.0\.1/.test(ftext), ftext.slice(0, 200));
  check("public feed shows genuine reply latency from real replies", /Replied in \d+\.\d s/.test(ftext) && feed.stats.replies > 0);
  const nBefore = (await (await fetch(`${base}/api/turns`)).json()).turns.length;
  await post(event(text("MIRROR OFF")));
  check("MIRROR OFF acknowledged", await waitFor(() => /hidden from the public feed/.test(sent().at(-1)?.text ?? "")));
  const t1 = JSON.stringify((await (await fetch(`${base}/api/turns`)).json()).turns);
  await post(event(text("LIST"))); await post(event(media()));
  await waitFor(() => false, 2500);
  const t2 = JSON.stringify((await (await fetch(`${base}/api/turns`)).json()).turns);
  check("after MIRROR OFF nothing new appears in the public feed", t1 === t2, `before=${nBefore}`);

  // 10b. Christmas Eve Board backend (no UI yet): link by text, cookie exchange, state, write, revocation
  const b0 = sent().length;
  await post(event(text("BOARD")));
  check("BOARD: a private link is sent on the isolated Worker host", await waitFor(() => sent().length > b0 && sent().slice(b0).some((m) => /https:\/\/batteries-not-included\.t-logandavis\.workers\.dev\/b\/#[0-9a-f]{32}\.[A-Za-z0-9_-]{43}/.test(m.text))));
  const link = sent().slice(b0).map((m) => m.text.match(/\/b\/#[0-9a-f]{32}\.[A-Za-z0-9_-]{43}/)?.[0]).find(Boolean);
  const ex = await fetch(`${base}/api/board/session`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify(link.split("#")[1]) });
  const ck = (ex.headers.get("set-cookie") ?? "").split(";")[0];
  check("fragment exchanges in a POST for a private cookie", ex.status === 204 && !ex.headers.has("location") && /^__Host-bni_board=/.test(ck) && !JSON.stringify([...ex.headers]).includes(link.split(".")[1]));
  const bv = await (await fetch(`${base}/api/board`, { headers: { cookie: ck } })).json();
  check("board shows the same gifts as LIST (real workerd Durable Object state)", Array.isArray(bv.view?.gifts) && bv.view.gifts.length >= 1 && /Robo-Pup/.test(JSON.stringify(bv.view.gifts)), JSON.stringify(bv).slice(0, 120));
  const wr = await fetch(`${base}/api/board/action`, { method: "POST", headers: { cookie: ck, origin: base, "content-type": "application/json" }, body: JSON.stringify({ type: "owned", item: "AA", qty: 7 }) });
  const wj = await wr.json();
  check("board write persists to the same chat state", wr.status === 200 && wj.view?.inventory?.AA === 7);
  const b1 = sent().length;
  await post(event(text("SHOP")));
  check("text SHOP reflects the board change", await waitFor(() => sent().length > b1) && /you have 7/.test(sent().slice(b1).map((m) => m.text).join(" ")));
  const storeRequest = event(text("What should I pick up?"));
  await post(storeRequest);
  const storeReply = () => sent().find((m) => m.key?.includes(storeRequest.event_id))?.text ?? "";
  const confirmedAA = wj.view.gifts.flatMap((g) => g.requirements).filter((r) => r.key === "battery:AA" && r.resolution === "confirmed" && r.detail !== "included in the box").reduce((sum, r) => sum + r.count, 0);
  check("forwardable store list uses the board inventory through the messaging webhook", await waitFor(() => storeReply().includes("Shopping list")) && storeReply().includes(`Pick up ${confirmedAA - 7} × AA batteries`) && !/Robo-Pup|Zeta|https?:/.test(storeReply()));
  // 10c. E2E_BROWSER=1: the REAL generated board page in genuine Chromium against this real workerd + Durable Object household
  if (process.env.E2E_BROWSER === "1") {
    const { chromium } = await import("playwright-core");
    const br = await chromium.launch({ args: ["--no-sandbox"] });
    const ctx = await br.newContext({ viewport: { width: 390, height: 800 } });
    const seen = [], bad = [];
    await ctx.route(/^https?:\/\/(?!localhost:|127\.0\.0\.1:)/, (r) => { bad.push(r.request().url()); r.abort(); });
    const page = await ctx.newPage();
    page.on("console", (m) => { if (["error", "warning"].includes(m.type())) seen.push(m.text()); });
    page.on("pageerror", (e) => seen.push(String(e)));
    await page.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => (window.__csp = (window.__csp || []).concat(e.violatedDirective))));
    const bbase = base.replace("127.0.0.1", "localhost");
    // The link is tapped from ANOTHER site (stands in for the messaging app): this is how a parent opens it, and it is what broke with SameSite=Strict.
    const extSrv = createServer((rq, rs) => { rs.writeHead(200, { "content-type": "text/html" }); rs.end(`<!doctype html><a id="go" href="${bbase}${link}">Open your board</a>`); });
    await new Promise((ok) => extSrv.listen(8797, "127.0.0.1", ok));
    await page.goto("http://127.0.0.1:8797/");
    await page.click("#go");
    await page.waitForSelector("#panel-gifts .gift-card", { timeout: 10000 });
    extSrv.close();
    check("BROWSER: tapping the link from another site opens the board (cookie survives the redirect), real household's gift shown (workerd + Durable Object)", /Robo-Pup/.test(await page.locator("#panel-gifts").innerText()) && new URL(page.url()).pathname === "/board");
    await page.click("#tab-shopping");
    check("BROWSER: owned AA shows the value saved earlier through the API (7)", (await page.locator('input[data-key="owned:AA"]').inputValue()) === "7");
    const inp = page.locator('input[data-key="owned:AA"]');
    await inp.fill("10"); await inp.press("Tab");
    await page.waitForFunction(() => document.querySelector("#status").textContent.trim() === "Saved", null, { timeout: 10000 });
    const b2 = sent().length;
    await post(event(text("SHOP")));
    check("BROWSER: a change made on the page is what text SHOP reports", await waitFor(() => sent().length > b2) && /you have 10/.test(sent().slice(b2).map((m) => m.text).join(" ")));
    await page.click("#tab-tonight");
    check("BROWSER: Tonight shows an honest empty state (no prep jobs for this gift), not a celebration", /No preparation jobs|Nothing to prepare/.test(await page.locator("#panel-tonight").innerText()) && (await page.locator(".celebration").count()) === 0);
    check("BROWSER: no console errors, CSP violations or external requests", seen.length === 0 && ((await page.evaluate(() => window.__csp || [])).length === 0) && bad.length === 0, JSON.stringify([seen, bad]));
    const ob = await (await fetch(`${base}/ops/board`, { headers: { authorization: `Bearer ${ADMIN}` } })).json();
    const obs = JSON.stringify(ob);
    check("BROWSER: /ops/board shows the tap reached the page from outside the browser (link accepted, page ok, sec_fetch_site cross-site), content-free", ob.board?.some((r) => r.outcome === "board_link_accepted") && ob.board?.some((r) => r.outcome === "board_page_ok") && !obs.includes(link.split(".")[1]) && !obs.includes(link.split("#")[1].split(".")[0]), obs.slice(0, 300));
    await page.click("#signout");
    check("BROWSER: sign out clears the page of gift data", !/Robo-Pup|AA batteries/.test(await page.locator("body").innerText()));
    await ctx.close(); await br.close();
  }

  await post(event(text("BOARD")));
  await waitFor(() => sent().slice(b1).filter((m) => /\/b\//.test(m.text)).length >= 1);
  const old = await fetch(`${base}/api/board`, { headers: { cookie: ck } });
  check("texting BOARD again rotates: the earlier session stops working", old.status === 401);
  check("an invalid link gives the same 404 as an expired one", (await fetch(`${base}/b/${"0".repeat(32)}.${"A".repeat(43)}`)).status === 404);

  // 11. STOP then silence
  const fallbackStart = sent().length, searchesBefore = mock.search;
  await post(event(media("rejected.example")));
  check("attachment failure offers a name or model", await waitFor(() => sent().slice(fallbackStart).some(m => /gift name or model/.test(m.text))));
  await post(event(text("Why can you not read photos?")));
  check("the follow-up explains that retrieval failed", await waitFor(() => sent().slice(fallbackStart + 1).some(m => /retrieve that attachment/.test(m.text))));
  const namedFallback = event(text("It’s Zeta Widget Brain Rot Brian"));
  await post(namedFallback);
  check("the name fallback obtains the source-checked battery reply", await waitFor(() => sent().slice(fallbackStart + 2).some(m => /3 AA batteries/.test(m.text))));
  await post(namedFallback);
  await post(event(text("LIST")));
  check("redelivery keeps one lookup for the new gift", await waitFor(() => sent().at(-1)?.text.includes("Zeta")) && mock.search === searchesBefore + 1);
  const stopEvent=event(text("STOP"));await post(stopEvent);
  const stopReplies=()=>sent().filter(m=>m.key?.includes(stopEvent.event_id));
  check("STOP acknowledged with override_optout",await waitFor(()=>stopReplies().length>0) && stopReplies().every(m=>m.override));
  const afterOptOut=event(text("LIST"));await post(afterOptOut);await sleep(1500);
  check("after STOP: no further replies",!sent().some(m=>m.key?.includes(afterOptOut.event_id)));
  // Isolated helper households, signed webhooks and Miniflare SQLite. Providers are local fixtures.
  const helperOwner="+447700900126";
  const hPhoto=event(media());
  hPhoto.data.chat.id="chat_helper_126";hPhoto.data.sender_handle.handle=helperOwner;
  await post(hPhoto);
  check("independent helper test household seeded through signed photo fixture",await waitFor(()=>sent().some(m=>m.key?.includes(hPhoto.event_id)&&/Robo-Pup/.test(m.text))));
  const helpTurn = async (who, label, words) => {
    const ev=event(text(words));
    ev.data.chat.id="chat_helper_"+who.slice(-3);
    ev.data.sender_handle.handle=who;
    const res=await post(ev);check(label+" queued",res.status===200);
    const replies=()=>sent().filter(m=>m.key?.includes(ev.event_id)).map(m=>m.text).join(" ");
    check(label+" replied",await waitFor(()=>replies().length>0));
    return {reply:replies(),ev};
  };
  const invitation=await helpTurn(helperOwner,"parent requests invitation","SHOPPING INVITE");
  const scopedCode=/JOIN SHOP ([a-f0-9]{32})/.exec(invitation.reply)?.[1];
  check("parent receives a forwardable invitation with public destination",!!scopedCode && invitation.reply.includes("+1 415 294 6420"));
  if(scopedCode){
    const helper="+447700900124",other="+447700900125";
    const joined=await helpTurn(helper,"helper initiates","JOIN SHOP "+scopedCode);
    check("helper sees scoped quantities only",/AA/.test(joined.reply) && !/Robo-Pup|https?:|board|chat_local/i.test(joined.reply));
    const refused=await helpTurn(other,"second participant","JOIN SHOP "+scopedCode);
    check("second participant cannot use an accepted invitation",/unavailable/.test(refused.reply));
    const found=await helpTurn(helper,"helper reports partial purchase","FOUND 2 AA");
    await post(found.ev);
    const report=await helpTurn(helperOwner,"owner checks report","HELPER STATUS");
    check("duplicate webhook does not double the found quantity",/2 found/.test(report.reply));
    await helpTurn(helperOwner,"owner records actual receipt","RECEIVED 2 AA");
    await helpTurn(helperOwner,"owner confirms usable stock","AVAILABLE 2 AA");
    const stock=await helpTurn(helperOwner,"owner checks remaining","SHOP");
    check("only confirmed available stock reduces shopping",/buy 2|2 [×x]? ?AA/i.test(stock.reply));
    await helpTurn(helperOwner,"owner revokes the scope","REVOKE HELPER");
    const revoked=await helpTurn(helper,"helper checks after revocation","HELPER LIST");
    check("revocation prevents subsequent reads",/unavailable|expired/.test(revoked.reply));
    const secondInvite=await helpTurn(helperOwner,"new scoped trip","SHOPPING INVITE");
    const secondCode=/JOIN SHOP ([a-f0-9]{32})/.exec(secondInvite.reply)?.[1];
    if(secondCode){
      await helpTurn(other,"separate helper accepts after revocation","JOIN SHOP "+secondCode);
      await helpTurn(other,"helper stops participation","STOP");
      const parentStatus=await helpTurn(helperOwner,"owner sees discontinued trip","HELPER STATUS");
      check("helper STOP revokes both sides",/unavailable|closed|expired/.test(parentStatus.reply));
    }
  }


  const evidence=await helpTurn(helperOwner,"item-specific published evidence","EVIDENCE 1");
  check("exact captured package passage returned",evidence.reply.includes("Requires 4 x AA batteries (not included)"));
  const prompt=await helpTurn(helperOwner,"get the preparation prompt","PREP 1");
  check("photo and plain text fallbacks",prompt.reply.includes("PHOTO 1") && prompt.reply.includes("EVIDENCE 1"));
  const messageNumber=mock.linq.findIndex(m=>m.key?.includes(prompt.ev.event_id))+1;
  const threaded=event(media());
  threaded.data.chat.id=prompt.ev.data.chat.id;
  threaded.data.sender_handle.handle=helperOwner;
  threaded.data.reply_to={message_id:"m"+messageNumber,part_index:0};
  const beforeRead=mock.azure;
  await post(threaded);
  check("signed photo reply used the recorded provider message",await waitFor(()=>sent().some(m=>m.key?.includes(threaded.event_id)&&/Robo-Pup/.test(m.text))) && mock.azure===beforeRead+1);
  await post(threaded);
  const list=await helpTurn(helperOwner,"list after repeated threaded photo","LIST");
  check("one gift survives the label reply and redelivery",list.reply.includes("Robo-Pup") && !/Gift 2|2[.)] Robo-Pup/i.test(list.reply) && mock.azure===beforeRead+1);
  const unknown=event(media());
  unknown.data.chat.id=prompt.ev.data.chat.id;unknown.data.sender_handle.handle=helperOwner;
  unknown.data.reply_to={message_id:"not-a-household-prompt",part_index:0};
  await post(unknown);
  check("unbound photo reply asks for item selection without another model call",await waitFor(()=>sent().some(m=>m.key?.includes(unknown.event_id)&&m.text.includes("current item"))) && mock.azure===beforeRead+1);

} catch (e) {
  check("e2e ran to completion", false, String(e).slice(0, 200));
} finally {
  // wrangler runs workerd as a child: stop the whole process group we started (never anything else)
  const killGroup = (sig) => { try { process.kill(-child.pid, sig); } catch { /* already gone */ } };
  killGroup("SIGTERM");
  await Promise.race([exited, sleep(5000)]);
  killGroup("SIGKILL");
  server.close();
}
console.log(`\n${total - failed}/${total} checks passed`);
process.exit(failed ? 1 : 0);
