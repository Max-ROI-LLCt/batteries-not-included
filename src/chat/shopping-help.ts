import { computeReadiness, type HouseholdState } from "../core";
const battery=/^(?:AA|AAA|AAAA|C|D|9V|CR2032)$/;
export type Supply={item:string;requested:number;limit?:number;found:number;received:number;available:number;unavailable:boolean};
export type HelpState={owner:string;helper?:string;expires:number;supplies:Supply[];events:Record<string,HelpReply>};
export type HelpReply={message:string;stock?:{size:string;add:number}};
export const HELP_TTL=4*60*60*1000;
const info=(message:string):HelpReply=>({message});
export function helpSupplies(household:HouseholdState):Supply[]{
  const rows=computeReadiness(household).shopping;
  return rows.filter(r=>r.kind==="battery" && battery.test(r.name) && r.toBuy>0 && !r.estimated && !r.unresolvedGifts.length)
    .map(r=>({item:r.name,requested:r.toBuy,found:0,received:0,available:0,unavailable:false}));
}
// Owner changes can shrink a trip's remaining need. Never expand beyond the original consent.
export function refreshSupplies(scope:HelpState,latest:Supply[]){
 for(const line of scope.supplies){
  line.limit??=line.requested;
  const current=latest.find(entry=>entry.item===line.item)?.requested??0;
  line.requested=Math.max(line.found, Math.min(line.limit, current+line.available));
 }
}
export const isInvite=(s:string)=>/^(?:SHOPPING INVITE|INVITE (?:A |MY )?SHOPPING HELPER)$/i.test(s);
export const joinCode=(s:string)=>/^JOIN SHOP ([a-f0-9]{32})$/i.exec(s)?.[1]?.toLowerCase();
export const handlesShoppingHelp=(s:string)=>!!joinCode(s)||isInvite(s)||/^(?:HELPER LIST|HELPER STATUS|REVOKE HELPER|LEAVE SHOPPING|FOUND \d|RECEIVED \d|AVAILABLE \d|CAN(?:'T|NOT) FIND |UNDO FOUND )/i.test(s);
export function applyHelp(state:HelpState,actor:string,event:string,text:string,now:number):HelpReply {
  if(now>=state.expires)return info("This shopping invitation has expired.");
  const owner=actor===state.owner;
  const cmd=text.toUpperCase().trim();
  if(cmd==="JOIN" && !owner && (!state.helper || state.helper===actor))state.helper=actor;
  if(!owner && actor!==state.helper)return info("This shopping invitation is unavailable.");
  if(owner && cmd==="JOIN")return info("Forward the invitation to the adult who will help.");
  // Scope idempotency to the verified participant. Event identifiers can be repeated by different senders.
  const key=actor+"|"+event;
  if(Object.hasOwn(state.events,key))return state.events[key]!;
  if(Object.keys(state.events).length>=128)return info("This shopping invitation has reached its activity limit. Request a new invitation.");
  const lines=()=>state.supplies.map(r=>r.item+": "+Math.max(0,r.requested-r.found)+" still to find"+(r.found?", "+r.found+" found":"")+(r.unavailable?", cannot find":"")+(owner&&r.received?", "+r.received+" received":"")).join("; ");
  let answer:HelpReply;
  if(["JOIN","HELPER LIST","HELPER STATUS"].includes(cmd)){
    answer=info((cmd==="JOIN"?"You’ve joined this supplies-only shopping trip. ":"")+lines()+". "+(owner?"When supplies arrive, reply RECEIVED 2 AA. If usable, then reply AVAILABLE 2 AA.":"Reply FOUND 2 AA, CANNOT FIND AA, or LEAVE SHOPPING."));
  }else{
    const action=/^(FOUND|UNDO FOUND|RECEIVED|AVAILABLE) ([1-9]\d{0,2}) (AA|AAA|AAAA|C|D|9V|CR2032)$/.exec(cmd);
    const missing=/^CAN(?:'T|NOT) FIND (AA|AAA|AAAA|C|D|9V|CR2032)$/.exec(cmd);
    const row=state.supplies.find(r=>r.item===(action?.[3]??missing?.[1]));
    const qty=Number(action?.[2]),op=action?.[1];
    if(!row)answer=info("That item is outside this shopping invitation. Reply HELPER LIST.");
    else if(missing && !owner){row.unavailable=true;answer=info("Recorded: cannot find "+row.item+".");}
    else if(op==="FOUND" && !owner && qty<=row.requested-row.found){row.found+=qty;row.unavailable=false;answer=info("Reported "+qty+" "+row.item+" found. "+lines()+". The household can confirm receipt.");}
    else if(op==="UNDO FOUND" && !owner && qty<=row.found-row.received){row.found-=qty;answer=info("Undid that found quantity. "+lines()+".");}
    else if(op==="RECEIVED" && owner && qty<=row.found-row.received){row.received+=qty;answer=info("Receipt recorded. Drawer unchanged. Reply AVAILABLE "+qty+" "+row.item+" if usable.");}
    else if(op==="AVAILABLE" && owner && qty<=row.received-row.available){row.available+=qty;answer={message:qty+" "+row.item+" confirmed available.",stock:{size:row.item,add:qty}};}
    else answer=info("That amount or action does not match the open quantities. "+lines()+".");
  }
  state.events[key]=answer;return answer;
}
