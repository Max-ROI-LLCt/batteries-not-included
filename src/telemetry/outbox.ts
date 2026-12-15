// Both the first attempt and alarm reconciliation use the same claim. A stale
// request can neither acknowledge nor release a later request’s lease.
export class ReportOutbox {
  constructor(private storage:DurableObjectStorage) {}
  initialize(){
    this.storage.sql.exec("CREATE TABLE IF NOT EXISTS report_pending (hash TEXT PRIMARY KEY, project TEXT NOT NULL, lease TEXT, due INTEGER, tries INTEGER NOT NULL)");
  }
  claim(hash:string,project:string,lease:string,now:number,fromAlarm=false) {
    return this.storage.transactionSync(()=>{
      const sql=this.storage.sql;
      if(sql.exec("SELECT 1 FROM reported WHERE hash=?",hash).toArray().length)return false;
      const prior=sql.exec<{lease:string|null;due:number|null;tries:number;project:string}>("SELECT lease,due,tries,project FROM report_pending WHERE hash=?",hash).toArray()[0];
      if(prior && (prior.project!==project || prior.lease && (prior.due??0)>now))return false;
      if(fromAlarm && (!prior || prior.due===null || prior.due>now))return false;
      const tries=prior && prior.due!==null?prior.tries+1:1;
      if(fromAlarm && tries>5){
        sql.exec("UPDATE report_pending SET lease=NULL,due=NULL WHERE hash=?",hash);
        return false;
      }
      sql.exec("INSERT OR REPLACE INTO report_pending(hash,project,lease,due,tries) VALUES(?,?,?,?,?)",hash,project,lease,now+30000,tries);
      return true;
    });
  }
  acknowledge(hash:string,lease:string,now:number) {
    return this.storage.transactionSync(()=>{
      const sql=this.storage.sql;
      if(!sql.exec("DELETE FROM report_pending WHERE hash=? AND lease=?",hash,lease).rowsWritten)return false;
      sql.exec("INSERT OR IGNORE INTO reported(hash,ts) VALUES(?,?)",hash,now);
      return true;
    });
  }
  release(hash:string,lease:string,now:number,retry:boolean) {
    this.storage.sql.exec("UPDATE report_pending SET lease=NULL,due=CASE WHEN ?=1 AND tries<5 THEN ?+30000*(1 << (tries-1)) ELSE NULL END WHERE hash=? AND lease=?",retry?1:0,now,hash,lease);
  }
  due(now:number){
    return this.storage.sql.exec<{hash:string;project:string}>("SELECT hash,project FROM report_pending WHERE due<=? ORDER BY due LIMIT 8",now).toArray();
  }
  next(){return this.storage.sql.exec<{due:number|null}>("SELECT MIN(due) AS due FROM report_pending").one().due;}
}
