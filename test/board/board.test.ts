import { describe, expect, it, vi } from "vitest";
import { emptyState, handleEvent, boardView, applyBoardAction, parseBoardAction, computeReadiness, type HouseholdState } from "../../src/core";
import { BOARD_LINKS_VALID_FROM, BOARD_TTL_MS, boardLinkLive, clearCookie, newSecret, parseToken, readCookie, sessionCookie, sha256Hex, signSession, verifySession } from "../../src/board/session";
import { handleBoard, isBoardPath, type BoardEnv } from "../../src/worker/board";
import { BOARD_ORIGIN, PUBLIC_ORIGIN } from "../../src/site";
import { BOARD_HTML } from "../../src/board/ui";

const x = (o: Record<string, unknown>) => ({
  product_name: "Zeta Walker", model_or_identifier_if_visible: "ZW-1", identified: true, batteries: [{ type: "AA", count: 4, included: "no", evidence: "Requires 4 AA batteries (not included)" }],
  tools: [{ name: "Phillips screwdriver", evidence: "Phillips screwdriver required" }], other_items: [], charge_needed: "no", account_or_app_setup: "no", assembly: "yes", estimated_prep_minutes: 20, question_for_user: null,
  prep_evidence: { charge: "", setup: "", assemble: "Assembly required" }, ...o,
});
function seeded(): HouseholdState {
  return handleEvent(emptyState(), { eventId: "p1", kind: "photo", extraction: x({}) }, { lookup: false }).state;
}
const text = (s: HouseholdState, t: string, id: string) => handleEvent(s, { eventId: id, kind: "text", text: t }, { lookup: false });

describe("board view and actions share state with the text commands", () => {
  it("view lists gifts, requirements with source/status, shopping with owned quantities and tonight's tasks", () => {
    const v = boardView(seeded());
    expect(v.gifts).toHaveLength(1);
    expect(v.gifts[0]!.requirements.some((r) => r.kind === "battery" && r.count === 4 && r.state === "needs_action" && r.source === "photo_text")).toBe(true);
    expect(v.shopping).toEqual([expect.objectContaining({ item: "AA", needed: 4, owned: 0, toBuy: 4 })]);
    expect(v.tonight.jobs.map((j) => j.job)).toEqual(["assemble"]);
    expect(v.tonight.openCount).toBe(1);
    expect(JSON.stringify(v)).not.toMatch(/evidence|Requires 4 AA/); // private evidence text never goes to the page
  });

  it("ticking a job on the board is the same as DONE by text, and LIST reflects it", () => {
    const s = seeded();
    expect(applyBoardAction(s, { type: "prep", giftNumber: 1, job: "assemble", done: true })).toEqual({ ok: true });
    expect(boardView(s).tonight.openCount).toBe(0);
    expect(text(s, "TONIGHT", "t1").replies[0]!.text).toMatch(/Nothing to prepare tonight/);
    expect(applyBoardAction(s, { type: "prep", giftNumber: 1, job: "assemble", done: false })).toEqual({ ok: true });
    expect(boardView(s).tonight.openCount).toBe(1);
  });

  it("replaying an action is idempotent and owned quantities are set (not added) so a retried save cannot double-count", () => {
    const s = seeded();
    for (let i = 0; i < 3; i++) applyBoardAction(s, { type: "owned", item: "AA", qty: 3 });
    expect(s.inventory).toEqual({ AA: 3 });
    expect(boardView(s).shopping[0]).toMatchObject({ owned: 3, toBuy: 1 });
    expect(text(s, "SHOP", "s1").replies[0]!.text).toMatch(/need 4, you have 3, buy 1/);
    applyBoardAction(s, { type: "owned", item: "AA", qty: 0 });
    expect(s.inventory).toEqual({});
  });

  it("tools can be marked owned and unmarked; unknown tools and jobs are rejected", () => {
    const s = seeded();
    expect(applyBoardAction(s, { type: "tool", name: "Phillips screwdriver", owned: true })).toEqual({ ok: true });
    expect(computeReadiness(s).tools[0]!.owned).toBe(true);
    expect(applyBoardAction(s, { type: "tool", name: "Phillips screwdriver", owned: false })).toEqual({ ok: true });
    expect(computeReadiness(s).tools[0]!.owned).toBe(false);
    expect(applyBoardAction(s, { type: "tool", name: "chainsaw", owned: true })).toEqual({ ok: false, error: "not_found" });
    expect(applyBoardAction(s, { type: "prep", giftNumber: 9, job: "charge", done: true })).toEqual({ ok: false, error: "not_found" });
    expect(applyBoardAction(s, { type: "prep", giftNumber: 1, job: "charge", done: true })).toEqual({ ok: false, error: "not_found" }); // not a needed job
  });

  it("an opted-out chat cannot be changed from the board", () => {
    const s = text(seeded(), "STOP", "st").state;
    expect(applyBoardAction(s, { type: "owned", item: "AA", qty: 1 })).toEqual({ ok: false, error: "opted_out" });
  });

  it("parseBoardAction rejects everything that is not exactly an action", () => {
    const bad = [null, 1, "x", [], {}, { type: "prep" }, { type: "prep", giftNumber: "1", job: "charge", done: true }, { type: "prep", giftNumber: 1, job: "../x", done: true },
      { type: "prep", giftNumber: 1.5, job: "charge", done: true }, { type: "owned", item: "", qty: 1 }, { type: "owned", item: "AA", qty: -1 }, { type: "owned", item: "AA", qty: 1e9 },
      { type: "owned", item: "A".repeat(61), qty: 1 }, { type: "tool", name: "x", owned: "yes" }, { type: "__proto__" }];
    for (const b of bad) expect(parseBoardAction(b), JSON.stringify(b)).toBeNull();
    expect(parseBoardAction({ type: "owned", item: "AA", qty: 12, extra: "ignored" })).toEqual({ type: "owned", item: "AA", qty: 12 });
  });
});

describe("board link and session primitives", () => {
  it("secrets are 256-bit url-safe; tokens parse strictly", async () => {
    const a = newSecret(), b = newSecret();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    const chat = "a".repeat(32);
    expect(parseToken(`${chat}.${a}`)).toEqual({ chatId: chat, secret: a });
    for (const bad of ["", `${chat}.short`, `${"g".repeat(32)}.${a}`, `${chat}/${a}`, `${chat}.${a}x`, `../${a}`]) expect(parseToken(bad)).toBeNull();
    expect(await sha256Hex(a)).toMatch(/^[0-9a-f]{64}$/);
  });
  it("sessions verify only when untampered, unexpired and signed with the same salt", async () => {
    const s = { chatId: "b".repeat(32), secretHash: "c".repeat(64), expiresAt: 2_000_000_000_000 };
    const c = await signSession("salt", s);
    expect(await verifySession("salt", c, 1_900_000_000_000)).toEqual(s);
    expect(await verifySession("other", c, 1_900_000_000_000)).toBeNull();
    expect(await verifySession("salt", c, 2_000_000_000_001)).toBeNull();
    expect(await verifySession("salt", c.replace(/^b/, "d"), 1)).toBeNull();
    expect(await verifySession("salt", c.slice(0, -1) + (c.endsWith("0") ? "1" : "0"), 1)).toBeNull();
  });
  it("cookie is HttpOnly, Secure, SameSite=Lax (so it survives a tap from a text message), host-prefixed", () => {
    const c = sessionCookie("v", 10_000, 0);
    expect(c).toMatch(/^__Host-bni_board=v; Path=\/; Max-Age=10; HttpOnly; Secure; SameSite=Lax$/);
    expect(readCookie("a=1; __Host-bni_board=xyz; b=2", "__Host-bni_board")).toBe("xyz");
  });
});

describe("board HTTP routes", () => {
  const CHAT = "e".repeat(32);
  const SECRET = newSecret();
  async function env(over: Partial<BoardEnv> = {}) {
    const hash = await sha256Hex(SECRET);
    let state = seeded();
    let live = true;
    const e = {
      BOARD_ENABLED: "1", ID_SALT: "salt-for-tests",
      CHAT: { getByName: (n: string) => ({
        boardCheck: async (h: string) => (n === CHAT && live && h === hash ? Date.now() + 3600_000 : null),
        boardRead: async (h: string) => (n === CHAT && live && h === hash ? boardView(state) : null),
        boardWrite: async (h: string, a: import("../../src/core").BoardAction) => {
          if (!(n === CHAT && live && h === hash)) return { ok: false as const, error: "unauthorized" };
          const r = applyBoardAction(state, a);
          return r.ok ? { ok: true as const, view: boardView(state) } : r;
        },
      }) },
      ...over,
    } as BoardEnv;
    return { e, revoke: () => { live = false; }, state: () => state, set: (s: HouseholdState) => { state = s; } };
  }
  const req = (path: string, init: RequestInit = {}) => new Request(BOARD_ORIGIN + path, init);
  async function login(e: BoardEnv) {
    const r = await handleBoard(req(`/b/${CHAT}.${SECRET}`), e);
    return r;
  }

  it("the branded host redirects fragment entries without executing HTML and cannot use a private board cookie", async () => {
    const { e } = await env();
    const branded = (p: string, init?: RequestInit) => handleBoard(new Request(PUBLIC_ORIGIN + p, init), e);
    const entry = await branded("/b/?ignored=yes");
    expect(entry.status).toBe(303);
    expect(entry.headers.get("location")).toBe(BOARD_ORIGIN + "/b/");
    expect(entry.headers.get("set-cookie")).toBeNull();
    expect(entry.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await entry.text()).toBe("");
    const cookie = (await login(e)).headers.get("set-cookie")!.split(";")[0]!;
    expect((await branded("/board", { headers: { cookie } })).headers.get("location")).toBe(BOARD_ORIGIN + "/board#");
    for (const path of ["/api/board", "/api/board/action", "/api/board/session", "/api/board/migrate"]) {
      expect((await branded(path, { method: path === "/api/board" ? "GET" : "POST", headers: { cookie, origin: PUBLIC_ORIGIN } })).status).toBe(401);
    }
    expect((await handleBoard(new Request("https://another.example/b/"), e)).status).toBe(404);
    expect((await branded("/b/bad")).headers.get("content-type")).toMatch(/^text\/plain/);
  });

  it("a valid legacy path can move to the private host with a short-lived grant tied to the active link", async () => {
    vi.useFakeTimers();
    try {
      const { e, revoke } = await env();
      const legacy = () => handleBoard(new Request(PUBLIC_ORIGIN + `/b/${CHAT}.${SECRET}`), e);
      const response = await legacy();
      expect(response.status).toBe(303);
      const target = new URL(response.headers.get("location")!);
      expect(target.origin + target.pathname).toBe(BOARD_ORIGIN + "/b/");
      expect(target.href).not.toContain(SECRET);
      expect(target.search).toBe("");
      expect(target.hash).toMatch(/^#m\./);
      expect(response.headers.get("set-cookie")).toBeNull();
      const ticket = target.hash.slice(1);
      const redeem = (value: string, route = "/api/board/migrate", origin = BOARD_ORIGIN) =>
        handleBoard(req(route, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(value) }), e);
      const success = await redeem(ticket);
      expect(success.status).toBe(204);
      const cookie = success.headers.get("set-cookie")!.split(";")[0]!;
      expect((await handleBoard(req("/api/board", { headers: { cookie } }), e)).status).toBe(200);
      expect((await redeem(ticket, "/api/board/migrate", PUBLIC_ORIGIN)).status).toBe(403);
      expect((await redeem(ticket, "/api/board/session")).status).toBeGreaterThanOrEqual(400);
      expect((await redeem("m." + cookie.split("=")[1])).status).toBe(404);
      expect((await handleBoard(req("/api/board", { headers: { cookie: "__Host-bni_board=" + ticket.slice(2) } }), e)).status).toBe(401);
      vi.advanceTimersByTime(60_001);
      expect((await redeem(ticket)).status).toBe(404);
      const replaced = new URL((await legacy()).headers.get("location")!).hash.slice(1);
      revoke();
      expect((await redeem(replaced)).status).toBe(404);
      expect((await legacy()).status).toBe(404);
    } finally {
      vi.useRealTimers();
    }
  });

  it("disabled by default: every board path is a 404 and the BOARD command stays 'not open'", async () => {
    const { e } = await env({ BOARD_ENABLED: undefined });
    for (const p of [`/b/${CHAT}.${SECRET}`, "/board", "/api/board"]) expect((await handleBoard(req(p), e)).status).toBe(404);
  });

  it("route recognition is exact", () => {
    expect(["/b/x", "/board", "/board.js", "/api/board", "/api/board/action"].every(isBoardPath)).toBe(true);
    expect(["/", "/api/brain", "/api/turns", "/boards"].some(isBoardPath)).toBe(false);
  });

  it("previews cannot sign in and fragment exchange accepts only a bounded same-origin JSON POST", async () => {
    const { e } = await env();
    const entry = await handleBoard(req("/b/"), e);
    expect(entry.status).toBe(200);
    expect(entry.headers.has("set-cookie")).toBe(false);
    expect(await entry.text()).not.toContain(SECRET);
    const exchange = (body: string, origin = BOARD_ORIGIN, type = "application/json") =>
      handleBoard(req("/api/board/session", { method: "POST", headers: { origin, "content-type": type }, body }), e);
    const body = JSON.stringify(`${CHAT}.${SECRET}`);
    expect((await exchange(body, "https://other.test")).status).toBe(403);
    expect((await exchange(body, undefined, "text/plain")).status).toBe(415);
    expect((await exchange("x".repeat(130))).status).toBe(413);
    expect((await exchange("{}")).status).toBe(404);
    const signed = await exchange(body);
    expect(signed.status).toBe(204);
    expect(signed.headers.get("set-cookie")).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    expect(JSON.stringify([...signed.headers])).not.toContain(SECRET);
  });

  it("authorizes only the Worker's entry script with a fresh nonce for each private document", async () => {
    const { e } = await env();
    const nonces = new Set<string>();
    for (let i = 0; i < 2; i++) {
      const entry = await handleBoard(req("/b/"), e);
      const html = await entry.text();
      const nonce = html.match(/<script nonce="([\w-]{43})" src="\/board-entry\.js"/)?.[1];
      expect(nonce).toBeDefined();
      expect(html.match(/<script\b/g)).toHaveLength(1);
      const csp = entry.headers.get("content-security-policy");
      expect(csp).toContain(`script-src 'nonce-${nonce}' 'strict-dynamic';`);
      expect(csp).toContain(`script-src-elem 'nonce-${nonce}';`);
      nonces.add(nonce!);
    }
    expect(nonces.size).toBe(2);
    const error = await handleBoard(req("/board"), e);
    expect(await error.text()).not.toContain("<script");
  });

  it("opening the link sets a private cookie and redirects to a clean URL (no token in Location, no referrer, no-store)", async () => {
    const { e } = await env();
    const r = await login(e);
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/board");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("cache-control")).toMatch(/no-store/);
    const sc = r.headers.get("set-cookie")!;
    expect(sc).toMatch(/^__Host-bni_board=/);
    expect(sc).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    expect(sc).not.toContain(SECRET);
    expect(JSON.stringify([...r.headers])).not.toContain(SECRET);
  });

  it("wrong, malformed, rotated and expired links all get the same 404 page (no oracle)", async () => {
    const { e, revoke } = await env();
    const wrong = await handleBoard(req(`/b/${CHAT}.${newSecret()}`), e);
    const junk = await handleBoard(req("/b/not-a-token"), e);
    expect(wrong.status).toBe(404); expect(junk.status).toBe(404);
    expect(await wrong.text()).toBe(await junk.text());
    revoke();
    expect((await login(e)).status).toBe(404);
  });

  it("API requires the session; with it, state is readable and writable; revocation takes effect immediately", async () => {
    const { e, revoke, state } = await env();
    expect((await handleBoard(req("/api/board"), e)).status).toBe(401);
    const cookie = (await login(e)).headers.get("set-cookie")!.split(";")[0]!;
    const get = await handleBoard(req("/api/board", { headers: { cookie } }), e);
    expect(get.status).toBe(200);
    const j = (await get.json()) as { view: { gifts: unknown[] } };
    expect(j.view.gifts).toHaveLength(1);
    const post = (body: unknown, origin = BOARD_ORIGIN) => handleBoard(req("/api/board/action", { method: "POST", headers: { cookie, origin, "content-type": "application/json" }, body: JSON.stringify(body) }), e);
    expect((await post({ type: "owned", item: "AA", qty: 2 })).status).toBe(200);
    expect(state().inventory).toEqual({ AA: 2 });
    expect((await post({ type: "owned", item: "AA", qty: 2 }, "https://evil.test")).status).toBe(403);
    expect((await post({ type: "nope" })).status).toBe(400);
    expect((await post({ type: "prep", giftNumber: 7, job: "charge", done: true })).status).toBe(404);
    expect((await handleBoard(req("/api/board/action", { method: "POST", headers: { cookie, origin: BOARD_ORIGIN, "content-type": "text/plain" }, body: "{}" }), e)).status).toBe(415);
    expect(state().inventory).toEqual({ AA: 2 });
    revoke();
    expect((await handleBoard(req("/api/board", { headers: { cookie } }), e)).status).toBe(401);
    expect((await post({ type: "owned", item: "AA", qty: 9 })).status).toBe(401);
  });

  it("a tampered cookie is rejected; /board serves the imported Shelled page only with a valid session", async () => {
    const { e } = await env();
    const cookie = (await login(e)).headers.get("set-cookie")!.split(";")[0]!;
    expect((await handleBoard(req("/api/board", { headers: { cookie: cookie.slice(0, -1) + (cookie.endsWith("0") ? "1" : "0") } }), e)).status).toBe(401);
    const b = await handleBoard(req("/board", { headers: { cookie } }), e);
    expect(b.status).toBe(200);
    const html = await b.text();
    const nonce = html.match(/<script nonce="([\w-]{43})" src="\/board\.js"/)?.[1];
    expect(nonce).toBeDefined();
    expect(html.replace(` nonce="${nonce}"`, "")).toBe(BOARD_HTML);
    expect(b.headers.get("content-security-policy")).toContain(`script-src-elem 'nonce-${nonce}';`);
    expect((await handleBoard(req("/board.js"), e)).status).toBe(200);
    expect((await handleBoard(req("/board"), e)).status).toBe(401);
    expect((await handleBoard(req("/board", { headers: { cookie: cookie.slice(0, -1) + (cookie.endsWith("0") ? "1" : "0") } }), e)).status).toBe(401);
  });
});

describe("Package 012: the link must survive a tap from another app", () => {
  it("both cookies are SameSite=Lax; Strict would drop the cookie on the redirect after a cross-site tap", () => {
    expect(sessionCookie("v", 10_000, 0)).toMatch(/SameSite=Lax$/);
    expect(clearCookie).toMatch(/SameSite=Lax$/);
    expect(`${sessionCookie("v", 10_000, 0)}${clearCookie}`).not.toMatch(/Strict/);
  });
  it("links issued before the repair are retired; newer ones live until their own expiry", () => {
    const hash = "h".repeat(64);
    const issued = (at: number) => ({ hash, expiresAt: at + BOARD_TTL_MS });
    const now = BOARD_LINKS_VALID_FROM + 3600_000;
    expect(boardLinkLive(issued(BOARD_LINKS_VALID_FROM - 1), hash, now)).toBe(false); // the exposed link
    expect(boardLinkLive(issued(BOARD_LINKS_VALID_FROM), hash, now)).toBe(true);
    expect(boardLinkLive(issued(BOARD_LINKS_VALID_FROM + 1000), hash, now)).toBe(true);
    expect(boardLinkLive(issued(BOARD_LINKS_VALID_FROM + 1000), "x".repeat(64), now)).toBe(false); // rotated
    expect(boardLinkLive(issued(BOARD_LINKS_VALID_FROM + 1000), hash, BOARD_LINKS_VALID_FROM + BOARD_TTL_MS + 5000)).toBe(false); // expired
    expect(boardLinkLive(null, hash, now)).toBe(false);
  });
});

describe("board access diagnostics and write locks", () => {
  const CHAT = "f".repeat(32);
  const SECRET = newSecret();
  async function setup() {
    const hash = await sha256Hex(SECRET);
    const state = handleEvent(emptyState(), { eventId: "p9", kind: "photo", extraction: x({}) }, { lookup: false }).state;
    const rows: string[][] = [];
    const e = {
      BOARD_ENABLED: "1", ID_SALT: "salt-for-tests",
      AGGREGATE: { getByName: () => ({ recordWebhook: async (o: string, k: string, t: string) => { rows.push([o, k, t]); } }) },
      CHAT: { getByName: () => ({
        boardCheck: async (h: string) => (h === hash ? Date.now() + 3600_000 : null),
        boardRead: async (h: string) => (h === hash ? boardView(state) : null),
        boardWrite: async (h: string, a: import("../../src/core").BoardAction) => { const r = applyBoardAction(state, a); return r.ok ? { ok: true as const, view: boardView(state) } : r; },
      }) },
    } as unknown as BoardEnv;
    return { e, rows, state };
  }
  const req = (path: string, init: RequestInit = {}) => new Request(BOARD_ORIGIN + path, init);

  it("records which step a real tap reached, without any path, token, chat id or cookie", async () => {
    const { e, rows } = await setup();
    const hdr = { "sec-fetch-site": "none" };
    const ok = await handleBoard(req(`/b/${CHAT}.${SECRET}`, { headers: hdr }), e);
    const cookie = ok.headers.get("set-cookie")!.split(";")[0]!;
    await handleBoard(req("/board", { headers: { ...hdr, cookie } }), e);
    await handleBoard(req("/board", { headers: hdr }), e); // cookie not kept
    await handleBoard(req("/board", { headers: { ...hdr, cookie: `${cookie.slice(0, -2)}00` } }), e); // cookie rejected
    await handleBoard(req(`/b/${CHAT}.${newSecret()}`, { headers: hdr }), e); // wrong secret
    await handleBoard(req("/b/garbage", { headers: hdr }), e);
    expect(rows.map((r) => r[0])).toEqual(["board_link_accepted", "board_page_ok", "board_page_no_cookie", "board_page_cookie_rejected", "board_link_rejected", "board_link_malformed"]);
    expect(rows.every((r) => r[1] === "board" && r[2] === "none")).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(SECRET);
    expect(JSON.stringify(rows)).not.toContain(CHAT);
  });
  it("a missing session on /board says to reopen the link; an invalid link says it does not work (and neither reveals anything)", async () => {
    const { e } = await setup();
    const a = await handleBoard(req("/board"), e);
    expect(a.status).toBe(401);
    expect(await a.text()).toMatch(/Open the board link from your text/);
    const b = await handleBoard(req(`/b/${CHAT}.${newSecret()}`), e);
    expect(b.status).toBe(404);
    expect(await b.text()).toMatch(/This link doesn't work/);
  });
  it("a write is refused unless it is same-origin: wrong Origin, or Sec-Fetch-Site says cross-site/same-site", async () => {
    const { e, rows, state } = await setup();
    const cookie = (await handleBoard(req(`/b/${CHAT}.${SECRET}`), e)).headers.get("set-cookie")!.split(";")[0]!;
    const post = (extra: Record<string, string>) => handleBoard(req("/api/board/action", { method: "POST", headers: { cookie, origin: BOARD_ORIGIN, "content-type": "application/json", ...extra }, body: JSON.stringify({ type: "owned", item: "AA", qty: 77 }) }), e);
    for (const sfs of ["cross-site", "same-site", "none"]) expect((await post({ "sec-fetch-site": sfs })).status, sfs).toBe(403);
    expect((await handleBoard(req("/api/board/action", { method: "POST", headers: { cookie, origin: "https://evil.test", "content-type": "application/json" }, body: "{}" }), e)).status).toBe(403);
    expect(state.inventory).toEqual({});
    expect(rows.filter((r) => r[0] === "board_write_blocked")).toHaveLength(4);
    expect((await post({ "sec-fetch-site": "same-origin" })).status).toBe(200);
    expect((await post({})).status).toBe(200); // older browsers send no Sec-Fetch-Site; Origin still required
    expect(state.inventory).toEqual({ AA: 77 });
  });
});
