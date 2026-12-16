import agentRelease from "./agent-release.json";
import { PUBLIC_ORIGIN } from "../site";
import { machineBase } from "./public-navigation";

export interface ReleaseEnv {
  RELEASE?: { id: string };
  DEPLOYED_SOURCE_SHA?: string;
  MACHINE_DOCUMENTS?: Fetcher;
}
type EventRelease = { version: number; releasedAt: string; receiptId?: string; publicUrl?: string };
type Offer = { id: string; amountAtomic: string; price: string; checkoutEnabled: boolean; operation: string };
type Qualification = { offer: string; amount: string; transaction: string; blockHash: string; blockNumber: number; releaseRevision: string; finality: string; deliveryEvidence: string };
const hex = /^[a-f0-9]{40}$/;
const tx = /^0x[a-f0-9]{64}$/;
const qualifiedSources: Record<string,string> = {"d2fc24e1-fbf1-4d21-a124-b8b05ecb015d":"05b51e4a35a7c5202538d167db157cfe3d2f8267","718c0155-f994-4a0f-918e-3757003ed347":"3b44af1841c3fd8bcb78c456371a7c555addc2a0"};
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const close = Date.parse("2026-12-20T07:59:00Z");
const gallery = Date.parse("2026-12-16T17:00:00Z");
export const releaseObject = "public-release-readback-v1";

async function machine<T>(env: ReleaseEnv, path: string, body?: unknown): Promise<T> {
  if (!env.MACHINE_DOCUMENTS) throw Error("missing_machine_service");
  const request = new Request(machineBase + path, {
    method: body ? "POST" : "GET", redirect: "manual", signal: AbortSignal.timeout(8000),
    headers: { accept: "application/json, text/event-stream", "content-type": "application/json", "MCP-Protocol-Version":"2025-11-25" },
    ...(body ? {body: JSON.stringify(body)} : {}),
  });
  const response = await env.MACHINE_DOCUMENTS.fetch(request);
  if (!response.ok) throw Error("machine_readback_failed");
  return response.json<T>();
}
const githubRepo = "Max-ROI-LLCt/batteries-not-included";
type GithubSource = {repositoryId?:number;organization?:string;canonicalRepository?:string;branch:string;commit:string;packageVersion:string;source:string};
async function verifyRepositoryOwner(url:string, options:RequestInit) {
  const identity = await fetch("https://api.github.com/repositories/1494434707", options).catch(()=>null);
  if (identity?.ok) {
    const repo=await identity.json<{id:number;full_name:string;html_url:string;owner:{type:string;login:string;id:number}}>();
    return repo.id===1494434707 && repo.full_name===githubRepo && repo.html_url===url &&
      repo.owner?.type==="Organization" && repo.owner.login==="Max-ROI-LLCt" && repo.owner.id===307959118;
  }
  // The canonical page exposes the same numeric owner and repository IDs without the REST quota.
  const page=await fetch(url, options);
  if (!page.ok || !page.headers.get("content-type")?.startsWith("text/html")) return false;
  const tags=new Map<string,string>();
  const parsed=new HTMLRewriter().on("head meta[name]",{element(node){
    const name=node.getAttribute("name"), value=node.getAttribute("content");
    if (name?.startsWith("octolytics-dimension-") && value) tags.set(name,value);
  }}).transform(page);
  await parsed.body!.pipeTo(new WritableStream({write(){}}));
  return tags.get("octolytics-dimension-repository_id")==="1494434707" &&
    tags.get("octolytics-dimension-repository_nwo")===githubRepo &&
    tags.get("octolytics-dimension-user_id")==="307959118" &&
    tags.get("octolytics-dimension-user_login")==="Max-ROI-LLCt";
}
async function publishedMain():Promise<GithubSource> {
  const options = {headers: {"user-agent": "BNI-public-release-check/1"}, redirect: "manual" as const, signal: AbortSignal.timeout(8000)};
  const url = "https://github.com/" + githubRepo;
  // Git's public ref advertisement contains the named branch even if HEAD is reassigned.
  const [ref, ownerVerified] = await Promise.all([
    fetch(url + ".git/info/refs?service=git-upload-pack", options),
    verifyRepositoryOwner(url, options),
  ]);
  if (!ownerVerified) throw Error("github_identity_changed");
  if (!ref.ok || !ref.headers.get("content-type")?.startsWith("application/x-git-upload-pack-advertisement")) throw Error("github_ref_unavailable");
  const refs = await ref.text();
  const sha = refs.length <= 262144 && /(?:^|\n)[0-9a-f]{4}([0-9a-f]{40}) refs\/heads\/main(?:\0[^\n]*)?\n/.exec(refs)?.[1];
  if (!sha) throw Error("github_ref_invalid");
  const pkg = await fetch("https://raw.githubusercontent.com/" + githubRepo + "/" + sha + "/package.json", options);
  if (!pkg.ok) throw Error("github_package_unavailable");
  const {name,version} = await pkg.json<{name:string;version:string}>();
  if (name !== "batteries-not-included" || !/^\d+\.\d+\.\d+$/.test(version)) throw Error("github_package_invalid");
  return {repositoryId:1494434707,organization:"Max-ROI-LLCt",canonicalRepository:url,branch:"main", commit:sha, packageVersion:version, source:url + "/tree/" + sha};
}
async function verifyAgentGuide() {
  const response = await fetch("https://agentverse.ai/v1/search/agents/" + agentRelease.address, {
    headers: {accept: "application/json", "user-agent": "BNI-public-release-check/1"},
    redirect: "manual", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return false;
  const agent = await response.json<{address:string;handle:string;status:string;readme:string}>();
  if (agent.address !== agentRelease.address || agent.handle !== agentRelease.handle ||
      agent.status !== "active" || typeof agent.readme !== "string") return false;
  const bytes = new TextEncoder().encode(agent.readme.trim());
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,"0")).join("") === agentRelease.guideSha256;
}
async function readRelease(env: ReleaseEnv, consumerVersion: string, previous?:{agentverse?:{guideCheck:{lastVerifiedAt:string|null}};github?:GithubSource|null;observedAt:string;githubCheck?:{lastVerifiedAt:string|null}}) {
  const [version, pricing, evidence, protocol, github, agentVerified] = await Promise.all([
    machine<{version:string;workerVersionId:string;sourceSha256:string;sourceCommit?:string}>(env,"/version"),
    machine<{offers:Offer[];walletAuthorization:{version:string;clientSha256:string}}>(env,"/pricing"),
    machine<{minimumPublishedCohort:number;technicalQualifications:Qualification[]}>(env,"/settlement-summary"),
    machine<{result:{content:{text:string}[]}}>(env,"/mcp",{jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"readiness_coverage",arguments:{}}}),
    publishedMain().catch(()=>null),
    verifyAgentGuide().catch(()=>false),
  ]);
  const coverage = JSON.parse(protocol.result.content[0]!.text) as {accepting:{id:string;operation:string;price:{amount:string;decimal:string}}[]; settlementEvidence?:typeof evidence};
  const accepting = coverage.accepting;
  const active = pricing.offers.filter(o=>o.checkoutEnabled).map(o=>o.id).sort();
  if (JSON.stringify(active)!==JSON.stringify(accepting.map(o=>o.id).sort())) throw Error("pricing_mcp_disagreement");
  for (const offer of accepting) {
    const rest = pricing.offers.find(row => row.id === offer.id);
    if (!rest || rest.operation !== offer.operation || rest.amountAtomic !== offer.price.amount || rest.price !== offer.price.decimal) throw Error("offer_terms_disagreement");
  }
  if (!coverage.settlementEvidence || JSON.stringify(coverage.settlementEvidence.technicalQualifications) !== JSON.stringify(evidence.technicalQualifications) ||
    coverage.settlementEvidence.minimumPublishedCohort !== evidence.minimumPublishedCohort) throw Error("settlement_mcp_disagreement");
  const source = version.sourceCommit ?? (version.workerVersionId==="718c0155-f994-4a0f-918e-3757003ed347" ? "3b44af1841c3fd8bcb78c456371a7c555addc2a0" : "");
  if (!hex.test(source) || !hex.test(env.DEPLOYED_SOURCE_SHA??"") || !uuid.test(version.workerVersionId) || !uuid.test(env.RELEASE?.id??"")) throw Error("unmapped_deployment");
  const qualifications = evidence.technicalQualifications.map(q=>{
    if (!tx.test(q.transaction) || !tx.test(q.blockHash) || !uuid.test(q.releaseRevision) || q.finality!=="finalized" || !Number.isSafeInteger(q.blockNumber)) throw Error("invalid_public_qualification");
    return {offer:q.offer,amountAtomic:q.amount,transaction:q.transaction,blockNumber:q.blockNumber,blockHash:q.blockHash,originWorker:q.releaseRevision,originCommit:qualifiedSources[q.releaseRevision]??(q.releaseRevision===version.workerVersionId?source:null),deliveryEvidence:q.deliveryEvidence};
  });
  if (new Set(qualifications.map(q=>q.transaction)).size!==qualifications.length) throw Error("duplicate_public_qualification");
  return {schema:"bni-public-release-index-1",observedAt:new Date().toISOString(),github:github??previous?.github??null,
    githubCheck:{state:github?"verified":"stale",lastVerifiedAt:github?new Date().toISOString():previous?.githubCheck?.lastVerifiedAt??(previous?.github?previous.observedAt:null)},consumer:{version:consumerVersion,worker:env.RELEASE!.id,commit:env.DEPLOYED_SOURCE_SHA},machine:{version:version.version,worker:version.workerVersionId,commit:source,sourceSha256:version.sourceSha256},
    agentverse:{...agentRelease,guideCheck:{state:agentVerified?"verified":"stale",lastVerifiedAt:agentVerified?new Date().toISOString():previous?.agentverse?.guideCheck.lastVerifiedAt??null}},
    buyer:{contractVersion:pricing.walletAuthorization.version,clientSha256:pricing.walletAuthorization.clientSha256,contract:machineBase+"/buyer/signatures.json",resultSchema:"bni-purchased-result-1"},
    openOffers:active,minimumPublishedCohort:evidence.minimumPublishedCohort,technicalQualifications:qualifications,
    historicalPlan:{originWorker:"8b7baa6a-22eb-4681-bc6e-b8e533d4be3e",originCommit:"9fc4eee16e02d505a26a26ac48df61e52ddb4cb3",transaction:"0x18af7e848c3ea9c84bbe0d51948f26265defcc0cdf13ca756cbb39df3d9b8af4",amountAtomic:"10000",evidence:PUBLIC_ORIGIN+"/evidence/commercial-purchase.json"},
    links:{pricing:machineBase+"/pricing",mcp:machineBase+"/mcp",settlements:machineBase+"/settlement-summary",immutableProofs:PUBLIC_ORIGIN+"/evidence/proof-index.json",manifest:PUBLIC_ORIGIN+"/evidence/manifest.json",source:"https://github.com/Max-ROI-LLCt/batteries-not-included"}};
}
type Verified = Awaited<ReturnType<typeof readRelease>>;
type Run = {lastAttempt:number;revision:string;next:number;failures:number;error?:string;warning?:string;leaseUntil:number};
export async function checkRelease(storage: DurableObjectStorage, env:ReleaseEnv, version:string, force=false){
  const now=Date.now(),revision=env.RELEASE?.id??"unknown";
  const acquired=await storage.transaction(async t=>{
    const row=await t.get<Run>("releaseRun");
    if(row && (row.leaseUntil>now || !force && row.revision===revision && row.next>now))return false;
    const until=now+90000;
    await t.put("releaseRun",{lastAttempt:now,revision,next:until,failures:row?.failures??0,leaseUntil:until} satisfies Run);
    await t.setAlarm(until);return true;
  });
  if(acquired){
    let value:Verified|undefined,error:string|undefined;
    try{value=await readRelease(env,version,await storage.get<Verified>("verifiedRelease"));}catch(e){error=e instanceof Error && /^[a-z_]{3,60}$/.test(e.message)?e.message:"readback_unavailable";}
    await storage.transaction(async t=>{
      const row=await t.get<Run>("releaseRun");
      if(!row || row.lastAttempt!==now || row.revision!==revision)return;
      const warning=value?.githubCheck.state==="stale"?"github_source_unavailable":value?.agentverse.guideCheck.state==="stale"?"agentverse_profile_unavailable_or_changed":undefined;
      const failures=value && !warning?0:row.failures+1;
      const interval=value && !warning?(now<close?6:24)*3600000:Math.min(6*3600000,60000*2**Math.min(failures-1,9));
      const boundary=[gallery,close].find(x=>x>now);
      const next=Math.min(now+interval,boundary??Infinity);
      if(value)await t.put("verifiedRelease",value);
      await t.put("releaseRun",{revision,lastAttempt:now,next,failures,leaseUntil:0,...(error?{error}:{}),...(warning?{warning}:{})} satisfies Run);
      await t.setAlarm(next);
    });
  }
  const [verified,run,event]=await Promise.all([storage.get<Verified>("verifiedRelease"),storage.get<Run>("releaseRun"),storage.get<EventRelease>("eventRelease")]);
  return {verified:verified??null,event:event??null,check:{state:run?.error?"stale":run?.warning?"partial":run?.leaseUntil?"checking":"verified",lastAttemptUtc:run?new Date(run.lastAttempt).toISOString():null,nextRunUtc:run?new Date(run.next).toISOString():null,reason:run?.error??run?.warning??null}};
}
export async function recordEvent(storage:DurableObjectStorage, data:unknown){
  const x=data as EventRelease;
  if(!x || !Number.isSafeInteger(x.version) || x.version<1 || !Number.isFinite(Date.parse(x.releasedAt)) || Date.parse(x.releasedAt)>Date.now()+60000 ||
    x.receiptId && !uuid.test(x.receiptId) || x.publicUrl && ![PUBLIC_ORIGIN+"/","https://app.merryshipmas.com/"].includes(x.publicUrl))return false;
  const updated={version:x.version,releasedAt:x.releasedAt,...(x.receiptId?{receiptId:x.receiptId}:{}),...(x.publicUrl?{publicUrl:x.publicUrl}:{})};
  return storage.transaction(async t=>{const prev=await t.get<EventRelease>("eventRelease");if(prev && (prev.version>x.version || prev.version===x.version && JSON.stringify(prev)!==JSON.stringify(updated)))return false;await t.put("eventRelease",updated);return true;});
}
