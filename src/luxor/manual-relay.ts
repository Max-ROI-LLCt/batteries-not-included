// A private service binding shares the existing consumer IAM invoker and HMAC. No HTTP route exposes it.
import {WorkerEntrypoint} from "cloudflare:workers";
import {manufacturerManual} from "./public-manual";
import {postToExecutor} from "./remote";

type Secrets={CHECK_EXECUTOR_URL:string;CHECK_EXEC_SECRET:string;CHECK_AWS_KEY_ID:string;CHECK_AWS_SECRET:string};
export class ManufacturerManual extends WorkerEntrypoint<Secrets>{
  async read(source:string){
    if(!manufacturerManual(source))throw Error("Unsupported public document");
    const e=this.env;
    if(!e.CHECK_EXECUTOR_URL || !e.CHECK_EXEC_SECRET || !e.CHECK_AWS_KEY_ID || !e.CHECK_AWS_SECRET)throw Error("Application invoker unavailable");
    return postToExecutor(JSON.stringify({v:3,kind:"public_manual",url:source}),{
      url:e.CHECK_EXECUTOR_URL,secret:e.CHECK_EXEC_SECRET,timeoutMs:57000,
      aws:{accessKeyId:e.CHECK_AWS_KEY_ID,secretAccessKey:e.CHECK_AWS_SECRET},
    });
  }
}
