// Anonymous release check. Exercises the branded redirect and the private host as a browser would.
import assert from "node:assert/strict";
import { chromium, webkit, firefox } from "playwright-core";

const publicOrigin = "https://batteries.kinganlogic.com";
const boardOrigin = "https://batteries-not-included.t-logandavis.workers.dev";
async function checkEntry(browser) {
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  const expected = new Set([publicOrigin + "/b/", boardOrigin + "/b/", boardOrigin + "/board-entry.js"]);
  const start = await ctx.request.get(publicOrigin + "/b/", { maxRedirects: 0 });
  assert.equal(start.status(), 303, "The branded entry must redirect before returning a document");
  assert.equal(start.headers().location, boardOrigin + "/b/");
  assert.equal(start.headers()["referrer-policy"], "no-referrer");
  assert.match(start.headers()["cache-control"], /no-store/);
  assert.equal(start.headers()["set-cookie"], undefined);
  assert.equal((await start.body()).length, 0);

  let additionalScripts = 0;
  await ctx.route("**/*", (route) => {
    const request = route.request();
    if (request.method() === "GET" && expected.has(request.url())) return route.continue();
    if (request.resourceType() === "script") additionalScripts++;
    return route.abort();
  });
  const page = await ctx.newPage();
  const response = await page.goto(publicOrigin + "/b/");
  assert.equal(response.status(), 200);
  assert.equal(response.url(), boardOrigin + "/b/");
  assert.equal(await response.headerValue("referrer-policy"), "no-referrer");
  assert.match(await response.headerValue("cache-control"), /no-store/);
  assert.equal(await response.headerValue("set-cookie"), null);
  await page.getByText(/Open the full link in your text/).waitFor();
  assert.equal(additionalScripts, 0, "An additional script was allowed to make a network request");
  assert.equal(await page.locator("script").count(), 1);
  const nonce = await page.locator('script[src="/board-entry.js"]').evaluate((s) => s.nonce);
  assert.match(nonce, /^[\w-]{43}$/, "The entry script must have a release nonce");
  const directives = (await response.headerValue("content-security-policy")).split(";").map((line) => line.trim().split(/\s+/));
  const sources = (name) => directives.find(([key]) => key === name)?.slice(1);
  assert.deepEqual(sources("script-src-elem"), [`'nonce-${nonce}'`], "Expected a nonce-only script element policy");
  assert.ok(sources("script-src")?.includes("'strict-dynamic'"));
  assert.ok(sources("script-src")?.includes(`'nonce-${nonce}'`));
  await ctx.close();
}

for (const engine of [chromium, webkit, firefox]) {
  const browser = await engine.launch(engine === chromium ? { args: ["--no-sandbox"] } : {});
  try {
    await checkEntry(browser);
    console.log(`${engine.name()} passed. The branded link opened the private origin, only the entry script loaded, and no cookie was set.`);
  } catch (error) {
    console.error(`${engine.name()} failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
