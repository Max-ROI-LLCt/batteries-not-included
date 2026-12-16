// Execute EIP-1271 locally. Public RPCs receive only public chain state reads.
// The live, spendable payment signature and its typed-data digest stay in the verifier.
import {createCustomCommon,Mainnet} from "@ethereumjs/common";
import {createEVM} from "@ethereumjs/evm";
import {SimpleStateManager} from "@ethereumjs/statemanager";
import {Account,createAddressFromString,type Address} from "@ethereumjs/util";
import {encodeFunctionData,hexToBytes,bytesToHex,keccak256,type Hex} from "viem";
const readers=["https://base.gateway.tenderly.co","https://base.drpc.org","https://mainnet.base.org","https://base-rpc.publicnode.com"];
const abi=[{type:"function",name:"isValidSignature",stateMutability:"view",inputs:[{type:"bytes32"},{type:"bytes"}],outputs:[{type:"bytes4"}]}] as const;
const usdc="0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
type RequestItem=[string,unknown[]];
async function query(endpoint:string,calls:RequestItem[]){
 const batch=calls.map(([method,params],i)=>({jsonrpc:"2.0",id:i+1,method,params}));
 const response=await fetch(endpoint,{method:"POST",redirect:"manual",signal:AbortSignal.timeout(5500),headers:{"content-type":"application/json"},body:JSON.stringify(batch.length===1?batch[0]:batch)});
 if(!response.ok)throw Error("state_read_unavailable");
 const raw=await response.json() as any;
 const rows=Array.isArray(raw)?raw:[raw];
 return batch.map(q=>{
  const matches=rows.filter(r=>r?.id===q.id && r.jsonrpc==="2.0" && !r.error && r.result!=null);
  if(matches.length!==1)throw Error("state_read_incomplete");return matches[0].result;
 });
}
function fieldHex(value:unknown):Hex{
 if(typeof value!=="string" || !/^0x(?:[a-f0-9]{2})*$/i.test(value))throw Error("invalid_state_data");return value as Hex;
}
async function anchored(){
 const heads=await Promise.allSettled(readers.map(async endpoint=>{
  const [chain,b]=await query(endpoint,[["eth_chainId",[]],["eth_getBlockByNumber",["finalized",false]]]);
  if(BigInt(chain)!==8453n || !b.hash || !b.number || Date.now()-Number(BigInt(b.timestamp))*1000>3600000)throw Error("stale_finality");
  return {endpoint,height:Number(BigInt(b.number))};
 }));
 const live=heads.flatMap(r=>r.status==="fulfilled"?[r.value]:[]);if(live.length<2)throw Error("base_quorum_unavailable");
 const tag="0x"+Math.min(...live.map(r=>r.height)).toString(16);
 const blocks=await Promise.allSettled(live.map(async s=>({endpoint:s.endpoint,b:(await query(s.endpoint,[["eth_getBlockByNumber",[tag,false]]]))[0]})));
 const ready=blocks.flatMap(r=>r.status==="fulfilled"?[r.value]:[]),block=ready[0]?.b;
 if(!block || ready.length<2 || !/^0x[0-9a-f]{64}$/.test(block.hash) || block.number!==tag || !ready.every(r=>r.b.hash===block.hash))throw Error("base_quorum_disagreement");
 return {block,tag,endpoints:ready.map(r=>r.endpoint)};
}
export async function contractSignature(address:Hex,digest:Hex,signature:Hex){
 const {block,tag,endpoints}=await anchored();
 const cache=new Map<string,Promise<any[]>>();
 const state=(calls:RequestItem[])=>{
  const key=JSON.stringify(calls);
  if(!cache.has(key)){
   if(cache.size>=24)throw Error("wallet_verifier_read_limit");
   cache.set(key,(async()=>{
    const values:string[]=[];
    for(let i=0;i<endpoints.length;i+=2){
     const pair=await Promise.allSettled(endpoints.slice(i,i+2).map(endpoint=>query(endpoint,calls)));
     for(const r of pair)if(r.status==="fulfilled")values.push(JSON.stringify(r.value));
     if(values.some(v=>v!==values[0]))throw Error("state_disagreement");
     if(values.length>=2)return JSON.parse(values[0]!);
    }
    throw Error(values.length?"state_quorum_incomplete":"state_unavailable");
   })());
  }return cache.get(key)!;
 };
 const common=createCustomCommon({chainId:8453},Mainnet,{hardfork:"prague"});
 // Account code, nonce and balance refer to the same block. Batch them once per
 // address so a validator with delegate calls stays within the Worker's subrequest budget.
 const accountState=(account:Address)=>state(["eth_getCode","eth_getTransactionCount","eth_getBalance"].map(method=>[method,[account.toString(),tag]] as RequestItem));
 class PublicState extends SimpleStateManager{
  override async getCode(account:Address){return hexToBytes(fieldHex((await accountState(account))[0]));}
  override async getAccount(account:Address){
   const old=await super.getAccount(account);if(old)return old;
   const [bytes,nonce,balance]=await accountState(account);
   const code=hexToBytes(fieldHex(bytes));
   if(!code.length && !BigInt(nonce) && !BigInt(balance))return;
   const actual=new Account(BigInt(nonce),BigInt(balance),undefined,hexToBytes(keccak256(code)));await super.putAccount(account,actual);return actual;
  }
  override async getStorage(account:Address,key:Uint8Array){
   const [value]=await state([["eth_getStorageAt",[account.toString(),bytesToHex(key),tag]]]);return hexToBytes(fieldHex(value));
  }
 }
 const store=new PublicState({common}),payer=createAddressFromString(address),caller=createAddressFromString(usdc);
 if(!(await store.getCode(payer)).length)return false;
 const vm=await createEVM({common,stateManager:store});
 // Unmodeled chain context must fail closed. The Base USDC/Coinbase EIP-1271 path needs none of these opcodes.
 vm.events?.on("step",s=>{if(["BLOCKHASH","BLOBHASH","BLOBBASEFEE","ORIGIN","GASPRICE"].includes(s.opcode.name))throw Error("unsupported_wallet_context");});
 const data=encodeFunctionData({abi,functionName:"isValidSignature",args:[digest,signature]});
 const result=await vm.runCall({to:payer,caller,origin:caller,data:hexToBytes(data),isStatic:true,gasLimit:300000n,block:{header:{
  number:BigInt(block.number),timestamp:BigInt(block.timestamp),difficulty:BigInt(block.difficulty),prevRandao:hexToBytes(fieldHex(block.mixHash)),
  gasLimit:BigInt(block.gasLimit),baseFeePerGas:BigInt(block.baseFeePerGas),coinbase:createAddressFromString(block.miner),getBlobGasPrice:()=>undefined}}});
 return !result.execResult.exceptionError && bytesToHex(result.execResult.returnValue)==="0x1626ba7e"+"00".repeat(28);
}
