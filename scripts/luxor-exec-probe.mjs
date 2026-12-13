#!/usr/bin/env node
// Negative probes of the DEPLOYED executor. None of these can start a sandbox (each is rejected before any Luxor call), so they cost nothing at Luxor.
//   node scripts/luxor-exec-probe.mjs <function URL>
// Uses the dedicated invoker key (~/.config/bni/invoker.json) and ~/.config/bni/exec_secret; prints only status codes.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const url = process.argv[2];
const m = /^https:\/\/[a-z0-9]+\.lambda-url\.([a-z0-9-]+)\.on\.aws\/?$/.exec(url ?? "");
if (!m) { console.error("usage: node scripts/luxor-exec-probe.mjs <lambda function URL>"); process.exit(2); }
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const conf = join(homedir(), ".config/bni");
const secret = readFileSync(join(conf, "exec_secret"), "utf8").trim();
const inv = JSON.parse(readFileSync(join(conf, "invoker.json"), "utf8"));
mkdirSync(join(root, "node_modules/.cache"), { recursive: true });
const out = mkdtempSync(join(root, "node_modules/.cache/bni-probe-"));
await build({ stdin: { contents: 'export { signV4 } from "./src/luxor/sigv4"; export { sign, MAX_REQUEST_BODY_CHARS } from "./src/luxor/protocol";', resolveDir: root, loader: "ts" }, bundle: true, platform: "node", format: "esm", outfile: join(out, "s.mjs"), logLevel: "error", absWorkingDir: root });
const { signV4, sign, MAX_REQUEST_BODY_CHARS } = await import(pathToFileURL(join(out, "s.mjs")).href);
rmSync(out, { recursive: true, force: true });

async function post(body, { hmacSecret = secret, awsSecret = inv.SecretAccessKey, tsOffset = 0 } = {}) {
  const ts = Math.floor(Date.now() / 1000) + tsOffset;
  const headers = await signV4({ method: "POST", url, headers: { "content-type": "application/json", "x-bni-ts": String(ts), "x-bni-sig": await sign(hmacSecret, ts, body) }, body, region: m[1], service: "lambda", creds: { accessKeyId: inv.AccessKeyId, secretAccessKey: awsSecret }, now: new Date() });
  const r = await fetch(url, { method: "POST", redirect: "manual", headers, body, signal: AbortSignal.timeout(30000) });
  const t = await r.text();
  return { status: r.status, body: t.slice(0, 80) };
}
const doc = Buffer.from("<html>probe</html>");
const good = { v: 1, url: "https://zeta.example/p", finalUrl: "https://zeta.example/p", contentType: "text/html", sha256: createHash("sha256").update(doc).digest("hex"), bytes: doc.toString("base64") };
const rows = [
  ["unsigned request (no SigV4)", async () => { const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); return { status: r.status, body: "" }; }, 403],
  ["valid SigV4, wrong AWS secret", () => post(JSON.stringify(good), { awsSecret: "x".repeat(40) }), 403],
  ["valid SigV4, wrong HMAC secret", () => post(JSON.stringify(good), { hmacSecret: "wrong" }), 401],
  ["valid SigV4, stale HMAC timestamp (-120 s)", () => post(JSON.stringify(good), { tsOffset: -120 }), 401],
  ["valid, but document bytes do not match claimed SHA-256", () => post(JSON.stringify({ ...good, sha256: "0".repeat(64) })), 400],
  [`valid, body over the payload cap (${MAX_REQUEST_BODY_CHARS + 1} chars)`, () => post(JSON.stringify({ ...good, bytes: "A".repeat(MAX_REQUEST_BODY_CHARS) })), 413],
  ["valid, wrong protocol version", () => post(JSON.stringify({ ...good, v: 2 })), 400],
];
let bad = 0;
for (const [name, fn, want] of rows) {
  const r = await fn();
  const ok = r.status === want; if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}: HTTP ${r.status} (expected ${want})`);
}
process.exit(bad ? 1 : 0);
