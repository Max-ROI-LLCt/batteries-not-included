#!/usr/bin/env node
// Local smoke test against the REAL Workers runtime (workerd) via `wrangler dev` (local mode only).
// Credential-free: no Cloudflare login, no network calls to Cloudflare, nothing is deployed.
// Starts its own wrangler process, checks endpoints, and stops only the process it started.
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = path.join(root, "node_modules", ".bin", "wrangler");
const results = [];
let failed = 0;

function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  [${detail}]` : ""}`);
}

async function withDev(port, extraArgs, fn) {
  // Never "--remote": local simulation only. Metrics off so nothing leaves the machine.
  const child = spawn(wrangler, ["dev", "--local", "--ip", "127.0.0.1", "--port", String(port), ...extraArgs], {
    cwd: root,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", NO_COLOR: "1", CI: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const exited = new Promise((r) => child.on("exit", r));
  try {
    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 90_000;
    let up = false;
    while (Date.now() < deadline && child.exitCode === null) {
      try {
        const r = await fetch(`${base}/api/health`);
        if (r.status === 200 || r.status === 503) { up = true; break; }
      } catch { /* not listening yet */ }
      await sleep(500);
    }
    check(`wrangler dev (local) came up on :${port}`, up, up ? "" : log.slice(-400));
    if (up) await fn(base);
  } finally {
    child.kill("SIGTERM");
    await Promise.race([exited, sleep(5000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
}

const timed = async (url, init) => {
  const t0 = performance.now();
  const res = await fetch(url, init);
  const body = await res.text();
  return { res, body, ms: Math.round(performance.now() - t0) };
};

await withDev(8791, ["--var", "PUBLIC_LAUNCH:0"], async (base) => {
  const home = await timed(`${base}/`);
  check("GET / -> 200 text/html", home.res.status === 200 && /^text\/html/.test(home.res.headers.get("content-type") ?? ""), `${home.ms}ms, ${home.body.length} bytes`);
  check("landing: headline + honest pre-launch state", home.body.includes("Everything under the tree <em>works</em> on Christmas morning.") && home.body.includes("Texting hasn't opened yet"));
  check("landing: the configured line number is NOT shown before PUBLIC_LAUNCH=1 (no sms: link, no number); our script plus the official u.js", !/href="sms:/.test(home.body) && !home.body.includes("4152946420") && JSON.stringify([...home.body.matchAll(/<script[^>]*>/gi)].map((m) => m[0])) === '["<script src=\\"/app.js\\" defer>","<script src=\\"https://app.merryshipmas.com/u.js\\" data-project=\\"batteries-not-included\\" defer>"]');
  check("landing: CSP + nosniff headers present", /default-src 'none'/.test(home.res.headers.get("content-security-policy") ?? "") && home.res.headers.get("x-content-type-options") === "nosniff");

  const h1 = await timed(`${base}/api/health`);
  const j1 = JSON.parse(h1.body);
  check("GET /api/health -> 200 {ok:true,storage:ok} from real SQLite Durable Object", h1.res.status === 200 && j1.ok === true && j1.storage === "ok", `${h1.ms}ms ${h1.body}`);
  const h2 = await timed(`${base}/api/health`);
  check("health stays 200 on a second call (object reused)", h2.res.status === 200, `${h2.ms}ms`);
  check("health body has no secret-looking fields", Object.keys(j1).sort().join(",") === "ok,service,storage,version");

  const demo = await timed(base + "/try/");
  const assets = [...demo.body.matchAll(/<script src="([^"]+)" integrity="(sha256-[^"]+)"/g)];
  const { createHash } = await import("node:crypto");
  const matches = await Promise.all(assets.map(async ([, file, integrity]) => {
    const asset = await timed(base + "/try/" + file);
    return asset.res.status === 200 && "sha256-" + createHash("sha256").update(asset.body).digest("base64") === integrity;
  }));
  check("Public example is linked and serves exactly its two integrity-checked scripts", home.body.includes('href="/try/"') && demo.res.status === 200 && assets.length === 2 && matches.every(Boolean));
  check("Public example runs without API requests, analytics or a household cookie", demo.res.headers.get("content-security-policy").includes("connect-src 'none'") && !demo.res.headers.has("set-cookie") && !demo.body.includes("merryshipmas.com/u.js"));
  const llms = await timed(`${base}/llms.txt`);
  check("GET /llms.txt -> 200 text/plain, states PRE-LAUNCH", llms.res.status === 200 && /^text\/plain/.test(llms.res.headers.get("content-type") ?? "") && llms.body.includes("PRE-LAUNCH"));
  check("landing shows real storage status from the Durable Object", home.body.includes("Online") && home.body.includes("Robo-Pup Walker") && home.body.includes("Illustration"));
  const head = await fetch(`${base}/api/health`, { method: "HEAD" });
  check("HEAD /api/health -> 200, empty body", head.status === 200 && (await head.text()) === "");
  const post = await fetch(`${base}/api/health`, { method: "POST" });
  check("POST /api/health -> 405", post.status === 405);
  const wh = await fetch(`${base}/linq/webhook`);
  check("GET /linq/webhook -> 405 (POST only)", wh.status === 405);
  const whPost = await fetch(`${base}/linq/webhook`, { method: "POST", body: "{}" });
  check("POST /linq/webhook unsigned/unconfigured -> 503 or 401, never 200", whPost.status === 503 || whPost.status === 401, String(whPost.status));
  const adm = await fetch(`${base}/ops/status`, { headers: { authorization: "Bearer " + "x".repeat(48) } });
  check("GET /ops/status without a valid token -> 404 (invisible)", adm.status === 404);
  for (const p of ["/u.js", "/mcp"]) {
    const r = await fetch(`${base}${p}`);
    check(`GET ${p} -> 404 (not built, not faked)`, r.status === 404);
  }
  const turns = await timed(`${base}/api/turns`);
  const tj = JSON.parse(turns.body);
  check("GET /api/turns -> 200, EMPTY until real traffic (never seeded)", turns.res.status === 200 && Array.isArray(tj.turns) && tj.turns.length === 0 && tj.live === false, turns.body.slice(0, 120));
  const priv = await timed(`${base}/privacy`);
  check("GET /privacy -> 200 HTML with MIRROR OFF + DELETE/STOP", priv.res.status === 200 && /MIRROR OFF/.test(priv.body) && /DELETE/.test(priv.body));
  const js = await timed(`${base}/app.js`);
  check("GET /app.js -> 200 javascript, no innerHTML", js.res.status === 200 && /javascript/.test(js.res.headers.get("content-type") ?? "") && !/innerHTML/.test(js.body));
  const bget = await fetch(`${base}/api/brain`);
  check("GET /api/brain -> 405 (POST only)", bget.status === 405);
  const brain = await timed(`${base}/api/brain`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "LIST" }) });
  const bj = JSON.parse(brain.body);
  check("POST /api/brain {text:LIST} -> 200 from the REAL core, state returned, no persistence", brain.res.status === 200 && /No gifts yet/.test(JSON.stringify(bj.replies)) && bj.state?.version === 1, `${brain.ms}ms`);
  const bphoto = await fetch(`${base}/api/brain`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image: { mime: "image/jpeg", b64: "/9j/4AA=" } }) });
  check("POST /api/brain photo with no AI configured -> 503 (honest), never a fake answer", bphoto.status === 503);
  const bfx = await fetch(`${base}/api/brain`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify({ text: "LIST" }) });
  check("POST /api/brain from a foreign origin -> 403", bfx.status === 403);
});


// Second run: a clearly fictional 555 number injected as a LOCAL var only, to prove the CTA path.
await withDev(8792, ["--var", "LINQ_PHONE_NUMBER:+15555550123", "--var", "PUBLIC_LAUNCH:1"], async (base) => {
  const home = await timed(`${base}/`);
  check("with a configured number: sms:...?&body=START CTA + visible number", home.body.includes('href="sms:+15555550123?&amp;body=START"') && home.body.includes("+1 (555) 555-0123") && !home.body.includes("Texting hasn't opened yet"));
});

console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
