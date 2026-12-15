// Exercise only the public, browser-owned household state. Keep operator tests out of visit counters.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const origins = ["https://batteries.kinganlogic.com", "https://batteries-not-included.t-logandavis.workers.dev"];
if (process.argv[2] !== "--live") throw new Error("Pass --live for the deployed, synthetic, text-only household test.");
const battery = (count, included, evidence) => ({
  kind: "battery", key: "battery:AAA", name: "AAA", count, included, evidence,
  source: "manufacturer", resolution: "confirmed", done: false,
});
const state = {
  version: 1, gifts: [{
    id: "web-test", number: 1, name: "Public component example", identifier: null, identified: true,
    estimatedPrepMinutes: null, question: null, createdByEvent: "web", lookup: "done", requirements: [
      battery(3, "yes", "The receiver requires three AAA batteries (included)."),
      battery(2, "no", "The remote requires two AAA batteries (not included)."),
    ],
  }], inventory: { AAA: 3 }, ownedTools: [], nextGiftNumber: 2, events: [],
};
const commands = ["SHOP", "DONE 1 INSTALL FROM MY DRAWER", "SHOP", "UNDO 1 INSTALL", "SHOP"];
const browser = await chromium.launch();
try {
  for (const origin of origins) {
    const context = await browser.newContext({ serviceWorkers: "block" });
    // Load only the rendered document and our exact same-origin API. The synthetic test needs no visitor scripts.
    await context.route("**/*", route => {
      const req = route.request(), url = new URL(req.url());
      const navigation = req.isNavigationRequest() && req.method() === "GET" && url.pathname === "/capabilities/machines";
      const turn = req.method() === "POST" && url.pathname === "/api/brain" && !url.search;
      return url.origin === origin && (navigation || turn) ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    const home = await page.goto(origin + "/capabilities/machines", { waitUntil: "domcontentloaded" });
    assert.equal(home.status(), 200);
    assert.equal(new URL(page.url()).origin, origin);
    const steps = await page.evaluate(async ({ initial, commands }) => {
      let state = initial;
      const steps = [];
      for (const text of commands) {
        const resp = await fetch("/api/brain", { method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ state, text }) });
        if (!resp.ok) throw Error("Household step returned HTTP " + resp.status);
        const turn = await resp.json();
        if (turn.lookup !== "none") throw Error("Unexpected external lookup");
        state = turn.state;
        steps.push([state.inventory.AAA ?? 0, state.gifts[0]?.installation?.cells?.AAA ?? 0,
          state.gifts[0]?.requirements.filter(r => r.kind === "battery").length]);
      }
      return steps;
    }, { initial: state, commands });
    assert.deepEqual(steps, [[3,0,1], [1,2,1], [1,2,1], [3,0,1], [3,0,1]]);
    console.log(origin, "PASS: component normalization, installation, SHOP, undo, SHOP.");
    await context.close();
  }
} finally {
  await browser.close();
}
