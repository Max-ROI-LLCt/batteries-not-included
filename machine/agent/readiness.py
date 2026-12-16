"""BNI Agentverse candidate. Wallet signing and settlement remain with the buyer."""
import asyncio
import hashlib
import hmac
import os
import json
import re
import secrets
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from uuid import uuid4

from uagents import Model, Protocol
from uagents_core.contrib.protocols.chat import ChatAcknowledgement, ChatMessage, EndSessionContent, TextContent, chat_protocol_spec

ORIGIN = "https://batteries.kinganlogic.com/readiness"
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

def call(path, body, key=None, *, pilot=False):
    if path not in ("/mcp", "/api/v1/delegate", "/api/v1/preflight", "/api/v1/status", "/api/v1/result", "/api/v1/clarify","/api/v1/shared-result","/api/v1/research","/api/v1/recover-research"):
        raise ValueError("Unsupported operation")
    headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream",
               "User-Agent": "BNI-Readiness-Agent/0.1 (+https://batteries.kinganlogic.com/readiness/llms.txt)"}
    if key: headers["Authorization"] = "Bearer " + key
    if pilot and path == "/api/v1/delegate" and os.environ.get("BNI_DELEGATION_PILOT"):
        headers["bni-pilot"] = os.environ["BNI_DELEGATION_PILOT"]
    request = urllib.request.Request(ORIGIN + path, data=json.dumps(body).encode(), headers=headers)
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=9) as response:
        raw = response.read(90001)
        if len(raw)>90000: raise ValueError("Oversized reply")
        return json.loads(raw)

def tool(name, args, http):
    reply = http("/mcp", {"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":name,"arguments":args}})
    return json.loads(reply["result"]["content"][0]["text"])

def shopping_reply(view):
    needed=", ".join(f"{item['toBuy']} {item['item']}" for item in view["shopping"] if item["toBuy"]>0)
    tools=", ".join(t["name"] for t in view["tools"] if not t["owned"])
    return ("Buy "+needed+"." if needed else "Your drawer covers the verified battery requirements.")+(" Find or borrow "+tools+"." if tools else "")

def research_answer(response):
    attempts=[response.get("ordinary",{}),response.get("assisted",response)]
    lines=[]
    for attempt in attempts:
        for fact in attempt.get("facts",[]):
            source=fact.get("source")
            if not source:
                continue
            data=fact["requirements"]
            for battery in data.get("batteries",[]):
                count,kind=battery.get("count"),battery.get("type")
                if count and kind:
                    supplied={"yes":"included","no":"not included"}.get(battery.get("included"),"inclusion unresolved")
                    lines.append(f"{count} {kind} ({supplied}). {source}")
            for tool in data.get("tools",[]):
                if tool.get("name"):
                    lines.append("Have access to "+tool["name"]+". "+source)
            if fact.get("advice"):
                lines.append(str(fact["advice"])+" "+source)
    if lines:
        return "From the source I could verify:\n"+"\n".join(dict.fromkeys(lines))[:2800]+"\nOther first-use requirements remain open."
    return "I checked the product page and still have no confirmed purchase. A different public specification or the model printed on the product can narrow it down."

def intake(text, state, http=call):
    if len(text)>500: return "Send up to eight edition names or model numbers in a short message."
    share=re.fullmatch(r"read shared plan ([0-9a-f]{64})",text.strip(),re.I)
    if share:
        receipt=http("/api/v1/shared-result",{},share[1].lower())
        view=receipt["result"]["plan"]
        sources=[s["url"] for row in receipt["result"]["evidence"] for s in row["sources"]]
        return shopping_reply(view)+" Sources: "+" ".join(dict.fromkeys(sources))
    if re.search(r"\b(?:forget|start over)\b",text,re.I):
        state.clear()
        return "Your agent-side plan has been cleared."
    link=re.search(r"https://[^\s<>]+",text)
    if link:
        url=link[0].rstrip(").,!?")
        match=tool("identify_product",{"product":url},http)
        if match.get("state")=="exact":
            return intake("Show me the evidence for "+match["model"],state,http)
        # The service validates supported origins before performing any acquisition.
        key=state.get("researchKey") if state.get("researchUrl")==url else secrets.token_hex(32)
        try: result=http("/api/v1/research",{"url":url},key)
        except urllib.error.HTTPError as error:
            if error.code==422:return "That link isn’t a supported product page. Send the product name or visible model and I can check the edition."
            raise
        state.update(researchUrl=url,researchKey=key)
        return research_answer(result)
    retry=re.search(r"\b(?:look it up|search again|try again|no box|without (?:the |a )?box|don.t have (?:the |a )?box|why (?:did|can.t|couldn.t))\b",text,re.I)
    if retry and state.get("researchKey"):
        try: return research_answer(http("/api/v1/recover-research",{},state["researchKey"]))
        except urllib.error.HTTPError as error:
            if error.code==503:return "The additional document reader is unavailable. I can check a different public listing or support page for this same product."
            raise
    if retry and not state.get("products"):
        return "You can use the product itself. Send its name, a label or a public listing, and I’ll check what the sources establish."
    if re.search(r"\b(price|cost|support(?:ed)?|example|what can you)\b",text,re.I):
        c=tool("readiness_coverage",{},http)
        offers = [item["name"]+" "+item["price"]["decimal"]+" USDC" for item in c.get("accepting", [])]
        availability = ", ".join(offers) if offers else "No additional paid offers reported"
        return "Free coverage and evidence: "+", ".join(x["model"] for x in c["supported"])+". Current paid REST offers: "+availability+". Check each operation at https://batteries.kinganlogic.com/readiness/pricing and use free preflight and recovery."
    if re.search(r"\b(status|recover|result|what happened)\b",text,re.I) and state.get("job"):
        r=http("/api/v1/status",{"id":state["job"]},state["key"])
        if r.get("settlement")=="seller_verified":
            original=http("/api/v1/result",{"id":state["job"]},state["key"])
            plan=(original.get("adjusted") or original)["result"]["plan"]
            return shopping_reply(plan)
        return "The service reports "+r["status"]+". After an interrupted purchase use free result recovery."
    coverage=tool("readiness_coverage",{},http)
    named=[r["model"] for r in coverage["supported"] if r["model"].casefold() in text.casefold() or r["name"].casefold() in text.casefold()]
    if not named and not state.get("products"):
        candidate=re.sub(r"^(?:(?:can you |please )?(?:look up|check|identify|research)|what do i need for)\s+(?:the )?","",text.strip(),flags=re.I).strip("?.!")
        ident=tool("identify_product",{"product":candidate},http)
        if ident.get("state")=="exact": named=[ident["model"]]
        else:return "I couldn’t verify that edition. A model printed on the product or its public product link can help. No purchase was initiated."
    if named:
        if "job" in state and any(n not in state.get("products",[]) for n in named):
            return "This quote already has a fixed scope. Say start over to prepare a separate quote."
        state["products"]=list(dict.fromkeys(state.get("products",[])+named))[:8]
    asks_for_evidence=re.search(r"\b(sources?|proof|manual|evidence|instructions?)\b",text,re.I)
    asks_for_requirements=re.search(r"\b(what|which|how many|does|do I need)\b",text,re.I) and re.search(r"\b(batter(?:y|ies)|screwdrivers?|tools?)\b",text,re.I)
    if retry or asks_for_evidence or asks_for_requirements:
        quotes=[]
        for name in state.get("products",[])[:3]:
            for e in tool("inspect_evidence",{"product":name},http)[:3]:
                quotes.append(e["quote"]+" "+e["url"]+(" (p. "+str(e["page"])+")" if e.get("page") else ""))
        return "\n".join(quotes)[:3400]
    inventory=dict(state.get("inventory",{}))
    tools=set(state.get("tools",[]))
    # Only an explicit assertion of possession may change the proposed drawer.
    for assertion in re.finditer(r"\b(?:i|we) (?:already )?(?:have|own)\s+([^.!?;]{1,160})",text,re.I):
        clause=re.split(r"\b(?:but|need|want|buy|prepare|should|get|do not|don.t)\b",assertion[1],maxsplit=1,flags=re.I)[0]
        for count,size in re.findall(r"\b(\d{1,2})\s+(AAAA|AAA|AA|C|D|9V|CR\d{4})\b",clause,re.I):
            inventory[size.upper()]=int(count)
        for tool_name in coverage.get("reusableTools",[]):
            if re.search(r"\b"+re.escape(tool_name)+r"\b",clause,re.I):
                tools.add(tool_name)
    if "job" in state and (inventory!=state.get("inventory",{}) or tools!=set(state.get("tools",[]))):
        return "The existing quote is fixed. Say start over before changing the drawer inventory."
    state.update(inventory=inventory,tools=sorted(tools))
    if re.search(r"\b(?:plan|price|quote|shopping|prepare|buy)\b",text,re.I):
        state.setdefault("key",secrets.token_hex(32))
        r=http("/api/v1/preflight",{"products":state.get("products",[]),"inventory":inventory,"tools":state["tools"]},state["key"])
        if not r.get("eligible"):return "The service has insufficient verified coverage. You won’t be charged."
        state["job"]=r["id"]
        if not r.get("purchasable"):
            return "Job "+r["id"]+" covers "+", ".join(state["products"])+". Checkout is closed. Ask for the free source passages or the job status."
        return "One $0.01 USDC consolidated plan is eligible. Job "+r["id"]+". A machine buyer can approve checkout with its own wallet using "+ORIGIN+"/llms.txt."
    return "I matched "+", ".join(state["products"])+". Ask for the source passages, or tell me your drawer inventory and ask for a shopping plan."

class ReadinessRequest(Model):
    product: str
class ReadinessEvidence(Model):
    record: str

class DelegatedReadinessRequest(Model):
    # One random 32-byte secret per intent, retained by the signed requester.
    intent: str
    action: str
    products: list[str]
    inventory: dict[str, int]
    tools: list[str]
    job: str = ""
    field: str = ""

class DelegatedReadinessReply(Model):
    record: str

def delegated(sender, msg, http=call, pilot=False):
    if not re.fullmatch(r"[0-9a-f]{64}",msg.intent) or msg.action not in {"start","delegate","status","result","clarify"}:
        return {"status":"invalid_request"}
    if (len(msg.products)>8 or any(not 2<=len(p)<=220 for p in msg.products)
        or len(msg.inventory)>20 or len(msg.tools)>12 or len(msg.field)>50):
        return {"status":"invalid_scope"}
    key=hmac.new(bytes.fromhex(msg.intent),("bni.fetch.v1/"+sender).encode(),hashlib.sha256).hexdigest()
    if msg.action not in ("start","delegate"):
        if not re.fullmatch(r"[0-9a-f-]{36}",msg.job):
            return {"status":"job_reference_required"}
        body={"id":msg.job}
        if msg.action=="clarify":body["field"]=msg.field
        return http("/api/v1/"+msg.action,body,key)
    if not msg.products:return {"status":"product_required"}
    scope={"products":msg.products,"inventory":msg.inventory,"tools":msg.tools}
    if msg.action=="delegate" or pilot:return http("/api/v1/delegate",scope,key)
    quote=http("/api/v1/preflight",scope,key)
    if not quote.get("eligible"):
        return {"status":"incomplete_coverage","coverage":quote}
    evidence={}
    for product in dict.fromkeys(msg.products):
        evidence[product]=tool("inspect_evidence",{"product":product},http)
    return {"id":quote["id"],"status":quote["status"],"expiresAt":quote["expiresAt"],
            "purchasable":quote["purchasable"],"scope":quote["scope"],"evidence":evidence,
            "fulfillment":"preflight_only"}

def bind(agent,publish=False):
    chat=Protocol(spec=chat_protocol_spec)
    @chat.on_message(ChatMessage)
    async def message(ctx,sender,msg):
        await ctx.send(sender,ChatAcknowledgement(timestamp=datetime.now(timezone.utc),acknowledged_msg_id=msg.msg_id))
        text=msg.text().strip()
        if not text:
            return
        slot="bni-"+hashlib.sha256((sender+"/"+str(ctx.session)).encode()).hexdigest()
        state=ctx.storage.get(slot) or {}
        if state.get("expires",0)<time.time():state={}
        if state.get("last")==str(msg.msg_id):reply=state["reply"]
        else:
            try: reply=await asyncio.to_thread(intake,text,state)
            except (ValueError,KeyError,OSError,TypeError):reply="The readiness service could not verify this request. Your wallet was not charged."
            state.update(last=str(msg.msg_id),reply=reply,expires=time.time()+900)
            ctx.storage.set(slot,state)
        await ctx.send(sender,ChatMessage(timestamp=datetime.now(timezone.utc),msg_id=uuid4(),content=[TextContent(type="text",text=reply),EndSessionContent(type="end-session")]))
    @chat.on_message(ChatAcknowledgement)
    async def acknowledged(ctx,sender,msg):
        pass
    agent.include(chat,publish_manifest=publish)
    research=Protocol(name="bni-readiness-evidence",version="0.1.0")
    @research.on_message(model=ReadinessRequest,replies={ReadinessEvidence})
    async def query(ctx,sender,msg):
        try: record=await asyncio.to_thread(tool,"inspect_evidence",{"product":msg.product[:220]},call)
        except (ValueError,KeyError,OSError):record={"state":"unavailable"}
        await ctx.send(sender,ReadinessEvidence(record=json.dumps(record)))
    agent.include(research,publish_manifest=publish)
    jobs=Protocol(name="bni-readiness-delegation",version="0.1.0")
    @jobs.on_message(model=DelegatedReadinessRequest,replies={DelegatedReadinessReply})
    async def job(ctx,sender,msg):
        try:
            pilot_senders=os.environ.get("BNI_DELEGATION_SENDERS","").split(",")
            authorized=sender in pilot_senders and bool(os.environ.get("BNI_DELEGATION_PILOT"))
            def scoped_call(path, body, key=None):
                return call(path, body, key, pilot=authorized and msg.action=="start")
            record=await asyncio.to_thread(delegated,sender,msg,scoped_call,authorized)
        except urllib.error.HTTPError as error:
            record={"status":"unavailable","http":error.code}
            if error.code in (400,403,404,409,422,503):
                try:record["reason"]=json.loads(error.read(2048)).get("error")
                except (ValueError,TypeError,AttributeError):pass
        except (OSError,ValueError,KeyError,TypeError):
            record={"status":"unconfirmed","recovery":"Retry using your original intent and sender."}
        await ctx.send(sender,DelegatedReadinessReply(record=json.dumps(record)))
    agent.include(jobs,publish_manifest=publish)
