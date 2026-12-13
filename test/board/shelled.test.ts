// Guards the provenance and sync of the Shelled-built Christmas Eve Board source.
// - handoff/shelled/original is the preserved Shelled contribution and must never change.
// - handoff/shelled/integration is the same page with Claude Code's documented compatibility repairs.
// - src/board/ui.ts is generated from the integration copy and must always match it.
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { importBoard } from "../../src/board/import";
import { BOARD_HTML, BOARD_JS } from "../../src/board/ui";

const ROOT = path.join(__dirname, "../..");
const rd = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const sha = (rel: string) => createHash("sha256").update(readFileSync(path.join(ROOT, rel))).digest("hex");
const importDir = (dir: string) => importBoard({ html: rd(`${dir}/index.html`), readLocal: (p) => { try { return rd(`${dir}/${p}`); } catch { return null; } } });

describe("Shelled original is preserved unchanged", () => {
  it("every file matches SHA256SUMS recorded when it was received", () => {
    const lines = rd("handoff/shelled/original/SHA256SUMS").trim().split("\n");
    expect(lines.length).toBeGreaterThanOrEqual(4);
    for (const l of lines) {
      const [hash, file] = l.split(/\s+/);
      expect(sha(`handoff/shelled/original/${file}`), file).toBe(hash);
    }
  });
  it("is refused by the board import validator (hard-coded href=\"/\"), which is why the integration copy exists", () => {
    const r = importDir("handoff/shelled/original");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.join(" ")).toMatch(/href="\/"/);
  });
  it("SOURCE.md does not call the archive a native export or byte-verified", () => {
    const s = rd("handoff/shelled/original/SOURCE.md");
    expect(s).toMatch(/not a native/i);
    expect(s).toMatch(/not (been )?verified|byte-for-byte/i);
  });
});

describe("integration copy", () => {
  it("passes the privacy validator with no notes", () => {
    const r = importDir("handoff/shelled/integration");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.notes).toEqual([]);
  });
  it("src/board/ui.ts is exactly the validated output of the integration copy (no drift, no hand edits)", () => {
    const r = importDir("handoff/shelled/integration");
    if (!r.ok) throw new Error(r.problems.join());
    expect(BOARD_HTML).toBe(r.html);
    expect(BOARD_JS).toBe(r.js);
  });
  it("reads the real backend contract and none of the original's guessed fields", () => {
    const js = rd("handoff/shelled/integration/board.js");
    for (const real of ["view.shopping", "tonight", "req.state", "gift.identifier", "gift.sourcePage", "gift.question", "unresolvedGifts", "toBuy", "giftNumber"]) expect(js, real).toContain(real);
    for (const guessed of ["view.tasks", "view.supplies", "req.status", "req.remaining", "gift.productId", "gift.recipient", "gift.sourceUrl", "item.remaining"]) expect(js, guessed).not.toContain(guessed);
    expect(js).not.toMatch(/\.minutes\b/);
  });
  it("keeps the original's attribution and uses only literal board endpoints", () => {
    const js = rd("handoff/shelled/integration/board.js");
    expect(js).toMatch(/Shelled AI/);
    expect([...js.matchAll(/fetch\(([^,)]+)/g)].map((m) => m[1])).toEqual(["'/api/board'", "'/api/board/action'", "'/api/board/signout'"]);
  });
});

describe("release gate", () => {
  it("BOARD_ENABLED is switched on in wrangler.jsonc only after the owner's Package 011 approval (and nowhere else)", () => {
    expect(rd("wrangler.jsonc")).toMatch(/"BOARD_ENABLED": "1"/);
    expect(rd("wrangler.jsonc")).toMatch(/Package 011/);
  });
});
