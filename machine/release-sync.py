"""Compare release surfaces read-only. A still-private release must never be reported as externally accepted."""
import argparse,datetime,hashlib,json,pathlib,re,subprocess,tempfile,urllib.error,urllib.request
root=pathlib.Path(__file__).parent
current=json.loads((root/"public/evidence/capabilities.json").read_text())
p=argparse.ArgumentParser();p.add_argument("out",type=pathlib.Path);p.add_argument("--competition",required=True,type=pathlib.Path);p.add_argument("--agent-address");p.add_argument("--hosted-revision",type=int);p.add_argument("--asi-receipt",type=pathlib.Path);p.add_argument("--consumer-version",default=current["production"]["version"]);p.add_argument("--public-ref");p.add_argument("--worker-version-id");p.add_argument("--competition-version",type=int,required=True);p.add_argument("--expect-published",action="store_true");a=p.parse_args()
if a.out.exists():raise SystemExit("Choose a new receipt; preserve release history")
registry=json.loads((root/"registry-server.json").read_text());origin=registry["remotes"][0]["url"].removesuffix("/mcp")
if a.public_ref and not re.fullmatch("[0-9a-f]{40}",a.public_ref):
    raise SystemExit("Supply the full immutable public source commit")
def local_json(name):
    return json.loads((root/name).read_bytes())
rows=[]
def probe(label,url,test,body=None):
    req=urllib.request.Request(url,data=json.dumps(body).encode() if body else None,headers={"User-Agent":"BNI release reconciliation","Content-Type":"application/json","Accept":"application/json, text/event-stream"})
    row={"name":label,"url":url}
    try:
        with urllib.request.urlopen(req,timeout=5) as r:
            b=r.read(2500000);row.update(status=r.status,sha256=hashlib.sha256(b).hexdigest(),matches=bool(test(b)))
    except (ValueError,OSError,KeyError) as e:row.update(status=getattr(e,"code",None),matches=False,error=type(e).__name__)
    rows.append(row)
for host in ["batteries.kinganlogic.com","batteries-not-included.t-logandavis.workers.dev"]:probe("consumer","https://"+host+"/api/health",lambda b:json.loads(b).get("version")==a.consumer_version and json.loads(b).get("storage")=="ok")
probe("website evidence","https://batteries.kinganlogic.com/evidence/manifest.json",lambda b:json.loads(b)==json.loads((root/"public/evidence/manifest.json").read_text()))
probe("machine edition",origin+"/.well-known/mcp.json",lambda b:json.loads(b)==local_json("discovery.json"))
probe("MCP tools",origin+"/mcp",lambda b:json.loads(b)["result"]["tools"]==local_json("mcp-tools.json"),{"jsonrpc":"2.0","id":1,"method":"tools/list"})
probe("Deployed source and Worker version",origin+"/version",lambda b:a.worker_version_id is not None and json.loads(b).get("workerVersionId")==a.worker_version_id and json.loads(b).get("sourceSha256")==local_json("source-lock.json")["sha256"])
probe("REST schema",origin+"/openapi.json",lambda b:json.loads(b)==local_json("openapi.json"))
probe("machine instructions",origin+"/llms.txt",lambda b:b.decode().strip()==(root/"guide.txt").read_text().strip())
probe("registry","https://registry.modelcontextprotocol.io/v0.1/servers/com.kinganlogic%2Fbatteries-not-included/versions/latest",lambda b:all(json.loads(b)["server"].get(k)==registry[k] for k in ("name","version","remotes")))
for label,u in [("Glama repository schema","https://glama.ai/mcp/servers/Max-ROI-LLCt/batteries-not-included/schema"),("Glama connector","https://glama.ai/mcp/connectors/com.kinganlogic/batteries-not-included")]:
    probe(label,u,lambda b:all(t in b for t in (b"identify_product",b"inspect_evidence",b"readiness_coverage")))
if a.public_ref:
    for path in ("source-lock.json","registry-server.json","worker.ts","plan.ts","orders.ts","payment.ts","mcp-tools.json","openapi.json","public/evidence/manifest.json","agent/readiness.py","agent/agent.py","agent/requirements.txt"):
        probe("GitHub "+path,"https://raw.githubusercontent.com/Max-ROI-LLCt/batteries-not-included/"+a.public_ref+"/machine/"+path,lambda b,path=path:b==(root/path).read_bytes())
else:rows.append({"name":"GitHub release source","matches":False,"state":"release publication pending"})
if a.agent_address:
    expected=local_json("agent/profile.json")
    for label,cmd in [("Agentverse revision",["hosting","status"]),("Agentverse profile",["agent","view"])]:
        result=subprocess.run(["avctl",*cmd,a.agent_address,"--json"],capture_output=True,timeout=20)
        d=json.loads(result.stdout) if result.returncode==0 else {}
        profile=d.get("profile") or {}
        if "revision" in label:
            good=a.hosted_revision is not None and d.get("running") and d.get("compiled") and d.get("revision")==a.hosted_revision
        else:
            good=(profile.get("starter_prompts")==expected["starter_prompts"] and profile.get("description")==expected["description"]
                  and (profile.get("readme") or "").strip()==(root/"agent/AGENT-PROFILE.txt").read_text().strip())
        rows.append({"name":label,"matches":bool(d.get("address")==a.agent_address and good),"revision":d.get("revision"),"codeDigest":d.get("code_digest")})
    with tempfile.TemporaryDirectory() as d:
        fetch=subprocess.run(["avctl","hosting","pull",a.agent_address,"--dir",d,"--yes"],capture_output=True,timeout=30)
        correspondence={}
        for file in ("agent.py","readiness.py"):
            found=list(pathlib.Path(d).rglob(file))
            correspondence[file]=len(found)==1 and found[0].is_file() and not found[0].is_symlink() and found[0].read_bytes()==(root/"agent"/file).read_bytes()
        rows.append({"name":"Hosted source bytes","matches":fetch.returncode==0 and all(correspondence.values()),"files":correspondence})
else:rows.append({"name":"Agentverse","matches":False,"state":"no BNI address"})
asi={"name":"ASI:One","matches":False,"state":"human interface receipt pending"}
if a.asi_receipt:
    data=json.loads(a.asi_receipt.read_bytes())
    expected_fields=["recordedAt","humanApprovedForPublication","observedReply","expectedReply","agentAddress","hostedRevision","machineVersion","screenshot","screenshotSha256"]
    proof=a.asi_receipt.parent / str(data.get("screenshot",""))
    good=all(k in data for k in expected_fields) and data.get("humanApprovedForPublication") is True and bool(a.agent_address) and data.get("agentAddress")==a.agent_address and data.get("machineVersion")==registry["version"] and a.hosted_revision is not None and data.get("hostedRevision")==a.hosted_revision and bool(data.get("expectedReply")) and data.get("observedReply")==data.get("expectedReply")
    good=good and proof.resolve().parent==a.asi_receipt.parent.resolve() and proof.is_file() and not proof.is_symlink() and hashlib.sha256(proof.read_bytes()).hexdigest()==data["screenshotSha256"]
    asi.update(matches=bool(good),state="owner-observed interface evidence",submittedReceiptSha256=hashlib.sha256(a.asi_receipt.read_bytes()).hexdigest())
rows.append(asi)
c=json.loads(a.competition.read_text())
age=datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.strptime(c["capturedAt"],"%Y-%m-%d %H:%M:%S UTC").replace(tzinfo=datetime.timezone.utc)
rows.append({"name":"Merry Shipmas","numbers":c["numbers"],"asOf":c["capturedAt"],"matches":c["numbers"]["version_n"]==a.competition_version and 0<=age.total_seconds()<=86400})
a.out.write_text(json.dumps({"capturedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),"expectedConsumer":a.consumer_version,"expectedMachine":registry["version"],"expectedCompetitionVersion":a.competition_version,"surfaces":rows},indent=2)+"\n")
if a.expect_published and not all(r["matches"] for r in rows):raise SystemExit("Release correspondence incomplete")
