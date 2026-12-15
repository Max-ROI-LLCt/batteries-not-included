"""Start at the BNI origin and verify a free job, free recovery and the advertised MCP. No external messages or purchase."""
import argparse, datetime, hashlib, json, pathlib, re, secrets, urllib.error, urllib.parse, urllib.request
from jsonschema import Draft202012Validator

class Direct(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args): return None

origin = 'https://batteries.kinganlogic.com'
parser = argparse.ArgumentParser()
parser.add_argument('receipt', type=pathlib.Path)
args = parser.parse_args()
if args.receipt.exists(): raise SystemExit('Use a fresh receipt filename')
checks = []
def request(url, payload=None, bearer=None, accept='application/json', code=200):
    target = urllib.parse.urlsplit(url)
    assert target.scheme == 'https' and target.netloc == 'batteries.kinganlogic.com'
    headers = {'Accept': accept, 'User-Agent':'BNI free machine acceptance/1', 'Cache-Control':'no-cache'}
    if payload is not None: headers['Content-Type'] = 'application/json'
    if bearer: headers['Authorization'] = 'Bearer '+bearer
    if url.endswith('/mcp'): headers['MCP-Protocol-Version']='2025-11-25'
    req=urllib.request.Request(url, data=None if payload is None else json.dumps(payload).encode(), headers=headers)
    try: response=urllib.request.build_opener(Direct()).open(req,timeout=10)
    except urllib.error.HTTPError as error: response=error
    with response:
        media=response.headers.get_content_type(); body=response.read(3_000_000)
        assert response.status==code and response.geturl()==url,(url,response.status,code)
        assert not response.headers.get('cf-mitigated') and not response.headers.get('payment-response')
        checks.append({'url':url,'method':req.get_method(),'http':response.status,'contentType':media,'bytes':len(body)})
        return response.headers,body

def get(url, *args, **kwargs):
    headers,data=request(url,*args,**kwargs)
    assert 'json' in headers.get_content_type(),(url,headers.get_content_type())
    return json.loads(data)

headers,home=request(origin+'/',accept='text/html')
assert headers.get_content_type()=='text/html'
match=re.search(r'<([^>]+)>;\s*rel="api-catalog"',headers['link']); assert match
links=get(match.group(1))['linkset'][0];schema_url=links['service-desc'][0]['href'];api=get(schema_url);base=api['servers'][0]['url'].rstrip('/')
assert base==origin+'/readiness'
validator=Draft202012Validator(api)
for path in ['/openapi.json','/pricing','/version','/health','/capabilities','/capabilities/machines.json','/.well-known/mcp-server.json','/.well-known/mcp.json']: get(origin+path)
for path in ['/llms.txt','/llms-full.txt','/capabilities/machines.txt']:
    h,data=request(origin+path,accept='text/plain');assert h.get_content_type()=='text/plain' and len(data)>100
h,machine=request(links['service-doc'][0]['href'],accept='text/html');assert h.get_content_type()=='text/html' and b'Chat on ASI:One' in machine
for path,operations in api['paths'].items():
    for verb,operation in operations.items():
        for info in [operation.get('requestBody',{}), *operation.get('responses',{}).values()]:
            for media in info.get('content',{}).values():
                if 'schema' in media: Draft202012Validator.check_schema(media['schema'])
                if 'example' in media: validator.evolve(schema=media['schema']).validate(media['example'])

bearer=secrets.token_hex(32)
def post(action,body,code=200,auth=bearer):
    path='/api/v1/'+action; operation=api['paths'][path]['post']; data=get(base+path,body,auth,code=code)
    validator.evolve(schema=operation['responses'][str(code)]['content']['application/json']['schema']).validate(data)
    return data
scope={'products':['LER2938','80-548900'],'inventory':{'AA':1,'AAA':2},'tools':[]}
job=post('delegate',scope); reference={'id':job['id']}
assert post('delegate',scope)['id']==job['id']
status=post('status',reference); result=post('result',reference); recovered=post('result',reference)
assert job['status']==status['status']==result['status']=='complete_within_scope' and result==recovered
shopping={r['item']:r['toBuy'] for r in result['result']['plan']['shopping']};assert shopping=={'AA':3,'AAA':3}
assert len(result['result']['evidence'])==2 and all(row['sources'] for row in result['result']['evidence'])
assert post('status',reference,404,secrets.token_hex(32))['error']=='unknown_job'
assert post('delegate',{**scope,'inventory':{'AA':2}},409)['error']=='intent_already_bound'
assert post('delegate',{},401,auth=None)['error']=='purchase_scoped_key_required'
entry=get(origin+'/.well-known/mcp.json');mcp=entry['mcp'];schema=api['paths']['/mcp']['post']['responses']['200']['content']['application/json']['schema']
def rpc(method,params,identifier):
    msg={'jsonrpc':'2.0','id':identifier,'method':method,'params':params}; data=get(mcp,msg,accept='application/json, text/event-stream');validator.evolve(schema=schema).validate(data); return data
assert rpc('initialize',{'protocolVersion':'2025-11-25','clientInfo':{'name':'BNI qualification','version':'1'},'capabilities':{}},1)['result']['protocolVersion']=='2025-11-25'
assert request(mcp,{'jsonrpc':'2.0','method':'notifications/initialized','params':{}},accept='application/json, text/event-stream',code=202)[1]==b''
tools=rpc('tools/list',{},2)['result']['tools'];assert {t['name'] for t in tools}==set(entry['tools'])
for model,tool in [('LER2938','inspect_evidence'),('unidentified countertop device','identify_product')]:
    content=json.loads(rpc('tools/call',{'name':tool,'arguments':{'product':model}},3)['result']['content'][0]['text'])
    if tool=='inspect_evidence':assert any('Remote Programmer' in r.get('quote','') for r in content)
    else:assert content['state']=='unresolved'
record={'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'category':'Company-controlled live free acceptance', 'checks':checks,'freeJob':{'status':result['status'],'toBuy':shopping,'recoveryIdentical':True,'resultSha256':hashlib.sha256(json.dumps(result['result'],sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest(),'hashEncoding':'Python JSON, sorted keys, compact UTF-8'},'settlement':None,'outboundMessages':0}
args.receipt.write_text(json.dumps(record,indent=2)+'\n');print(len(checks),'live reads and calls; original job recovered with three AA and three AAA to buy')
