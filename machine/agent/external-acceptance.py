"""Operator-run, after publication. Send one signed request to the designated new BNI hosted identity."""
import argparse, asyncio, datetime, hashlib, json, secrets, time
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4
import aiohttp
from uagents.resolver import GlobalResolver
from uagents_core.envelope import Envelope
from uagents_core.identity import Identity
from readiness import ReadinessRequest, ReadinessEvidence, DelegatedReadinessRequest, DelegatedReadinessReply

async def main(args):
    record={"time":datetime.datetime.now(datetime.timezone.utc).isoformat(),"category":"Operator-run external signed Fetch call",
            "recipient":args.address,"expectedHostedRevision":args.revision,"product":"LER2938","verified":False}
    try:
        address,endpoints=await GlobalResolver().resolve(args.address)
        if address!=args.address:raise ValueError("Destination mismatch")
        endpoint=next((s for s in endpoints if urlparse(s).scheme=="https" and urlparse(s).hostname in ("agentverse.ai","agents.agentverse.ai") and not urlparse(s).username and not urlparse(s).query),None)
        if not endpoint:raise ValueError("A documented public Agentverse endpoint is required")
        caller=Identity.generate()
        async def exchange(caller,message,model):
            request=Envelope(version=1,sender=caller.address,target=address,session=uuid4(),
                schema_digest=message.build_schema_digest(message),expires=int(time.time())+30)
            request.encode_payload(message.model_dump_json());request.sign(caller)

            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=25)) as session:
                async with session.post(endpoint,headers={"x-uagents-connection":"sync","content-type":"application/json"},
                                        data=request.model_dump_json(),allow_redirects=False) as response:

                    if response.status!=200:raise ValueError("Hosted reply unavailable")
                    data=bytearray()
                    async for chunk in response.content.iter_chunked(8192):
                        data.extend(chunk)
                        if len(data)>90000:raise ValueError("Oversized response")
                    data=bytes(data)
            reply=Envelope.model_validate_json(data)
            if not (reply.sender==address and reply.target==caller.address and reply.session==request.session and reply.signature and reply.verify()
                    and reply.schema_digest==model.build_schema_digest(model)):
                raise ValueError("Signed response correspondence unavailable")
            return json.loads(model.model_validate_json(reply.decode_payload()).record),request,reply,data
        facts,request,reply,data=await exchange(caller,ReadinessRequest(product="LER2938"),ReadinessEvidence)
        record.update(http=200,endpoint=endpoint,inputEnvelope=request.model_dump(mode="json"))
        expected=json.loads((Path(__file__).parents[1]/"editions.json").read_text())
        if facts!=next(x["evidence"] for x in expected if x["model"]=="LER2938"):raise ValueError("Hosted source evidence differs from the reviewed edition")
        record.update(verified=True,responseEnvelope=reply.model_dump(mode="json"),wireSha256=hashlib.sha256(data).hexdigest())
        intent=secrets.token_hex(32)
        scope={"products":["LER2938","80-548900"],"inventory":{"AA":1,"AAA":2},"tools":[]}
        def message(action,job=""):
            return DelegatedReadinessRequest(intent=intent,action=action,job=job,**scope)
        async def invoke(identity,action,job=""):
            result,_,_,_=await exchange(identity,message(action,job),DelegatedReadinessReply)
            return result
        if args.free_delegation:
            initial=await invoke(caller,"delegate")
            job=initial["id"]
            assert (await invoke(caller,"delegate"))["id"]==job
            for _ in range(8):
                status=await invoke(caller,"status",job)
                if status.get("status") not in {"accepted","researching"}:break
                await asyncio.sleep(1)
            result=await invoke(caller,"result",job)
            other=await invoke(Identity.generate(),"result",job)
            if result.get("id")!=job or result.get("result")!=status.get("result") or other.get("http")!=404:
                raise ValueError("Free job recovery or requester isolation failed")
            shopping={row["item"]:row["toBuy"] for row in result["result"]["plan"]["shopping"]}
            if shopping!={"AA":3,"AAA":3}:
                raise ValueError("Shopping result differs from the source-backed scope")
            record["freeDelegation"]={"job":job,"state":result["status"],"sameSignerRecovered":True,
                "otherSignerHttp":404,"shopping":shopping,"resultSha256":hashlib.sha256(json.dumps(result["result"],
                sort_keys=True,separators=(",",":"),ensure_ascii=False).encode()).hexdigest()}
            return
        initial=await invoke(caller,"start")
        if not initial.get("id") or initial.get("purchasable") is not False:raise ValueError("Expected closed checkout")
        for edition in expected:
            if initial["evidence"][edition["model"]]!=edition["evidence"]:raise ValueError("Delegated evidence mismatch")
        job=initial["id"]
        retry=await invoke(caller,"start")
        status=await invoke(caller,"status",job)
        other=await invoke(Identity.generate(),"status",job)
        if retry!=initial or status.get("id")!=job or status.get("status")!="eligible" or other.get("http")!=404:
            raise ValueError("Original job retry, status or requester isolation failed")
        record["delegation"]={"verified":True,"signedReplies":4,"scope":scope,"job":job,"first":initial,
                              "retryMatchesOriginal":True,"status":status,"otherSender":other}
    except Exception as error:
        record["failure"]=type(error).__name__
        record["verified"]=False
        raise
    finally:
        with args.output.open("x") as f:json.dump(record,f,indent=2);f.write("\n")

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("--address",required=True);p.add_argument("--revision",type=int,required=True);p.add_argument("--output",required=True,type=Path)
    p.add_argument("--free-delegation",action="store_true",help="Exercise a free household job using only the operator-owned test scope")
    args=p.parse_args()
    if not args.address.startswith("agent1") or args.address=="agent1qg0p9zy9rxqz83l5p8tr7vevguk3hny963luv4pd8nu8hp87qc0syk3c88a" or args.output.exists():raise SystemExit("Supply the separate BNI identity and a fresh receipt path")
    asyncio.run(main(args))
