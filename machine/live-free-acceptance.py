"""Externally verify BNI's free production release using a single synthetic quote. No settlement or outbound messaging."""
import argparse, base64, concurrent.futures, datetime, hashlib, json, secrets, urllib.error, urllib.request
from pathlib import Path

ROOT=Path(__file__).parent
BRAND="https://batteries.kinganlogic.com"
BASE=BRAND+"/readiness"
def digest(data):return hashlib.sha256(data).hexdigest()
def read(path):return json.loads(path.read_bytes())
class Direct(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):return None

def request(url,body=None,key=None):
    headers={"User-Agent":"BNI owner release acceptance","Accept":"application/json,text/plain,text/html"}
    if body is not None:headers["Content-Type"]="application/json"
    if key:headers["Authorization"]="Bearer "+key
    req=urllib.request.Request(url,headers=headers,data=json.dumps(body).encode() if body is not None else None)
    try:res=urllib.request.build_opener(Direct()).open(req,timeout=12)
    except urllib.error.HTTPError as error:res=error
    with res:
        return res.status,res.headers,res.read(3_000_000)

def run():
    results=[]
    def call(path,body=None,key=None,expect=200):
        status,h,data=request(BASE+path,body,key)
        results.append({"path":path,"http":status,"sha256":digest(data)})
        assert status==expect,(path,status,expect)
        assert not any(h.get(k) for k in ("payment-required","payment-response","payment-settlement")),path
        return json.loads(data)
    for name,path in [("discovery.json","/.well-known/mcp.json"),("openapi.json","/openapi.json"),("registry-server.json","/.well-known/mcp-server.json"),("policies.json","/legal")]:
        assert call(path)==read(ROOT/name)
    status,_,guide=request(BASE+"/llms.txt")
    assert status==200 and guide.decode().strip()==(ROOT/"guide.txt").read_text().strip()
    price=call("/pricing");assert price["checkoutEnabled"] is False and price["amount"]=="10000"
    version=call("/version")
    key=secrets.token_hex(32)
    input={"products":["80-548900","LER2938"],"inventory":{"AA":1,"AAA":2},"tools":[]}
    quote=call("/api/v1/preflight",input,key)
    assert quote["eligible"] and not quote["purchasable"]
    assert call("/api/v1/preflight",input,key)["id"]==quote["id"]
    job={"id":quote["id"]}
    status=call("/api/v1/status",job,key)
    assert status["status"]=="eligible" and status["settlement"]=="unverified"
    assert call("/api/v1/result",job,key,409)["error"]=="not_delivered"
    decline=call("/api/v1/preflight",{"products":["unidentified kitchen device"]},secrets.token_hex(32))
    assert not decline["eligible"] and not decline["purchasable"]
    code,headers,body=request(BASE+"/api/v1/plan",job,key)
    challenge=None
    if code==402 and headers.get("payment-required"):
        challenge=json.loads(base64.b64decode(headers["payment-required"]))
        assert challenge["x402Version"]==2 and challenge["resource"]["url"]==BASE+"/api/v1/plan"
        assert any(row["scheme"]=="exact" and row["amount"]=="10000" and row["network"]=="eip155:8453" for row in challenge["accepts"])
    else:
        assert code==503 and json.loads(body)["error"]=="checkout_disabled"
    assert not headers.get("payment-response")
    results.append({"path":"/api/v1/plan","http":code,"unsignedGatewayChallenge":challenge,"paymentSignatureSent":False})
    for host in (BRAND,"https://batteries-not-included.t-logandavis.workers.dev"):
        code,_,b=request(host+"/api/health");health=json.loads(b)
        assert code==200 and health["version"]=="0.11.6" and health["storage"]=="ok"
        results.append({"url":host+"/api/health","http":code,"version":health["version"],"storage":health["storage"]})
    manifest=read(ROOT/"public/evidence/manifest.json")
    code,_,wire=request(BRAND+"/evidence/manifest.json");assert code==200 and json.loads(wire)==manifest
    def asset(pair):
        name,expected=pair
        target=BRAND+"/evidence/"+manifest.get("downloadPaths",{}).get(name,name)
        code,_,content=request(target)
        return {"url":target,"status":code,"expected":expected,"actual":digest(content),"matches":code==200 and digest(content)==expected}
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:assets=list(pool.map(asset,manifest["files"].items()))
    return {"recordedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),"operator":"Company-controlled external acceptance","release":version,"input":input,"checks":results,"assets":assets,"instructionsMatched":True,"supportedQuoteEligible":True,"purchasable":False,"absentResult":"not_delivered","settlement":"unverified","charged":0,"liveLinqMessages":0}
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("out",type=Path);args=p.parse_args()
    if args.out.exists():raise SystemExit("Choose a fresh receipt")
    r=run();args.out.write_text(json.dumps(r,indent=2)+"\n")
    differences=[a["url"] for a in r["assets"] if not a["matches"]]
    if differences:raise SystemExit("Public asset differences: "+str(differences))
    print(len(r["checks"]),"service checks;",len(r["assets"]),"verified public assets")
