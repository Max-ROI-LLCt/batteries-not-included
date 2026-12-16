// Run the public document projection inside Workerd. The publisher is a local service binding.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
const bundle = await build({ stdin: { contents: `import {handleRequest} from './src/worker/handler'; export default {fetch: handleRequest};`, resolveDir: process.cwd() }, platform:'browser', bundle:true, format:'esm', write:false });
let redirect = false;
const reader = async request => {
  assert.equal(request.method, 'GET');
  assert.equal(request.headers.has('authorization'), false);
  assert.equal(request.headers.has('cookie'), false);
  assert.equal(new URL(request.url).origin, 'https://batteries.kinganlogic.com');
  if (redirect) return Response.redirect('https://example.invalid', 302);
  return Response.json(request.url.endsWith('/pricing')
    ? { scope:'power and installation', supported:[{model:'LER2938'}], amount:'10000', asset:'USDC', checkoutEnabled:false, qualificationOnly:false }
    : { version:'0.1.0', tools:['identify_product','inspect_evidence','readiness_coverage'] });
};
const mf = new Miniflare(convertV4MiniflareOptions({modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-12-01',serviceBindings:{MACHINE_DOCUMENTS:reader}}));
try {
  const get = path => mf.dispatchFetch('https://batteries.kinganlogic.com' + path, {headers:{authorization:'Bearer private-test-value',cookie:'private=test'}});
  const inventory = await get('/capabilities/machines.json');
  assert.equal(inventory.status,200);assert.equal((await inventory.json()).services[1].checkoutEnabled,false);
  const html = await (await get('/capabilities/machines')).text();assert.ok(html.includes('0.01 USDC') && html.includes('General checkout is closed.'));
  assert.equal((await (await get('/pricing')).json()).amount,'10000');
  redirect=true;assert.equal((await get('/pricing')).status,503);
  assert.equal((await get('/capabilities/machines.json')).status,503);
  console.log('Workerd service binding: prices, inventory, HTML, private header isolation, redirect suppression and outage states passed');
} finally { await mf.dispose(); }
