#!/usr/bin/env node
// One real Luxor CHECK from YOUR terminal. Dry run unless --run (a run starts one real sandbox session and consumes credits).
//   node scripts/luxor-check-demo.mjs <https URL of a manufacturer page or PDF> [--mode auto|direct|transfer] [--run]
// The key is read from LUXOR_API_KEY or a hidden prompt; it is never printed, never written, never passed into the sandbox.
// Output is a sanitized receipt: document URL + SHA-256, VM mode, parser version, session id, findings with verbatim quotes.
import * as readline from "node:readline";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const url = process.argv[2];
const run = process.argv.includes("--run");
const mi = process.argv.indexOf("--mode");
const mode = mi > 0 ? process.argv[mi + 1] : "auto";
if (!url || !/^https:\/\//.test(url) || !["auto", "direct", "transfer"].includes(mode)) {
  console.error("usage: node scripts/luxor-check-demo.mjs <https-url> [--mode auto|direct|transfer] [--run]"); process.exit(2);
}
console.log(run ? "RUN" : "DRY RUN (no sandbox is created)", { url, mode });

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(join(root, "node_modules/.cache"), { recursive: true });
const out = mkdtempSync(join(root, "node_modules/.cache/bni-luxor-demo-"));
process.on("exit", () => rmSync(out, { recursive: true, force: true }));
try {
  await build({ entryPoints: { demo: join(root, "scripts/luxor-demo-entry.ts") }, bundle: true, platform: "node", format: "esm", outdir: out, logLevel: "error", external: ["@luxorai/sandbox"] , absWorkingDir: root });
  const { fetchDocument, runCheck, luxorClient } = await import(pathToFileURL(join(out, "demo.js")).href);
  const doc = await fetchDocument(url);
  if (!doc.ok) { console.error("document not retrievable by the Worker-side fetcher:", doc.reason); process.exit(1); }
  console.log("document:", { finalUrl: doc.finalUrl, type: doc.contentType, bytes: doc.bytes.length, sha256: doc.sha256 });
  if (!run) { console.log("Dry run complete. Add --run to create ONE sandbox session and parse this document inside it."); process.exit(0); }

  let key = process.env.LUXOR_API_KEY?.trim();
  if (!key) {
    if (!process.stdin.isTTY) { console.error("No LUXOR_API_KEY and no terminal for a hidden prompt."); process.exit(2); }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes("\n") || s.includes("Luxor API key")) process.stdout.write(s); };
    key = await new Promise((res) => rl.question("Luxor API key (input hidden): ", (a) => { rl.close(); res(a.trim()); }));
    process.stdout.write("\n");
  }
  if (!key) { console.error("Empty key."); process.exit(2); }
  const t0 = Date.now();
  const r = await runCheck(luxorClient(key), { url, finalUrl: doc.finalUrl, contentType: doc.contentType, bytes: doc.bytes, sha256: doc.sha256 }, { mode });
  console.log(JSON.stringify({ at: new Date().toISOString(), wallMs: Date.now() - t0, result: r }, null, 2));
  process.exit(r.ok ? 0 : 1);
} finally {
  rmSync(out, { recursive: true, force: true });
}
