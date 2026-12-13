#!/usr/bin/env node
// Validate (and optionally install) a Shelled-built Christmas Eve Board page.
//   node scripts/board-import.mjs <dir-with-index.html | file.html> [--write] [--source "<Shelled share link or commit>"]
// Without --write nothing is changed: it prints what would be refused or accepted. With --write it regenerates src/board/ui.ts.
// This tool validates and packages; it never invents UI. BOARD_ENABLED stays a separate, explicit step.
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync, statSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const arg = process.argv[2];
if (!arg) { console.error("usage: node scripts/board-import.mjs <dir|file.html> [--write] [--source <text>]"); process.exit(2); }
const write = process.argv.includes("--write");
const si = process.argv.indexOf("--source");
const source = si > 0 ? process.argv[si + 1] : "Shelled (app.shelled.ai), owner-built";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const isDir = statSync(arg).isDirectory();
const base = isDir ? resolve(arg) : dirname(resolve(arg));
const entry = isDir ? join(base, "index.html") : resolve(arg);

mkdirSync(join(root, "node_modules/.cache"), { recursive: true });
const out = mkdtempSync(join(root, "node_modules/.cache/bni-board-import-"));
process.on("exit", () => rmSync(out, { recursive: true, force: true }));
await build({ entryPoints: { imp: join(root, "src/board/import.ts") }, bundle: true, platform: "node", format: "esm", outdir: out, logLevel: "error", absWorkingDir: root });
const { importBoard, renderUiModule, LIMITS } = await import(pathToFileURL(join(out, "imp.js")).href);

const readLocal = (rel) => { try { const p = resolve(base, rel); if (!p.startsWith(base + "/")) return null; const s = readFileSync(p, "utf8"); return s.length > 2_000_000 ? null : s; } catch { return null; } };
const r = importBoard({ html: readFileSync(entry, "utf8"), readLocal });
if (!r.ok) { console.error("REFUSED:"); for (const p of r.problems) console.error(" -", p); process.exit(1); }
console.log(`ACCEPTED: html ${r.html.length} B, js ${r.js.length} B (limits ${LIMITS.html}/${LIMITS.js})`);
for (const n of r.notes) console.log(" note:", n);
if (!write) { console.log("Dry run: src/board/ui.ts unchanged. Re-run with --write to install."); process.exit(0); }
writeFileSync(join(root, "src/board/ui.ts"), renderUiModule(r.html, r.js, { source, builtAt: new Date().toISOString().slice(0, 10) }));
console.log("Wrote src/board/ui.ts. Next: npm run check, then BOARD_ENABLED=1 in wrangler.jsonc and a deploy (owner approval).");
