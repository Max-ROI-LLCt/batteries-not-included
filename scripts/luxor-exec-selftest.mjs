#!/usr/bin/env node
// Proves the Luxor executor with ONE real sandbox, from YOUR terminal. Dry run unless --run (a run starts one real session: about $0.00002).
//   node scripts/luxor-exec-selftest.mjs <https maker URL> --local         [--run]   # the built executor bundle, in-process, your Luxor key
//   node scripts/luxor-exec-selftest.mjs <https maker URL> --url <https executor URL> [--run]   # the DEPLOYED executor, your shared secret
// Build first: node scripts/build-luxor-exec.mjs. Secrets come from LUXOR_API_KEY / CHECK_EXEC_SECRET or a hidden prompt; never printed.
// The receipt is sanitized: document URL + SHA-256, findings with quotes, session id, verified termination, timing.
import * as readline from "node:readline";
import { createHash, createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [, , maker, ...rest] = process.argv;
const run = rest.includes("--run");
const local = rest.includes("--local");
const ui = rest.indexOf("--url");
const execUrl = ui >= 0 ? rest[ui + 1] : null;
if (!maker || !/^https:\/\//.test(maker) || (local === !!execUrl) || (execUrl && !/^https:\/\//.test(execUrl))) {
  console.error("usage: node scripts/luxor-exec-selftest.mjs <https maker URL> (--local | --url <https executor URL>) [--run]"); process.exit(2);
}
async function secret(envName, label) {
  const v = process.env[envName]?.trim();
  if (v) return v;
  if (!process.stdin.isTTY) { console.error(`No ${envName} and no terminal for a hidden prompt.`); process.exit(2); }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (s.includes("\n") || s.includes(label)) process.stdout.write(s); };
  const a = await new Promise((res) => rl.question(`${label} (input hidden): `, (x) => { rl.close(); res(x.trim()); }));
  process.stdout.write("\n");
  if (!a) { console.error("Empty value."); process.exit(2); }
  return a;
}

console.log(run ? "RUN" : "DRY RUN (no sandbox is created)", { maker, target: local ? "local bundle" : new URL(execUrl).host });
const res = await fetch(maker, { redirect: "follow", headers: { "user-agent": "batteries-not-included-selftest/1", accept: "text/html,application/pdf" } });
const bytes = Buffer.from(await res.arrayBuffer());
const contentType = (res.headers.get("content-type") ?? "text/html").split(";")[0].trim().toLowerCase();
if (!res.ok || bytes.length === 0 || bytes.length > 3_000_000) { console.error("document not usable", res.status, bytes.length); process.exit(1); }
const sha256 = createHash("sha256").update(bytes).digest("hex");
console.log("document:", { finalUrl: res.url, contentType, bytes: bytes.length, sha256 });
if (!run) { console.log("Dry run complete. Add --run to create ONE sandbox session."); process.exit(0); }

const body = JSON.stringify({ v: 1, url: maker, finalUrl: res.url, contentType, sha256, bytes: bytes.toString("base64") });
const t0 = Date.now();
let status, text;
if (local) {
  const bundle = join(root, "dist/luxor-exec/index.mjs");
  if (!existsSync(bundle)) { console.error("Run `node scripts/build-luxor-exec.mjs` first."); process.exit(2); }
  process.env.LUXOR_API_KEY = await secret("LUXOR_API_KEY", "Luxor API key");
  process.env.EXEC_SECRET = "selftest-local-" + Date.now();
  const { handler } = await import(pathToFileURL(bundle).href);
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", process.env.EXEC_SECRET).update(`${ts}.${body}`).digest("hex");
  const r = await handler({ requestContext: { http: { method: "POST" } }, headers: { "x-bni-ts": String(ts), "x-bni-sig": sig }, body });
  status = r.statusCode; text = r.body;
} else {
  const sec = await secret("CHECK_EXEC_SECRET", "Executor shared secret");
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", sec).update(`${ts}.${body}`).digest("hex");
  const r = await fetch(execUrl, { method: "POST", redirect: "manual", headers: { "content-type": "application/json", "x-bni-ts": String(ts), "x-bni-sig": sig }, body, signal: AbortSignal.timeout(65000) });
  status = r.status; text = await r.text();
}
let j = null; try { j = JSON.parse(text); } catch { /* keep raw status only */ }
console.log(JSON.stringify({ at: new Date().toISOString(), wallMs: Date.now() - t0, http: status, matchesSentDocument: j?.provenance?.sha256 === sha256, result: j ? { ...j, ...(j.findings ? { findings: j.findings } : {}) } : "unparseable response" }, null, 2));
process.exit(j?.ok === true ? 0 : 1);
