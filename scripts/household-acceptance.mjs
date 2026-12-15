// Exercise the shipped surfaces on loopback with a synthetic storage binding.
// No provider, messaging, production analytics or private household is contacted.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const dir = await mkdtemp(join(tmpdir(), "bni-household-browser-"));
const modulePath = join(dir, "handler.mjs");
await build({ entryPoints: ["src/worker/handler.ts"], bundle: true, format: "esm", platform: "node", outfile: modulePath });
const { handleRequest } = await import(pathToFileURL(modulePath));
const env = { PUBLIC_LAUNCH: "1", LINQ_PHONE_NUMBER: "+14152946420", BOARD_ENABLED: "1",
  AGGREGATE: { getByName: () => ({ health: async () => ({ schemaVersion: 1 }) }) } };
const server = createServer(async (req, res) => {
  const reply = await handleRequest(new Request("http://localhost" + req.url), env);
  res.writeHead(reply.status, Object.fromEntries(reply.headers));
  res.end(Buffer.from(await reply.arrayBuffer()));
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch();
try {
  for (const width of [320, 390, 768, 1280]) {
    const ctx = await browser.newContext({ viewport: { width, height: 840 }, permissions: ["clipboard-read", "clipboard-write"] });
    await ctx.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    await page.goto(origin);
    const start = page.getByRole("link", { name: "Text START" });
    assert.equal(await start.getAttribute("href"), "sms:+14152946420?&body=START");
    assert.equal(await start.isVisible(), true);
    assert.equal(await page.locator(".start-qr").isVisible(), width >= 760);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: join(dir, width + "-home.png") });
    if (width >= 760) await page.locator(".start-qr svg").screenshot({ path: join(dir, "qr.png") });
    assert.equal(await page.getByRole("link", { name: "Human", exact: true }).getAttribute("aria-current"), "page");
    assert.equal(await page.getByRole("link", { name: "Machine", exact: true }).getAttribute("href"), "/capabilities/machines");
    await page.getByRole("link", { name: "Machine", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Product readiness for agents" }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Machine", exact: true }).getAttribute("aria-current"), "page");
    assert.ok((await page.getByRole("link", { name: "Chat on ASI:One" }).getAttribute("href")).startsWith("https://asi1.ai/ai/agent1"));
    assert.ok((await page.getByRole("link", { name: "Agentverse profile" }).getAttribute("href")).startsWith("https://agentverse.ai/agents/details/agent1"));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: join(dir, width + "-machine.png") });
    await page.goto(origin + "/try/");
    const set = async (key, qty) => {
      await page.locator(key).fill(String(qty));
      await page.locator(key).press("Tab");
    };
    const pick = name => page.locator('[data-scenario="' + name + '"]').click();
    const note = () => page.locator("pre.note").innerText();
    for (const n of [0, 2, 4, 7]) {
      await set("#aa-owned", n);
      await set("#aaa-owned", 2);
      await page.locator("#tool-owned").check();
      for (const path of ["missing-box", "conflict", "shopping", "conflict", "missing-box", "shopping"]) {
        await pick(path);
        if (path === "missing-box") {
          if (await page.getByText("First reply", { exact: true }).count()) await page.locator("[data-followup]").click();
          assert.equal(await page.getByRole("heading", { name: "Optional accessories" }).count(), 1);
        } else {
          const shown = await note();
          assert.equal(shown.includes("Pick up " + (4-n) + " × AA batteries"), n < 4);
          assert.equal(shown.includes("Verify before buying: AAA batteries"), path === "conflict");
          if (path === "shopping") {
            assert.equal(await page.locator("#aa-owned").inputValue(), String(n));
            assert.equal(await page.locator("#aaa-owned").inputValue(), "2");
            assert.equal(await page.locator("#tool-owned").isChecked(), true);
            assert.ok(shown.includes("3 × AAA batteries"));
          } else assert.doesNotMatch(shown, /Pick up \d+ × AAA batteries/);
          await page.locator("[data-copy]").click();
          await page.getByText("Shopping note copied.", { exact: true }).waitFor();
          assert.equal(await page.evaluate(() => navigator.clipboard.readText()), shown);
        }
      }
    }
    await page.locator("[data-reset]").click();
    await page.locator('[data-prep="1"][data-source="drawer"]').click();
    assert.match(await page.locator('[role="status"]').first().textContent() + await page.locator("#app").innerText(), /drawer does not cover/);
    await page.locator('[data-prep="1"][data-source="separate"]').click();
    assert.doesNotMatch(await note(), /× AA batteries/);
    assert.equal(await page.locator("#aa-owned").inputValue(), "0");
    await pick("conflict");
    assert.doesNotMatch(await note(), /× AA batteries/);
    await pick("shopping");
    await page.locator('[data-prep="1"][aria-pressed="true"]').click();
    assert.match(await note(), /4 × AA batteries/);
    await set("#aa-owned", 5);
    await page.locator('[data-prep="1"][data-source="drawer"]').click();
    assert.equal(await page.locator("#aa-owned").inputValue(), "1");
    await pick("missing-box"); await pick("shopping");
    await page.locator('[data-prep="1"][aria-pressed="true"]').click();
    assert.equal(await page.locator("#aa-owned").inputValue(), "5");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: join(dir, width + "-household.png") });
    assert.deepEqual(errors, []);
    await ctx.close();
    console.log(width + "px PASS — START and layout, 24 path transitions, clipboard, tool, installation, undo and reset");
  }
  console.log("Screenshots:", dir);
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
