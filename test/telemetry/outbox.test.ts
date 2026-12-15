import { DatabaseSync } from "node:sqlite";
import type {SQLInputValue} from "node:sqlite";
import {expect,it} from "vitest";
import {ReportOutbox} from "../../src/telemetry/outbox";
import {reportIfEligible,sendReport} from "../../src/telemetry/ms";

function harness(){
  const db=new DatabaseSync(":memory:");
  db.exec("CREATE TABLE reported(hash TEXT PRIMARY KEY,ts INTEGER NOT NULL)");
  const sql={exec(query:string,...params:SQLInputValue[]){
    const statement=db.prepare(query);
    if(statement.columns().length){const rows=statement.all(...params);return {toArray:()=>rows,one:()=>rows[0]};}
    return {rowsWritten:statement.run(...params).changes};
  }};
  const state={sql,transactionSync<T>(f:()=>T){db.exec("BEGIN");try{const r=f();db.exec("COMMIT");return r;}catch(e){db.exec("ROLLBACK");throw e;}}};
  const queue=new ReportOutbox(state as unknown as DurableObjectStorage);queue.initialize();
  let now=100000;
  const stub={markReported:async(h:string,id:string,p:string)=>queue.claim(h,p,id,now),unmarkReported:async(h:string,id:string,retry:boolean)=>queue.release(h,id,now,retry),acknowledgeReported:async(h:string,id:string)=>queue.acknowledge(h,id,now)};
  const env={TELEMETRY_ENABLED:"1",MS_PROJECT_ID:"unit",MS_INGEST_KEY:"simulation-only",AGGREGATE:{getByName:()=>stub}};
  return {queue,db,env,tick:(ms:number)=>now+=ms};
}
it("retries ambiguous delivery with exactly one distinct remote identity and acknowledges only a successful response",async()=>{
  const h=harness(),seen=new Set<string>(),bodies:string[]=[];
  const fake:typeof fetch=async(_,init)=>{const body=String(init?.body);bodies.push(body);seen.add(JSON.parse(body).hashed_person_id);if(bodies.length===1)throw Error("response lost after acceptance");return new Response(null,{status:204});};
  expect(await reportIfEligible(h.env,"simulated-person","START",fake)).toBe("failed");
  expect(h.db.prepare("SELECT count(*) n FROM reported").get()!.n).toBe(0);
  expect(h.queue.due(h.tick(35000))).toHaveLength(1);
  const pending=h.queue.due(h.tick(0))[0]!;
  expect(h.queue.claim(pending.hash,pending.project,"retry",h.tick(0),true)).toBe(true);
  expect(await sendReport(pending.project,"simulation-only",pending.hash,fake)).toBe("accepted");
  expect(h.queue.acknowledge(pending.hash,"retry",h.tick(0))).toBe(true);
  expect(await reportIfEligible(h.env,"simulated-person","hello",fake)).toBe("duplicate");
  expect(seen.size).toBe(1);expect(bodies[0]).toBe(bodies[1]);expect(h.queue.next()).toBeNull();h.db.close();
});
it("serializes concurrent sends and fences stale releases and stale acknowledgements after a crash",async()=>{
  const h=harness(),hash="u_"+"a".repeat(24);
  expect(h.queue.claim(hash,"unit","old",0)).toBe(true);
  expect(h.queue.claim(hash,"unit","concurrent",1)).toBe(false);
  expect(h.queue.claim(hash,"unit","recovered",31000,true)).toBe(true);
  h.queue.release(hash,"old",31000,false);expect(h.queue.acknowledge(hash,"old",31000)).toBe(false);
  expect(h.queue.acknowledge(hash,"recovered",31001)).toBe(true);
  expect(h.queue.claim(hash,"unit","after",99999)).toBe(false);h.db.close();
});
it("retains permanent errors for reconciliation and bounds autonomous retries on server failures",async()=>{
  const h=harness(),hash="u_"+"b".repeat(24);
  expect(await reportIfEligible(h.env,"eligible","START",async()=>new Response(null,{status:403}))).toBe("failed");
  expect(h.queue.next()).toBeNull();
  expect(h.queue.claim(hash,"unit","1",0)).toBe(true);h.queue.release(hash,"1",0,true);
  for(let i=2;i<=5;i++){const due=h.queue.next()!;expect(h.queue.claim(hash,"unit",String(i),due,true)).toBe(true);h.queue.release(hash,String(i),due,true);}
  expect(h.queue.next()).toBeNull();expect(h.db.prepare("SELECT count(*) n FROM reported").get()!.n).toBe(0);
  // A later genuine interaction may recover the same pending identity.
  expect(await reportIfEligible(h.env,"eligible","hello",async()=>new Response(null,{status:204}))).toBe("sent");h.db.close();
});
it("reconciles after a remote acknowledgement followed by a local persistence failure",async()=>{
  const h=harness(),seen=new Set<string>();
  const stub=h.env.AGGREGATE.getByName();
  const accept:typeof fetch=async(_,init)=>{seen.add(JSON.parse(String(init?.body)).hashed_person_id);return new Response(null,{status:204});};
  const real=stub.acknowledgeReported;
  stub.acknowledgeReported=async()=>{throw Error("interrupted storage acknowledgement");};
  expect(await reportIfEligible(h.env,"eligible","START",accept)).toBe("failed");
  stub.acknowledgeReported=real;
  const [due]=h.queue.due(h.tick(31000));
  expect(h.queue.claim(due!.hash,due!.project,"retry",h.tick(0),true)).toBe(true);
  expect(await sendReport(due!.project,"simulation-only",due!.hash,accept)).toBe("accepted");
  expect(h.queue.acknowledge(due!.hash,"retry",h.tick(0))).toBe(true);expect(seen.size).toBe(1);h.db.close();
});
it("allows one in-flight request for concurrent genuine inbounds",async()=>{
  const h=harness();let finish!:()=>void,started!:()=>void,calls=0;
  const gate=new Promise<void>(resolve=>{finish=resolve;});
  const entered=new Promise<void>(resolve=>{started=resolve;});
  const sender:typeof fetch=async()=>{calls++;started();await gate;return new Response(null,{status:204});};
  const first=reportIfEligible(h.env,"eligible","START",sender);
  await entered;
  await reportIfEligible(h.env,"eligible","another turn",sender);
  expect(calls).toBe(1);finish();expect(await first).toBe("sent");
  expect(await reportIfEligible(h.env,"eligible","later",sender)).toBe("duplicate");h.db.close();
});
