import { BOARD_ORIGIN } from "../../src/site";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { importBoard, renderUiModule } from "../../src/board/import";

const DIR = path.join(__dirname, "fixtures/sample");
const read = (rel: string) => { try { return readFileSync(path.join(DIR, rel), "utf8"); } catch { return null; } };
const page = (body: string, head = "") => `<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>t</title>${head}</head><body>${body}</body></html>`;
const ok = "fetch('/api/board').then(function(r){return r.json()});";
const imp = (html: string, files: Record<string, string> = {}) => importBoard({ html, readLocal: (p) => files[p] ?? null });

describe("board import: accepts a clean Shelled page and rewrites it for the board CSP", () => {
  it("inlines local CSS, merges local and inline scripts into /board.js, references it once", () => {
    const r = importBoard({ html: read("index.html")!, readLocal: read });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.html).toContain("<style>body{background:#faf5e9");
    expect(r.html.match(/<script/g)).toHaveLength(1);
    expect(r.html).toContain('<script src="/board.js" defer></script></body>');
    expect(r.js).toContain('fetch("/api/board"');
  });
  it("renders a TS module whose strings round-trip exactly", async () => {
    const r = imp(page(`<script>${ok}</script>`));
    if (!r.ok) throw new Error(r.problems.join());
    const src = renderUiModule(r.html, r.js, { source: "https://app.shelled.ai/x\nINJECT", builtAt: "2026-12-14" });
    expect(src.split("\n").filter((l) => !l.startsWith("//") && !l.startsWith("export")).join("")).toBe(""); // a newline in the source label cannot add code
    expect(src).toContain(`BOARD_JS: string | null = ${JSON.stringify(r.js)}`);
  });
});

describe("board import: refuses anything that could leak the board or call out", () => {
  const bad = (name: string, html: string, files: Record<string, string>, re: RegExp) =>
    it(name, () => { const r = imp(html, files); expect(r.ok).toBe(false); expect(!r.ok && r.problems.join("\n")).toMatch(re); });
  bad("external script", page(`<script src="https://cdn.example/x.js"></script><script>${ok}</script>`), {}, /outside the app/);
  bad("protocol-relative script", page(`<script src="//cdn.example/x.js"></script>`), {}, /outside the app/);
  bad("path traversal and absolute paths", page(`<script src="../x.js"></script><script src="/etc/x.js"></script>`), {}, /relative path/);
  bad("missing local file", page(`<script src="nope.js"></script>`), {}, /not found/);
  bad("external fonts / preconnect", page(`<script>${ok}</script>`, `<link rel="preconnect" href="https://fonts.gstatic.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css">`), {}, /outside the app|not allowed/);
  bad("external image and link", page(`<img src="https://x.example/a.png" alt=""><a href="https://x.example">x</a><script>${ok}</script>`), {}, /must not load or link/);
  bad("css @import and remote url()", page(`<style>@import "a.css";.a{background:url(https://x.example/a.png)}</style><script>${ok}</script>`), {}, /@import|data: URI/);
  bad("inline event handler", page(`<button onclick="save()">x</button><script>${ok}</script>`), {}, /event handler/);
  bad("iframe / form action / meta refresh", page(`<iframe src="a"></iframe><form action="/x"></form><meta http-equiv="refresh" content="0;url=x"><script>${ok}</script>`), {}, /iframe|form action|meta refresh/);
  bad("eval, Function, document.write", page(`<script>${ok} eval("1"); new Function("a"); document.write("x")</script>`), {}, /eval|Function|document\.write/);
  bad("analytics, beacons, websockets", page(`<script>${ok} navigator.sendBeacon("/x"); new WebSocket("wss://x"); gtag("e")</script>`), {}, /sendBeacon|WebSocket|analytics|external URL/);
  bad("browser storage and cookies", page(`<script>${ok} localStorage.setItem("a","b"); document.cookie="x"</script>`), {}, /storage|cookie/);
  bad("external URL inside script text", page(`<script>${ok} var u="https://tracker.example/p";</script>`), {}, /external URL/);
  bad("module scripts", page(`<script type="module">${ok}</script>`), {}, /not supported/);
  bad("a page that never uses the board API", page(`<script>document.title="x"</script>`), {}, /never references \/api\/board/);
  bad("no script at all", page(`<p>static</p>`), {}, /no script/);
  it("oversize inputs are refused before parsing", () => {
    expect(imp("x".repeat(300_000)).ok).toBe(false);
    expect(imp(page(`<script>${ok}${"//x\n".repeat(120_000)}</script>`)).ok).toBe(false);
  });
  it("fetch targets that cannot be verified statically are surfaced, not silently accepted", () => {
    const r = imp(page(`<script>${ok} var p="/api/board/action"; fetch(p, {method:"POST"});</script>`));
    expect(r.ok && r.notes.join()).toMatch(/could not be verified statically/);
  });
});

describe("/board serves an imported page under the board CSP", () => {
  it("serves the imported HTML and script with private headers and a per-document script nonce", async () => {
    vi.resetModules();
    const r = importBoard({ html: read("index.html")!, readLocal: read });
    if (!r.ok) throw new Error("fixture");
    vi.doMock("../../src/board/ui", () => ({ BOARD_HTML: r.html, BOARD_JS: r.js }));
    const { handleBoard } = await import("../../src/worker/board");
    const { signSession, sha256Hex } = await import("../../src/board/session");
    const secretHash = await sha256Hex("s".repeat(43));
    const cookie = await signSession("salt-salt-salt-salt-salt-salt-12", { chatId: "c".repeat(32), secretHash, expiresAt: Date.now() + 60_000 });
    const env = { BOARD_ENABLED: "1", ID_SALT: "salt-salt-salt-salt-salt-salt-12", CHAT: { getByName: () => ({ boardCheck: async () => ({ expiresAt: Date.now() + 60_000 }) }) } } as never;
    const page = await handleBoard(new Request(BOARD_ORIGIN + "/board", { headers: { cookie: `__Host-bni_board=${cookie}` } }), env);
    expect(page.status).toBe(200);
    const nonce = (await page.text()).match(/nonce="([\w-]{43})" src="\/board\.js"/)?.[1];
    expect(nonce).toBeDefined();
    expect(page.headers.get("content-security-policy")).toContain(`script-src 'nonce-${nonce}' 'strict-dynamic'`);
    expect(page.headers.get("cache-control")).toMatch(/no-store/);
    const js = await handleBoard(new Request(BOARD_ORIGIN + "/board.js"), env);
    expect(js.status).toBe(200);
    expect(await js.text()).toContain("/api/board");
    vi.doUnmock("../../src/board/ui");
  });
});
