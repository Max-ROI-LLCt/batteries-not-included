import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { homepageSeason } from "../public/season.js";

const [origin, output, mode] = process.argv.slice(2);
const live = mode === "live";
if (!origin || !output || (!live && new URL(origin).hostname !== "127.0.0.1")) {
  throw Error("Supply origin, private artifact directory and local or live");
}
await mkdir(output,{recursive:true});
const rows=[];
const browser=await chromium.launch();
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const sizes=[320,390,768,1280,1920];
const assets=["bni-icon.png","bni-favicon.png","bni-december.webp","bni-everyday.webp","bni-avatar.webp","bni-banner.webp"];
const zone="America/Chicago";
async function context(width,options={}) {
  const ctx=await browser.newContext({viewport:{width,height:width<400?740:900},timezoneId:zone,...options});
  await ctx.route("https://app.merryshipmas.com/**",route=>route.abort());
  return ctx;
}
async function scene(page,name) {
  const image=page.locator("#readiness-scene");
  await page.waitForFunction(file=>{const i=document.querySelector("#readiness-scene");return i?.complete && i.naturalWidth>0 && i.currentSrc.endsWith(file)}, "/brand/bni-"+name+".webp");
  assert.equal(await image.evaluate(i=>i.naturalWidth),name==="avatar"?768:1254);
  await image.evaluate(i=>i.decode());
}
try {
  const client=await context(1280);
  for (const file of assets) {
    const r=await client.request.get(origin+"/brand/"+file);
    assert.equal(r.status(),200,file);assert.equal(r.headers()["content-type"]?.split(";")[0],"image/"+(file.endsWith(".png")?"png":"webp"),file);
    const expected=await readFile(new URL("../public/brand/"+file,import.meta.url));assert.equal(sha(await r.body()),sha(expected),file);
    rows.push({asset:file,sha256:sha(expected),bytes:expected.length});
  }
  assert.equal((await client.request.get(origin+"/Preview.html")).status(),404);
  assert.equal((await client.request.get(origin+"/BNI-R6.txt")).status(),404);
  await client.close();
  const cases=live?[["real-date",null]]:[["december","2026-12-15T16:00:00Z"],["everyday","2027-01-01T16:00:00Z"]];
  for (const [label,instant] of cases) for (const width of sizes) {
    const ctx=await context(width); const page=await ctx.newPage();
    if(instant) await page.clock.install({time:new Date(instant)});
    const response=await page.goto(origin+"/");assert.equal(response.status(),200);
    const expected=live?await page.evaluate(()=>new Date().getMonth()===11?"december":"everyday"):label;
    await scene(page,expected);
    await page.locator("nav.top .brand img").evaluate(img=>img.decode());
    const layout=await page.evaluate(()=>{
      const el=s=>document.querySelector(s);
      const box=s=>{const r=el(s).getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,b:r.bottom,r:r.right}};
      const start=box(".cta"),logo=el(".brand img"),picture=el("#readiness-scene");
      return {viewport:innerWidth,height:innerHeight,scroll:document.documentElement.scrollWidth,icon:box(".brand img"),iconPixels:logo.naturalWidth,start,
        clickable:el(".cta").contains(document.elementFromPoint(start.x+start.w/2,start.y+start.h/2)),
        nav:box("nav.top"),hero:box(".hero"),art:box("#readiness-scene"),title:box(".hero h1"),first:box(".hero h1 span"),second:box(".hero h1 em"),
        lineHeight:parseFloat(getComputedStyle(el(".hero h1")).lineHeight),gold:getComputedStyle(el(".hero h1 em")).color,
        colors:[[".hero", "h1 span"],[".hero","h1 em"],[".hero",".lede"],[".cta",".cta"]].map(([bg,fg])=>{
          const rgb=s=>s.match(/\d+/g).slice(0,3).map(Number).map(c=>c/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
          const y=values=>values[0]*.2126+values[1]*.7152+values[2]*.0722;
          const background=getComputedStyle(bg===".hero"?document.body:el(bg)).backgroundColor;
          const a=y(rgb(background)),b=y(rgb(getComputedStyle(el(fg)).color));
          return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
        }),fit:getComputedStyle(picture).objectFit,fallback:picture.dataset.fallback??null,
        privateLink:el(".cta").getAttribute("href"),qr:getComputedStyle(el(".start-qr")).display!=="none",caption:el(".readiness-art figcaption").innerText};
    });
    await page.screenshot({path:join(output,label+"-"+width+".png")});
    assert.ok(layout.colors.every(ratio=>ratio>=4.5));
    assert.equal(layout.scroll,width);assert.equal(layout.iconPixels,128);assert.ok(layout.icon.w>=40&&layout.icon.w<=44&&layout.icon.h===layout.icon.w);
    assert.ok(layout.art.x>=0 && layout.art.r<=width+1 && layout.art.w>230 && Math.abs(layout.art.w-layout.art.h)<2 && layout.fit==="contain" && !layout.fallback);
    assert.ok(layout.start.y>=layout.nav.b && layout.start.b<layout.height && layout.clickable);
    assert.equal(layout.gold,"rgb(255, 211, 118)");assert.equal(layout.privateLink,"sms:+14152946420?&body=START");
    assert.ok(layout.caption.includes("Buy 2 AA"));assert.equal(layout.qr,width>=760);
    if(width>=760){assert.ok(layout.art.w/layout.hero.w>=.43 && layout.art.w/layout.hero.w<=.48);assert.ok(layout.first.h<=layout.lineHeight+2 && layout.second.h<=layout.lineHeight+2,JSON.stringify(layout))}
    else assert.ok(layout.art.y>=layout.start.b && layout.art.y-layout.start.b<100,JSON.stringify(layout));
    if(width===1280)await page.locator(".start-qr svg").screenshot({path:join(output,label+"-qr.png")});
    rows.push({label,expected,width,layout});await ctx.close();
  }
  if(!live) {
    for(const tz of ["America/Los_Angeles","Asia/Tokyo"]){
      const ctx=await context(390,{timezoneId:tz});const page=await ctx.newPage();
      for(const [year,month,day,expected,prep] of [[2026,11,30,"everyday",false],[2026,12,1,"december",true],[2026,12,25,"december",true],[2026,12,26,"december",false],[2026,12,31,"december",false],[2027,1,1,"everyday",false],[2027,12,1,"december",true]]){
        const instant=new Date(Date.UTC(year,month-1,day,tz==="Asia/Tokyo"?3:20));
        await page.clock.setFixedTime(instant);await page.goto(origin+"/");await scene(page,expected);
        assert.equal(await page.locator("#holiday-preparation").isVisible(),prep);
        rows.push({tz,localDate:[year,month,day],expected,prep});
      }
      await page.clock.setFixedTime(new Date("2026-12-01T06:00:00Z"));await page.goto(origin+"/");
      await scene(page,tz==="Asia/Tokyo"?"december":"everyday");
      await page.clock.setFixedTime(new Date("2026-12-15T16:00:00Z"));await page.goto(origin+"/");await scene(page,"december");
      await page.locator("#homepage-occasion").selectOption("birthday");await scene(page,"everyday");
      assert.equal(await page.locator("#holiday-preparation").isVisible(),false);
      await page.reload();await scene(page,"everyday");assert.equal(await page.locator("#homepage-occasion").inputValue(),"birthday");await ctx.close();
    }
    const ctx=await context(390,{timezoneId:"UTC"});const page=await ctx.newPage();
    await page.clock.install({time:new Date("2026-12-31T23:59:57Z")});await page.goto(origin+"/");await scene(page,"december");await page.clock.fastForward(4200);await scene(page,"everyday");
    await page.clock.setSystemTime(new Date("2027-12-05T12:00:00Z"));await page.evaluate(()=>dispatchEvent(new Event("pageshow")));await scene(page,"december");await ctx.close();
    const noJs=await context(390,{javaScriptEnabled:false});const noJsPage=await noJs.newPage();await noJsPage.goto(origin+"/");await scene(noJsPage,"everyday");await noJs.close();
    const fault=await context(390);await fault.route("**/brand/bni-december.webp",r=>r.abort());const broken=await fault.newPage();
    await broken.clock.install({time:new Date("2026-12-15T18:00:00Z")});await broken.goto(origin+"/");await scene(broken,"avatar");await fault.close();
    assert.deepEqual(homepageSeason(new Date(2026,11,25),"trip"),{scene:"everyday",preparation:false});
  }
  await writeFile(join(output,"results.json"),JSON.stringify({origin,mode:live?"production clock":"local clock-controlled",checkedAt:new Date().toISOString(),rows},null,2));
  console.log(rows.length,"asset, layout and date records passed",origin);
} finally {await browser.close()}
