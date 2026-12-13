#!/usr/bin/env node
// Builds the Luxor executor into one self-contained ESM file for AWS Lambda (Node 22): dist/luxor-exec/index.mjs (+ index.zip).
//   node scripts/build-luxor-exec.mjs
// Nothing is deployed and no secret is read. Handler: index.handler.
import { build } from "esbuild";
import { mkdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outdir = join(root, "dist/luxor-exec");
mkdirSync(outdir, { recursive: true });
await build({
  entryPoints: { index: join(root, "src/luxor-exec/lambda.ts") },
  bundle: true, platform: "node", target: "node22", format: "esm", outdir, outExtension: { ".js": ".mjs" },
  logLevel: "warning", absWorkingDir: root, legalComments: "none",
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
execFileSync("python3", ["-c", "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED);z.write(sys.argv[2],'index.mjs');z.close()", join(outdir, "index.zip"), join(outdir, "index.mjs")]);
console.log(`built ${join("dist/luxor-exec", "index.mjs")} (${statSync(join(outdir, "index.mjs")).size} bytes), index.zip (${statSync(join(outdir, "index.zip")).size} bytes)`);
