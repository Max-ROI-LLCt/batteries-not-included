// Private service binding. The controlled job nominates one reviewed public document.
import {WorkerEntrypoint} from "cloudflare:workers";
import {postToExecutor} from "./remote";
export class PilotDocument extends WorkerEntrypoint<Record<string,string>> {
  async read(url:string) {
    if(!this.env.PILOT_DOCUMENT || url!==this.env.PILOT_DOCUMENT)throw Error("Document outside pilot scope");
    return postToExecutor(JSON.stringify({v:2,kind:"native_document",url}),{
      url:this.env.CHECK_EXECUTOR_URL!,secret:this.env.CHECK_EXEC_SECRET!,timeoutMs:58000,
      aws:{accessKeyId:this.env.CHECK_AWS_KEY_ID!,secretAccessKey:this.env.CHECK_AWS_SECRET!}
    });
  }
}
