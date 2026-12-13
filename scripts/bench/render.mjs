// Renders the synthetic cases to JPEG files in an output directory. Usage: node render.mjs <outDir>
// Requires `playwright` resolvable from NODE_PATH or cwd (it is NOT a project dependency; install it separately).
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { CASES } from "./cases.mjs";
const out = process.argv[2];
if (!out) throw new Error("usage: render.mjs <outDir>");
mkdirSync(out, { recursive: true });
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? process.cwd() + "/");
const { chromium } = require("playwright");
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
function html(c, d) {
  const rot = d?.rotateDeg ?? 0, blur = d?.blurPx ?? 0;
  return `<!doctype html><meta charset=utf-8><body style="margin:0;background:#3b2f2a;display:flex;align-items:center;justify-content:center;width:1200px;height:900px;overflow:hidden">
<div style="width:760px;height:620px;background:linear-gradient(135deg,#e63946,#f4a261);border-radius:18px;box-shadow:0 20px 50px #0008;padding:36px;box-sizing:border-box;font-family:Arial,Helvetica,sans-serif;color:#fff;transform:rotate(${rot}deg);filter:blur(${blur}px)">
<div style="font-size:56px;font-weight:900;letter-spacing:2px">${esc(c.brand)}</div>
<div style="font-size:28px;margin:6px 0 18px">${esc(c.sub)}</div>
<div style="background:#fff;color:#111;border-radius:10px;padding:16px 20px;font-size:23px;line-height:1.35">
${c.lines.map((l) => `<div style="margin:5px 0">${esc(l)}</div>`).join("")}</div>
<div style="position:absolute;margin-top:14px;font-size:20px;opacity:.95">${esc(c.fine)}</div></div>`;
}
const b = await chromium.launch();
for (const c0 of CASES) {
  const base = c0.base ? CASES.find((x) => x.id === c0.base) : c0;
  const w = c0.degrade?.width ?? 1200;
  const p = await b.newPage({ viewport: { width: 1200, height: 900 } });
  await p.setContent(html(base, c0.degrade));
  let buf = await p.screenshot({ type: "jpeg", quality: c0.degrade ? 55 : 88 });
  if (w < 1200) {
    // downscale by re-rendering the screenshot in a small page
    const q = await b.newPage({ viewport: { width: w, height: Math.round(w * 0.75) } });
    await q.setContent(`<body style="margin:0"><img style="width:${w}px" src="data:image/jpeg;base64,${buf.toString("base64")}">`);
    buf = await q.screenshot({ type: "jpeg", quality: 50 });
    await q.close();
  }
  writeFileSync(`${out}/${c0.id}.jpg`, buf);
  await p.close();
  console.log(c0.id, buf.length, "bytes");
}
await b.close();
