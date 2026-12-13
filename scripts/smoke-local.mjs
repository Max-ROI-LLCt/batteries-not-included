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

await withDev(8791, [], async (base) => {
  const home = await timed(`${base}/`);
  check("GET / -> 200 text/html", home.res.status === 200 && /^text\/html/.test(home.res.headers.get("content-type") ?? ""), `${home.ms}ms, ${home.body.length} bytes`);
  check("landing: headline + honest pre-launch state", home.body.includes("Everything under the tree <em>works</em> on Christmas morning.") && home.body.includes("Not launched yet"));
  check("landing: the configured line number is NOT shown before PUBLIC_LAUNCH=1 (no sms: link, no number, no <script>)", !/href="sms:/.test(home.body) && !home.body.includes("4152946420") && !/<script/i.test(home.body));
  check("landing: CSP + nosniff headers present", /default-src 'none'/.test(home.res.headers.get("content-security-policy") ?? "") && home.res.headers.get("x-content-type-options") === "nosniff");

  const h1 = await timed(`${base}/api/health`);
  const j1 = JSON.parse(h1.body);
  check("GET /api/health -> 200 {ok:true,storage:ok} from real SQLite Durable Object", h1.res.status === 200 && j1.ok === true && j1.storage === "ok", `${h1.ms}ms ${h1.body}`);
  const h2 = await timed(`${base}/api/health`);
  check("health stays 200 on a second call (object reused)", h2.res.status === 200, `${h2.ms}ms`);
  check("health body has no secret-looking fields", Object.keys(j1).sort().join(",") === "ok,service,storage,version");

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
  const adm = await fetch(`${base}/admin/status`, { headers: { authorization: "Bearer " + "x".repeat(48) } });
  check("GET /admin/status without a valid token -> 404 (invisible)", adm.status === 404);
  for (const p of ["/api/turns", "/api/brain", "/u.js", "/mcp"]) {
    const r = await fetch(`${base}${p}`);
    check(`GET ${p} -> 404 (not built yet, not faked)`, r.status === 404);
  }
});

// Second run: a clearly fictional 555 number injected as a LOCAL var only, to prove the CTA path.
await withDev(8792, ["--var", "LINQ_PHONE_NUMBER:+15555550123", "--var", "PUBLIC_LAUNCH:1"], async (base) => {
  const home = await timed(`${base}/`);
  check("with a configured number: sms:...?&body=START CTA + visible number", home.body.includes('href="sms:+15555550123?&amp;body=START"') && home.body.includes("+1 (555) 555-0123") && !home.body.includes("Not launched yet"));
});

console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
