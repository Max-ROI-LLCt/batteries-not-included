#!/usr/bin/env node
// Proves the Luxor executor with ONE real sandbox, from YOUR terminal. Dry run unless --run (a run starts one real session: about $0.00002).
//   node scripts/luxor-exec-selftest.mjs <https maker URL> --local         [--run]   # the built executor bundle, in-process, your Luxor key
//   node scripts/luxor-exec-selftest.mjs <https maker URL> --url <https executor URL> [--run]   # the DEPLOYED executor, SigV4 as the dedicated invoker identity
// Build first: node scripts/build-luxor-exec.mjs. --local: LUXOR_API_KEY or a hidden prompt. --url: reads ~/.config/bni/exec_secret and
// ~/.config/bni/invoker.json (the dedicated invoker access key; never the root/admin credentials), or CHECK_EXEC_SECRET / BNI_INVOKER_KEY_ID /
// BNI_INVOKER_SECRET. Nothing is printed. Timing: credential entry is excluded; every phase is reported separately.
// The receipt is sanitized: document URL + SHA-256, findings with quotes, session id, verified termination, timing.
import * as readline from "node:readline";
import { createHash, createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { build } from "esbuild";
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
const tDoc = Date.now();
const res = await fetch(maker, { redirect: "follow", headers: { "user-agent": "batteries-not-included-selftest/1", accept: "text/html,application/pdf" } });
const bytes = Buffer.from(await res.arrayBuffer());
const contentType = (res.headers.get("content-type") ?? "text/html").split(";")[0].trim().toLowerCase();
if (!res.ok || bytes.length === 0 || bytes.length > 3_000_000) { console.error("document not usable", res.status, bytes.length); process.exit(1); }
const sha256 = createHash("sha256").update(bytes).digest("hex");
console.log("document:", { finalUrl: res.url, contentType, bytes: bytes.length, sha256 });
if (!run) { console.log("Dry run complete. Add --run to create ONE sandbox session."); process.exit(0); }

const body = JSON.stringify({ v: 1, url: maker, finalUrl: res.url, contentType, sha256, bytes: bytes.toString("base64") });
const phases = { documentFetchMs: Date.now() - tDoc };
let status, text;
if (local) {
  const bundle = join(root, "dist/luxor-exec/index.mjs");
  if (!existsSync(bundle)) { console.error("Run `node scripts/build-luxor-exec.mjs` first."); process.exit(2); }
  process.env.LUXOR_API_KEY = await secret("LUXOR_API_KEY", "Luxor API key");
  process.env.EXEC_SECRET = "selftest-local-" + Date.now();
  const tImport = Date.now();
  const { handler } = await import(pathToFileURL(bundle).href);
  phases.bundleImportMs = Date.now() - tImport;
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", process.env.EXEC_SECRET).update(`${ts}.${body}`).digest("hex");
  const tHandler = Date.now();
  const r = await handler({ requestContext: { http: { method: "POST" } }, headers: { "x-bni-ts": String(ts), "x-bni-sig": sig }, body });
  phases.handlerMs = Date.now() - tHandler; // the credential prompt is NOT in this number
  status = r.statusCode; text = r.body;
} else {
  const conf = join(homedir(), ".config/bni");
  const rd = (f) => { try { return readFileSync(join(conf, f), "utf8").trim(); } catch { return ""; } };
  const sec = process.env.CHECK_EXEC_SECRET?.trim() || rd("exec_secret") || await secret("CHECK_EXEC_SECRET", "Executor shared secret");
  let inv = null;
  try { inv = JSON.parse(rd("invoker.json")); } catch { /* none */ }
  const keyId = process.env.BNI_INVOKER_KEY_ID?.trim() || inv?.AccessKeyId, keySecret = process.env.BNI_INVOKER_SECRET?.trim() || inv?.SecretAccessKey;
  if (!keyId || !keySecret) { console.error("No invoker credentials (~/.config/bni/invoker.json)."); process.exit(2); }
  const m = /^[a-z0-9]+\.lambda-url\.([a-z0-9-]+)\.on\.aws$/.exec(new URL(execUrl).hostname);
  if (!m) { console.error("Not a Lambda function URL."); process.exit(2); }
  // Reuse the exact signer the Worker uses (bundled from src/luxor/sigv4.ts).
  mkdirSync(join(root, "node_modules/.cache"), { recursive: true });
  const out = mkdtempSync(join(root, "node_modules/.cache/bni-selftest-"));
  await build({ stdin: { contents: 'export { signV4 } from "./src/luxor/sigv4"; export { sign } from "./src/luxor/protocol";', resolveDir: root, loader: "ts" }, bundle: true, platform: "node", format: "esm", outfile: join(out, "s.mjs"), logLevel: "error", absWorkingDir: root });
  const { signV4, sign } = await import(pathToFileURL(join(out, "s.mjs")).href);
  rmSync(out, { recursive: true, force: true });
  const ts = Math.floor(Date.now() / 1000);
  const headers = await signV4({ method: "POST", url: execUrl, headers: { "content-type": "application/json", "x-bni-ts": String(ts), "x-bni-sig": await sign(sec, ts, body) }, body, region: m[1], service: "lambda", creds: { accessKeyId: keyId, secretAccessKey: keySecret }, now: new Date() });
  const tReq = Date.now();
  const r = await fetch(execUrl, { method: "POST", redirect: "manual", headers, body, signal: AbortSignal.timeout(65000) });
  status = r.status; text = await r.text();
  phases.requestMs = Date.now() - tReq;
}
let j = null; try { j = JSON.parse(text); } catch { /* keep raw status only */ }
const receipt = { at: new Date().toISOString(), http: status, phases, matchesSentDocument: j?.provenance?.sha256 === sha256, documentBytes: bytes.length, documentSha256: sha256, result: j ?? { unparseable: String(text).slice(0, 120) } };
console.log(JSON.stringify(receipt, null, 2));
if (!local) { try { writeFileSync(join(homedir(), ".config/bni/exec-proof.json"), JSON.stringify(receipt, null, 2), { mode: 0o600 }); } catch { /* optional */ } }
process.exit(j?.ok === true ? 0 : 1);
