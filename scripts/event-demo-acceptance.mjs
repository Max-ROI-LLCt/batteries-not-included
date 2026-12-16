// Browser actions use only the public example household. External analytics are suppressed.
import assert from "node:assert/strict";
import {chromium} from "playwright-core";
import {build} from "esbuild";
import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";

const base="https://batteries.kinganlogic.com";
const event="https://app.merryshipmas.com";
const live=process.argv.includes("--live");
const baseline=process.argv.includes("--baseline");
let handle;
if (!live) {
  const modulePath=join(await mkdtemp(join(tmpdir(),"bni-frame-")),"worker.mjs");
  await build({entryPoints:["src/worker/handler.ts"],bundle:true,format:"esm",platform:"node",outfile:modulePath});
  handle=(await import(pathToFileURL(modulePath))).handleRequest;
}
const env={PUBLIC_LAUNCH:"1",LINQ_PHONE_NUMBER:"+14152946420",BOARD_ENABLED:"1",AGGREGATE:{getByName:()=>({health:async()=>({schemaVersion:1})})}};
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
try {
  for(const width of [390,1280]) {
    for(const [parent,path,allowClipboard] of [[event,"/",true],[event,"/",false],["https://unrelated.invalid","/",false],["https://unrelated.invalid","/try/",false]]) {
      const context=await browser.newContext({viewport:{width,height:840},isMobile:width===390,hasTouch:width===390});
      if(allowClipboard)await context.grantPermissions(["clipboard-read","clipboard-write"],{origin:base});
      const page=await context.newPage();
      const refusals=[];
      page.on("console",m=>{if(m.text().includes("frame-ancestors"))refusals.push(m.text())});
      await page.route("**/*",async route=>{
        const url=new URL(route.request().url());
        if(url.origin===parent && url.pathname==="/bni-test")return route.fulfill({contentType:"text/html",body:
          '<meta name="viewport" content="width=device-width"><iframe title="BNI" style="margin:0;width:100%;height:820px" '+(allowClipboard?'allow="clipboard-read; clipboard-write"':'')+' src="'+base+path+'"></iframe>'});
        if(url.origin!==base || route.request().method()!=="GET" || url.pathname.startsWith("/.webmcp/"))return route.abort();
        if(live)return route.continue();
        const response=await handle(new Request(url),env);
        return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
      });
      await page.goto(parent+"/bni-test");
      const f=page.frameLocator("iframe");
      if(parent!==event) {
        await page.waitForFunction(()=>document.querySelector("iframe")!=null);
        await assert.rejects(f.locator("h1").waitFor({timeout:2200}));
        assert.ok(refusals.length);
      } else {
        const links=f.getByRole("link",{name:"Try the demo",exact:true});
        await links.first().waitFor();
        assert.equal(await f.locator('a[href="/try/"]').count(),2);
        const visible = await links.count();
        assert.ok(visible >= 1);
        // Exercise both homepage entrances across delegated and ordinary event iframe configurations.
        await links.nth(allowClipboard?0:visible-1).click();
        if(baseline){
          await assert.rejects(f.getByRole("heading",{name:"Try a household"}).waitFor({timeout:2500}));
          assert.ok(refusals.length);await context.close();console.log({width,parent,entryBlocked:true});continue;
        }
        await f.getByRole("heading",{name:"Try a household"}).waitFor();
        const set=async(sel,n)=>{await f.locator(sel).fill(String(n));await f.locator(sel).press("Tab")};
        const scenario=id=>f.locator('[data-scenario="'+id+'"]').click();
        await set("#aa-owned",4);await set("#aaa-owned",2);await f.locator("#tool-owned").check();
        await scenario("missing-box");await f.locator("[data-followup]").click();
        await f.getByRole("heading",{name:"Optional accessories"}).waitFor();
        await scenario("conflict");assert.match(await f.locator("pre.note").innerText(),/Verify before buying: AAA batteries/);
        await scenario("shopping");assert.equal(await f.locator("#aa-owned").inputValue(),"4");
        const note=await f.locator("pre.note").innerText();assert.match(note,/3 × AAA batteries/);
        await f.locator("[data-copy]").click();
        if(allowClipboard){
          await f.getByText("Shopping note copied.",{exact:true}).waitFor({timeout:4000});
          assert.equal(await f.locator("body").evaluate(()=>navigator.clipboard.readText()),note);
        }else{
          await f.getByText(/Shopping note copied|Copy is unavailable/).waitFor();
          assert.equal(await f.locator("pre.note").innerText(),note);
        }
        await f.locator('[data-prep="1"][data-source="drawer"]').click();
        assert.equal(await f.locator("#aa-owned").inputValue(),"0");
        await scenario("conflict");await scenario("shopping");
        await f.locator('[data-prep="1"][aria-pressed="true"]').click();
        assert.equal(await f.locator("#aa-owned").inputValue(),"4");
        await f.locator("[data-reset]").click();
        assert.notEqual(await f.locator("#aa-owned").inputValue(),"4");
        await f.getByRole("link",{name:"Human",exact:true}).click();
        await f.getByRole("link",{name:"Text START"}).waitFor();
        assert.equal(await page.url(),parent+"/bni-test");
      }
      console.log(JSON.stringify({width,parent,path,allowClipboard,live,outcome:"passed"}));
      await context.close();
    }
  }
}finally{await browser.close()}
