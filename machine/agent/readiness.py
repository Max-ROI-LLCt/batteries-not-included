"""BNI Agentverse candidate. Wallet signing and settlement remain with the buyer."""
import asyncio
import hashlib
import copy
from http.client import HTTPException
import weakref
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

from conversation import RECOVER, intake_turn, is_private, private_reply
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
        headers = getattr(response, "headers", {})
        length = headers.get("content-length")
        if len(raw)>90000 or (length is not None and len(raw)!=int(length)):
            raise ValueError("Incomplete or oversized response")
        return json.loads(raw)

def tool(name, args, http):
    reply = http("/mcp", {"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":name,"arguments":args}})
    return json.loads(reply["result"]["content"][0]["text"])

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
    return "The product page did not establish a confirmed first-use requirement. A different public specification or the model printed on the product can narrow it down."

def intake(text, state, http=call):
    staged = copy.deepcopy(state)
    try:
        reply = intake_turn(text, staged, http, tool, research_answer)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, HTTPException):
        return "The service could not verify that read. "+RECOVER
    if staged != state:
        state.clear()
        state.update(staged)
    return reply


_locks = weakref.WeakValueDictionary()
SESSION_SECONDS = 900
MAX_TURNS = 128


async def answer_turn(ctx, sender, msg):
    text = msg.text().strip()
    if not text:
        return
    # Clear-text credentials and private links never enter persistent state or a lookup.
    if len(text)>1500 or is_private(text):
        return private_reply(text)
    now = time.time()
    message_time = msg.timestamp.timestamp()
    if message_time < now - SESSION_SECONDS or message_time > now + 60:
        return "This chat turn is outside its time window. For any order use the original authenticated client's free status and recovery."
    slot = "bni-" + hashlib.sha256((sender + "/" + str(ctx.session)).encode()).hexdigest()
    lock = _locks.setdefault(slot, asyncio.Lock())
    async with lock:
        now = time.time()
        state = copy.deepcopy(ctx.storage.get(slot) or {})
        if state.get("expires", 0) <= now:
            state = {}
        journal = {key: row for key, row in state.pop("journal", {}).items() if row["until"] > now}
        marker = str(msg.msg_id)
        if marker in journal:
            return journal[marker]["reply"]
        if state.get("last") == marker and isinstance(state.get("reply"), str):
            return state["reply"]
        if len(journal) >= MAX_TURNS:
            return "This session has reached its turn limit. Resume later. Keep existing order recovery in the original client."
        state.pop("last",None)
        state.pop("reply",None)
        reply = await asyncio.to_thread(intake,text,state)
        if not state and reply.startswith("This conversation's drawer"):
            journal.clear()
        journal[marker] = {"reply":reply,"until":now+SESSION_SECONDS}
        state.update(journal=journal,expires=now+SESSION_SECONDS)
        ctx.storage.set(slot,state)
        return reply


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
    if any(is_private(value) for value in [*msg.products,*msg.tools,*msg.inventory,msg.field]):
        return {"status":"private_input_rejected"}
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
    if not quote.get("id"):
        return {"status":"preflight_only","purchasable":False,"coverage":quote}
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
        reply = await answer_turn(ctx,sender,msg)
        if reply is None:
            return
        content = [TextContent(type="text",text=reply)]
        if reply=="Goodbye.":
            content.append(EndSessionContent(type="end-session"))
        await ctx.send(sender,ChatMessage(timestamp=datetime.now(timezone.utc),msg_id=uuid4(),content=content))
    @chat.on_message(ChatAcknowledgement)
    async def acknowledged(ctx,sender,msg):
        pass
    agent.include(chat,publish_manifest=publish)
    research=Protocol(name="bni-readiness-evidence",version="0.1.0")
    @research.on_message(model=ReadinessRequest,replies={ReadinessEvidence})
    async def query(ctx,sender,msg):
        try: record={"state":"private_input_rejected"} if is_private(msg.product) else await asyncio.to_thread(tool,"inspect_evidence",{"product":msg.product[:220]},call)
        except (ValueError,KeyError,OSError,HTTPException):record={"state":"unavailable"}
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
