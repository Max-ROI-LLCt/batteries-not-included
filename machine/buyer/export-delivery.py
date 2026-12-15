"""Export an owner-approved, verified qualification purchase for inspection. Only completed live receipts are eligible."""
import argparse, base64, datetime, hashlib, html, json, pathlib, runpy, sys, urllib.parse, urllib.request
here=pathlib.Path(__file__).resolve().parent
verifier=here/"verify-settlement.py"
M=runpy.run_path(str(verifier if verifier.is_file() else here.parent/"verify-settlement.py"))
require=M["require"]
def decode(value):return json.loads(base64.b64decode(value,validate=True))

def export_input(state,payee):
    quote=state["quote"];retrieved=state["result"];buy=state.get("buy") or retrieved
    require(state.get("submitted") and state.get("buyHttp")==200 and state.get("buyReturnedAt") and state.get("gatewayPaymentResponse"),"Successful live buyer observation required")
    require(buy["id"]==retrieved["id"]==quote["id"] and quote["resultSha256"]==buy["resultSha256"]==retrieved["resultSha256"],"Free result recovery must match the same checkout")
    require(retrieved.get("result") == buy["result"], "Recovered payload differs from the original delivery")
    require(quote["purchasable"] and quote["operation"]==M["OPERATION"] and bool(quote["scope"]) and bool(buy["result"]["scope"]),"Missing eligible preflight or delivery scope")
    challenge=decode(state["challenge"])
    selected=[x for x in challenge["accepts"] if x["scheme"]=="exact" and x["payTo"].lower()==payee.lower()]
    require(len(selected)==1,"Expected one confirmed recipient")
    safe_origin={k:buy[k] for k in ("id","executedAt","release","sourceSha256","quotedSourceSha256","resultSha256","originAuthorization","buyerAuthorizationCommitment","result")}
    return {"jobId":quote["id"],"authorizedScope":quote["scope"],"quotedResultSha256":quote["resultSha256"],"payer":state["payer"],"authorizationNonce":state["authorizationNonce"],"deliveryObservation":"initial body and free recovery" if state.get("buy") else "interrupted initial body; free recovery",
      "challenge":{"resource":challenge["resource"]["url"],**{k:selected[0][k] for k in ("scheme","amount","network","asset","payTo")}},
      "gateway":decode(state["gatewayPaymentResponse"]),"origin":safe_origin,"freeRecoverySha256":retrieved["resultSha256"],"pairedHttpObservedAt":state["buyReturnedAt"]}

def qualify(record):
    plan=record["origin"]["result"]["plan"]
    require([(x["item"],x["needed"],x["owned"],x["toBuy"]) for x in plan["shopping"]]==[("AA",4,1,3),("AAA",5,2,3)],"Wrong camera and robot inventory arithmetic")
    require(any(x["name"]=="phillips screwdriver" and not x["owned"] for x in plan["tools"]),"Missing tool")
    require({x["model"] for x in record["origin"]["result"]["evidence"]}=={"LER2938","80-548900"},"Missing edition evidence")
    require(len(plan["tonight"]["jobs"])==2,"Missing installation steps")

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("state",type=pathlib.Path);p.add_argument("out",type=pathlib.Path)
    p.add_argument("--expected-receiver",required=True);p.add_argument("--base-rpc",required=True)
    p.add_argument("--participant",required=True,choices=["company-controlled","separately-operated"])
    args=p.parse_args()
    require(not args.out.exists(),"Choose a fresh output directory")
    state=json.loads(args.state.read_bytes())
    require(state["input"]=={"products":["80-548900","LER2938"],"inventory":{"AA":1,"AAA":2},"tools":[]},
            "Use the disclosed synthetic qualification household")
    record=export_input(state,args.expected_receiver)
    qualify(record)
    endpoint=urllib.parse.urlsplit(args.base_rpc)
    require(endpoint.scheme=="https" and endpoint.hostname and not endpoint.username and not endpoint.password,"Provide a trusted Base HTTPS RPC")
    def rpc(method,params):
        req=urllib.request.Request(args.base_rpc,data=json.dumps({"jsonrpc":"2.0","id":1,"method":method,"params":params}).encode(),headers={"Content-Type":"application/json"})
        with urllib.request.urlopen(req,timeout=15) as r:return json.load(r)["result"]
    proof=M["verify"](record,rpc,args.expected_receiver)
    record.update(verifiedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),participantRoleDeclaredByOperator=args.participant,chainEvidence=proof)
    out=args.out;out.mkdir(mode=0o700)
    raw=(json.dumps(record,indent=2,ensure_ascii=False)+"\n").encode()
    (out/"purchase.json").write_bytes(raw)
    e=html.escape
    tx=e(proof["transaction"]);result=e(proof["resultSha256"])
    page=f"""<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Verified BNI delivery</title><h1>One purchase, two gifts</h1><p>With one AA and two AAA in the drawer, buy three AA and three AAA. Have a Phillips screwdriver ready to install the batteries.</p><dl><dt>Gateway settlement and Base finality</dt><dd>0.01 USDC · <a href="https://basescan.org/tx/{tx}">{tx}</a></dd><dt>Delivered and recovered result SHA-256</dt><dd>{result}</dd><dt>Participant role supplied by operator</dt><dd>{e(args.participant)}</dd></dl><a href="purchase.json">Inspect the gateway, origin, sources and finality observations</a>"""
    (out/"index.html").write_text(page)
    (out/"SHA256SUMS").write_text("".join(hashlib.sha256((out/f).read_bytes()).hexdigest()+"  "+f+"\n" for f in ("purchase.json","index.html")))
