import { applyHelp, refreshSupplies, helpSupplies, HELP_TTL, isInvite, joinCode, type HelpState, type HelpReply, type Supply } from "./shopping-help";
import type {HouseholdState} from "../core";
type Link={code:string;expires:number;owner:boolean};
type ScopeRPC={
  createShoppingScope(owner:string,lines:Supply[],expires:number):Promise<boolean>;
  useShoppingScope(actor:string,event:string,text:string):Promise<HelpReply>;
  revokeShoppingScope(actor:string):Promise<void>;
  refreshShoppingScope(actor:string,lines:Supply[]):Promise<void>;
};
// Called only from an authenticated participant’s existing ChatStore. Scope objects have
// their own namespace keys and no public routes or real chat metadata.
export class ShoppingLink {
  constructor(private readonly db:DurableObjectStorage,private readonly actor:string,
    private readonly scope:(code:string)=>ScopeRPC){}
  async refresh(household:HouseholdState){
    const link=await this.db.get<Link>("shopping-link");
    if(link?.owner && link.expires>Date.now())await this.scope(link.code).refreshShoppingScope(this.actor,helpSupplies(household));
  }
  async revoke(){
    const link=await this.db.get<Link>("shopping-link");
    if(!link)return;
    await this.scope(link.code).revokeShoppingScope(this.actor);
    await this.db.delete("shopping-link");
  }
  async respond(text:string,event:string,household:HouseholdState):Promise<HelpReply>{
    const now=Date.now();let link=await this.db.get<Link>("shopping-link");
    if(link && link.expires<=now){await this.db.delete("shopping-link");link=undefined;}
    const code=joinCode(text);
    if(isInvite(text)){
      if(link && !link.owner)return {message:"Leave your current shopping invitation before creating one."};
      const lines=helpSupplies(household);
      if(!lines.length)return {message:"There are no confirmed missing battery quantities to share."};
      if(!link){
        link={code:crypto.randomUUID().replaceAll("-",""),expires:now+HELP_TTL,owner:true};
        await this.db.put("shopping-link",link);
      }
      if(!await this.scope(link.code).createShoppingScope(this.actor,lines,link.expires)){
        await this.db.delete("shopping-link");return {message:"This shopping invitation is no longer open."};
      }
      return {message:"Forward this privately to one adult: To see only requested battery sizes and quantities and report what you find, text JOIN SHOP "+link.code+" to Batteries Not Included at +1 415 294 6420 before "+new Date(link.expires).toISOString()+". You can text REVOKE HELPER at any time."};
    }
    if(code){
      if(link && (link.owner || link.code!==code))return {message:"Leave or revoke your current invitation first."};
      const result=await this.scope(code).useShoppingScope(this.actor,event,"JOIN");
      if(result.message.startsWith("You’ve joined"))await this.db.put("shopping-link",{code,owner:false,expires:now+HELP_TTL});
      return result;
    }
    if(!link)return {message:"You have no current shopping invitation."};
    if(/^(REVOKE HELPER|LEAVE SHOPPING)$/i.test(text)){
      await this.revoke();return {message:"This shopping connection is closed."};
    }
    return this.scope(link.code).useShoppingScope(this.actor,event,text);
  }
}
// Separate single-invitation object. One synchronous SQL transaction owns membership,
// reported quantities and the response to each duplicate event.
export class ShoppingScope {
  constructor(private readonly db:DurableObjectStorage){}
  private init(){this.db.sql.exec("CREATE TABLE IF NOT EXISTS shopping_scope (id INTEGER PRIMARY KEY CHECK (id=1), body TEXT, expires INTEGER NOT NULL)");}
  async create(owner:string,lines:Supply[],expires:number){
    this.init();if(expires<=Date.now()||expires>Date.now()+HELP_TTL)return false;
    const ok=this.db.transactionSync(()=>{
      const rows=this.db.sql.exec<{body:string|null}>("SELECT body FROM shopping_scope WHERE id=1").toArray();
      if(rows.length)return rows[0]!.body!==null && JSON.parse(rows[0]!.body!).owner===owner;
      const state:HelpState={owner,expires,supplies:lines,events:{}};
      this.db.sql.exec("INSERT INTO shopping_scope VALUES(1,?,?)",JSON.stringify(state),expires);return true;
    });
    if(ok)await this.db.setAlarm(expires);return ok;
  }
  use(actor:string,event:string,text:string){
    this.init();return this.db.transactionSync(()=>{
      const row=this.db.sql.exec<{body:string}>("SELECT body FROM shopping_scope WHERE id=1 AND body IS NOT NULL AND expires>?",Date.now()).toArray()[0];
      if(!row)return {message:"This shopping invitation is unavailable."};
      const state:HelpState=JSON.parse(row.body);const answer=applyHelp(state,actor,event,text,Date.now());
      this.db.sql.exec("UPDATE shopping_scope SET body=? WHERE id=1",JSON.stringify(state));return answer;
    });
  }
  refresh(actor:string,lines:Supply[]){
    this.init();this.db.transactionSync(()=>{
      const row=this.db.sql.exec<{body:string}>("SELECT body FROM shopping_scope WHERE id=1 AND body IS NOT NULL AND expires>?",Date.now()).toArray()[0];
      if(!row)return;const state:HelpState=JSON.parse(row.body);
      if(actor!==state.owner)return;
      refreshSupplies(state,lines);this.db.sql.exec("UPDATE shopping_scope SET body=? WHERE id=1",JSON.stringify(state));
    });
  }
  revoke(actor:string){
    this.init();this.db.transactionSync(()=>{
      const row=this.db.sql.exec<{body:string}>("SELECT body FROM shopping_scope WHERE id=1 AND body IS NOT NULL").toArray()[0];
      if(!row)return;const state:HelpState=JSON.parse(row.body);
      if(actor===state.owner||actor===state.helper)this.db.sql.exec("UPDATE shopping_scope SET body=NULL WHERE id=1");
    });
  }
}
