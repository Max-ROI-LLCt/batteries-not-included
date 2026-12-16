// Read-only Base RPC. A finalized AuthorizationUsed identifies the buyer's quote-derived nonce.
// Reject ambiguous multi-action receipts, including a second USDC debit by the same payer.
import {token} from "./offers";
import {payTo} from "./quote-payment";
const eventRpc="https://base-rpc.publicnode.com";
const confirmationRpc="https://mainnet.base.org";
const backupEventRpc="https://base.gateway.tenderly.co";
const backupConfirmationRpc="https://base.drpc.org";
const asset=token.contract.toLowerCase();
const used="0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const transfer="0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const addressTopic=(address:string)=>"0x"+address.toLowerCase().slice(2).padStart(64,"0");
const hex=(n:number)=>"0x"+n.toString(16);
function quantity(value:unknown){
 if(typeof value!=="string" || !/^0x[0-9a-f]+$/i.test(value))throw Error("invalid_rpc_quantity");
 const n=Number(BigInt(value));if(!Number.isSafeInteger(n))throw Error("unsafe_rpc_quantity");return n;
}
type Log={address:string;topics:string[];data:string;transactionHash:string;blockNumber:string;blockHash:string;logIndex:string;removed?:boolean};
type Block={number:string;timestamp:string;hash:string;transactions:string[]};
type Receipt={transactionHash:string;status:string;blockHash:string;blockNumber:string;logs:Log[]};
type Methods={eth_call:string;eth_chainId:string;eth_getBlockByNumber:Block;eth_getLogs:Log[];eth_getTransactionReceipt:Receipt};
async function rpc<K extends keyof Methods>(method:K,params:unknown[],endpoint=eventRpc):Promise<Methods[K]>{
 const response=await fetch(endpoint,{method:"POST",redirect:"manual",signal:AbortSignal.timeout(8000),headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
 if(!response.ok)throw Error("base_rpc_unavailable");
 const body=await response.json() as {id:number;jsonrpc:string;result?:Methods[K];error?:unknown};
 if(body.id!==1 || body.jsonrpc!=="2.0" || body.error || body.result==null)throw Error("base_rpc_incomplete");
 return body.result;
}
type Head={height:number;time:number};
type HeadReads=Map<string,Promise<Head>>;
async function readHead(endpoint:string){
 if(quantity(await rpc("eth_chainId",[],endpoint))!==8453)throw Error("wrong_chain");
 const head=await rpc("eth_getBlockByNumber",["finalized",false],endpoint);
 return {height:quantity(head.number),time:quantity(head.timestamp)*1000};
}
export function transientRpcError(e:unknown){return !(e instanceof Error) || ["base_rpc_unavailable","base_rpc_incomplete","TimeoutError","AbortError","TypeError","SyntaxError"].includes(e.message) || ["TimeoutError","AbortError","TypeError","SyntaxError"].includes(e.name);}
export async function finalizedHead(){
 for(const endpoint of [eventRpc,confirmationRpc,backupEventRpc,backupConfirmationRpc]){
  try{return await readHead(endpoint);}catch(e){if(!transientRpcError(e))throw e;}
 }
 throw Error("base_rpc_unavailable");
}
// Native USDC's EIP-3009 state is permanent for both used and canceled nonces.
export async function unusedAfterExpiry(payer:string, nonce:string, deadline:number){
 if(!/^0x[0-9a-f]{40}$/.test(payer) || !/^0x[0-9a-f]{64}$/.test(nonce) || !Number.isSafeInteger(deadline) || Date.now()<deadline)return;
 const sources=[eventRpc,confirmationRpc,backupEventRpc,backupConfirmationRpc];
 // Select one finalized height witnessed by independent providers; an unavailable
 // endpoint must neither unlock a nonce nor prevent confirmation by two others.
 const heads=await Promise.allSettled(sources.map(readHead));
 const ready=heads.flatMap((r,i)=>r.status==="fulfilled" && r.value.time>=deadline?[{endpoint:sources[i]!,height:r.value.height}]:[]);
 if(ready.length<2)throw Error("waiting_for_finalized_heads");
 const height=Math.min(...ready.map(r=>r.height));
 const call={to:asset,data:"0xe94a0102"+addressTopic(payer).slice(2)+nonce.slice(2)};
 const observations=await Promise.allSettled(ready.map(async ({endpoint})=>{
  const block=await rpc("eth_getBlockByNumber",[hex(height),false],endpoint);
  if(quantity(block.number)!==height || !/^0x[0-9a-f]{64}$/.test(block.hash) || quantity(block.timestamp)*1000<deadline)throw Error("invalid_finalized_block");
  const state=await rpc("eth_call",[call,hex(height)],endpoint);
  return {hash:block.hash,time:quantity(block.timestamp)*1000,state};
 }));
 const valid=observations.flatMap(r=>r.status==="fulfilled"?[r.value]:[]);
 if(valid.length<2)throw Error("waiting_for_nonce_quorum");
 const first=valid[0]!;
 if(!valid.every(v=>v.hash===first.hash && v.time===first.time))throw Error("finalized_block_disagreement");
 if(!valid.every(v=>v.state==="0x"+"0".repeat(64)))throw Error("authorization_state_not_unused");
 return {height,hash:first.hash,time:first.time};
}
export interface Watch {job:string;payer:string;nonce:string;amount:string;cursor:number;quote_until:number;due:number;attempts:number;origin:string|null;proof:string|null;observation:string|null}
export async function scan(w:Watch,heads:HeadReads=new Map()){
 // A matched receipt still requires two independent finalized block witnesses.
 // Only transport failures move a scan to the next pair. Contradictory evidence is retained.
 const routes=[[eventRpc,confirmationRpc],[confirmationRpc,eventRpc],[backupEventRpc,backupConfirmationRpc],[backupConfirmationRpc,backupEventRpc]] as const;
 for(const [source,independent] of routes){
  try{return await scanSource(w,heads,source,independent);}catch(e){if(!transientRpcError(e))throw e;}
 }
 throw Error("base_rpc_unavailable");
}
async function scanSource(w:Watch,heads:HeadReads,source:string,independentSource:string){
 if(!heads.has(source))heads.set(source,readHead(source));
 const head=await heads.get(source)!,
end=Math.min(head.height,w.cursor+499);
 if(end<w.cursor)return {next:w.cursor,expired:end===head.height && head.time>w.quote_until};
 const sender=addressTopic(w.payer),recipient=addressTopic(payTo),topics=[used,sender,w.nonce];
 const found=await rpc("eth_getLogs",[{address:asset,fromBlock:hex(w.cursor),toBlock:hex(end),topics}],source);
 if(!Array.isArray(found))throw Error("invalid_logs");
 if(!found.length)return {next:end+1,expired:end===head.height && head.time>w.quote_until};
 if(found.length!==1)throw Error("ambiguous_authorization");
 const hit=found[0]!,tx=hit.transactionHash;
 if(!/^0x[\da-f]{64}$/.test(tx)||hit.removed ||hit.address.toLowerCase()!==asset ||JSON.stringify(hit.topics)!==JSON.stringify(topics) ||quantity(hit.blockNumber)<w.cursor ||quantity(hit.blockNumber)>end)throw Error("unexpected_log");
 const receipt=await rpc("eth_getTransactionReceipt",[tx],source);
 const block=await rpc("eth_getBlockByNumber",[hit.blockNumber,false],source);
 if(receipt.transactionHash!==tx || quantity(receipt.status)!==1 || receipt.blockHash!==hit.blockHash || block.hash!==hit.blockHash ||
   block.number!==hit.blockNumber || receipt.blockNumber!==block.number || !block.transactions.includes(tx) || quantity(block.timestamp)*1000>=w.quote_until)
   throw Error("unconfirmed_receipt");
 const own=receipt.logs.filter(l=>l.address.toLowerCase()===asset && l.topics[1]===sender);
 const auth=own.filter(l=>l.topics[0]===used),debits=own.filter(l=>l.topics[0]===transfer);
 if(auth.length!==1 || debits.length!==1)throw Error("ambiguous_receipt");
 const a=auth[0]!,d=debits[0]!;
 for(const l of [a,d])if(l.removed || l.blockHash!==block.hash || l.blockNumber!==block.number || l.transactionHash!==tx)throw Error("log_inclusion");
 if(JSON.stringify(a.topics)!==JSON.stringify(topics) || a.logIndex!==hit.logIndex || JSON.stringify(d.topics)!==JSON.stringify([transfer,sender,recipient]) ||
   !/^0x[0-9a-f]{64}$/i.test(d.data) || BigInt(d.data)!==BigInt(w.amount) || quantity(a.logIndex)+1!==quantity(d.logIndex))throw Error("transfer_mismatch");
 const secondChain=await rpc("eth_chainId",[],independentSource);
 const independent=await rpc("eth_getBlockByNumber",[block.number,false],independentSource);
 const final=await rpc("eth_getBlockByNumber",["finalized",false],independentSource);
 if(quantity(secondChain)!==8453 || quantity(final.number)<quantity(block.number) || independent.number!==block.number ||
   independent.hash!==block.hash || !independent.transactions.includes(tx))throw Error("independent_finality_pending");
 return {next:end+1,proof:{network:token.chain,asset,payer:w.payer,authorizationNonce:w.nonce,finality:"finalized",recipient:payTo,amount:w.amount,transaction:tx,blockHash:block.hash,blockNumber:quantity(block.number),
   authorizationLogIndex:a.logIndex,transferLogIndex:d.logIndex,finalizedBlock:head.height}};
}
