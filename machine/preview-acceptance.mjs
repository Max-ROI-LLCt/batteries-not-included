import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import rows from './manual-briefs.json' with {type:'json'};
// No ORDERS binding: a preview that tries to reserve, read or fulfill a job fails this test.
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:readFileSync(process.argv[2],'utf8'),compatibilityDate:'2026-12-01',outboundService(){throw Error('Unexpected external request')}}));
const sample={fit:{product:'HVY77',accessory:'E91'},manual:{product:'CGV42'},cart:{products:['CGV42','73545','E2014'],inventory:{AA:1,D:2},tools:[]},resolve:{claim:'battery_size',editions:['FDF21','HVY77'],acceptUnresolved:true},catalog:{products:rows.map(r=>r.model)}};
const base='https://batteries.kinganlogic.com/readiness/api/v1/',bearer=randomBytes(32).toString('hex');
async function call(body,key=bearer){
 const r=await mf.dispatchFetch(base+'preflight',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+key},body:JSON.stringify(body)});
 assert(!r.headers.has('payment-response')&&!r.headers.has('payment-required'));return {http:r.status,value:await r.json()};
}
try{
 for(const [offer,fields] of Object.entries(sample)){
  for(const payer of [undefined,'0x'+'1'.repeat(40)]){
   const {http,value}=await call({offer,...fields,payer});
   assert.equal(http,200);assert.equal(value.terms.id,offer);assert.equal(value.status,'coverage_only');
   assert.equal(value.eligible,true);assert.equal(value.purchasable,false);
   assert(!('id' in value || 'authorizationNonce' in value || 'result' in value));
  }
 }
 assert.equal((await call({offer:'fit',product:'unknown',accessory:'E91'})).value.eligible,false);
 assert.equal((await call({offer:'catalog',products:Array(25).fill('JBD65')})).value.eligible,false);
 assert.equal((await call({offer:'manual',product:'CGV42',payer:'wrong'})).http,400);
 assert.equal((await call({offer:'manual',product:'CGV42'},'wrong')).http,401);
 assert.equal((await call({offer:'cart',products:['LER2938','80-548900']})).value.terms.id,'plan');
 console.log('15 coverage cases passed with no durable binding and no outbound requests.');
}finally{await mf.dispose()}
