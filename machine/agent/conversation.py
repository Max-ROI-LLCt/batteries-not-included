"""Deterministic, private-by-default conversation for the signed BNI chat protocol."""
import hashlib
from http.client import HTTPException
import json
import re
import secrets
import time
from collections import Counter
from decimal import Decimal
from urllib.parse import urlsplit

from edition_facts import EDITIONS

BASE = "https://batteries.kinganlogic.com/readiness"
RECOVER = ("Use free status and result in your authenticated buyer client, with the original order "
           "directory. Keep your journal and any receipt. Do not repeat the paid POST.")
PRIVACY = ("Keep phone numbers, card and payment details, wallet keys, recovery phrases, signatures, "
           "order credentials and household links out of chat. Your buyer wallet handles approval.")
CLARIFY = ("For one eligible unresolved field, request clarification in the authenticated job. "
           "The customer opens the private 15-minute Linq connection, initiates SHARE and explicitly "
           "confirms the answer to that field. Keep the link private. STOP revokes the connection "
           "and stops messages. DELETE removes household data and revokes access. This explanation sends nothing.")
PRIVATE_TOPIC = re.compile(r"\b(?:privacy|private (?:key|link)|safe to share|private (?:order|board)|wallet (?:credentials|details)|pass phrase|personal (?:data|details)|(?:phone|telephone|mobile) (?:number|details)|payment (?:details|information)|(?:card|bank|billing) (?:number|details|account)|credit card|debit card|wallet (?:keys?|secrets?)|seed (?:phrase|words)|recovery (?:phrase|words)|mnemonic|payment card|passphrase|password|bearer|signature|cvv|cvc|social security)\b", re.I)
PRIVATE_DATA = re.compile(r"(?i)(?:[\w.+-]+@[\w.-]+\.\w+|\b(?:0x)?[a-f0-9]{32,}\b|\b(?:\d[ .()-]*){10,19}(?!\d)|\+\d[\d ().-]{6,}\d|\beyJ[\w-]+\.[\w-]+|\b(?:token|password|secret|pin|cvv|cvc|api[_ -]?key)\s*[:=]\s*\S+|\b(?:share|board)\s+[a-z0-9_-]{12,})")
CLARIFICATION = re.compile(r"\b(?:clarif\w*|(?:unresolved|missing|open) (?:field|question|detail)|(?:one more|another|missing|confirm (?:a|an|the|my|one)|share (?:my|one)) answer|(?:household|family) (?:member|helper)|ask (?:my|the) (?:owner|household|helper)|linq|consent|revoke|opt out|stop messages|delete (?:my |household )?data)\b", re.I)
SERVICE = re.compile(r"\b(?:services?|what can you|what do you (?:do|offer|cover)|what(?:'s| is) (?:available|free)|capabilit\w*|how (?:does (?:this|it) work|much)|free|pricing|prices?|costs?|fees?|(?:you|service) charge|charge (?:me|us|for)|rates?|which offer|what (?:is|are) included in (?:your|the) service|what.*cover(?:ed|age)?|paid offers?|supported editions)\b", re.I)
STATUS = re.compile(r"\b(?:status|recover(?:y)?|my (?:order|job|result)|what happened|settle(?:d|ment)|receipt|charged|refund|delivery|pending|403|202|timed out|lost (?:my |the )?response|digest mismatch|expired (?:quote|order))\b", re.I)
EVIDENCE = re.compile(r"\b(?:sources?|evidence|proof|manual|instructions?|passages?|cite|citations?)\b", re.I)
NEED = re.compile(r"\b(?:need|shopping|plan|batter(?:y|ies)|cells?|tools?|screwdriver|left|spare|enough|cover|install|prepare|drawer|stock|supplies)\b", re.I)
QUOTE = re.compile(r"\b(?:preflight|(?:get|prepare|request|create|give me|check|want|need) (?:me )?(?:a |an |the )?(?:purchase |paid |plan )?quote)\b", re.I)
ASK_MODEL = "Which product name or model is on the label?"
NUMBER_WORDS = dict(zip("zero one two three four five six seven eight nine ten eleven twelve".split(),range(13)))
NUMBER = r"(?:\d+|no|none|an?|" + "|".join(NUMBER_WORDS) + r")"
CELL = r"(?:AAAA|AAA|AA|C|D|9V|CR\d{4})"
PAIR = re.compile(rf"\b(?P<n>{NUMBER})(?:(?<=\d)\s*|\s+)(?:x\s*)?(?P<size>{CELL})(?:s)?\b", re.I)
REVERSED_PAIR = re.compile(rf"\b(?P<size>{CELL})(?:s)?(?:\s+(?:batteries|cells))?\s*[:=]\s*(?P<n>{NUMBER})\b", re.I)
POSSESSION = re.compile(r"\b(?:(?:i|we)(?:'ve| have)?\s+(?:(?:already|currently|actually|now|still|only)\s+)*(?:have|own|got|counted|found|have got)|(?:my|our|the)\s+(?:drawer|inventory|stock|supply|pack)\s*(?:(?:currently|actually|now|only)\s*)?(?:has|contains|holds|is|[:=])|(?:inventory|stock|on hand|in (?:my|our|the) drawer|correction|actually|make that|correct that to)\s*[:,]?)\b",re.I)
NEGATIVE = re.compile(r"\b(?:i|we)\s+(?:do not|don't|dont|no longer)\s+(?:have|own)\b",re.I)
NON_OWNED = re.compile(r"\b(?:if|suppose|assuming|would|could|might|will|may|wish|(?:going|planning|plan|want|need) to|buy(?:ing)?|purchase|ordered|ordering|shopping for|do (?:i|we) have)\b",re.I)
TOOL = re.compile(r"\b(?:phillips(?:[ -]head)?|cross[ -]head)\s+screwdriver\b",re.I)
PUBLIC_LISTINGS = {"www.vtechkids.com","www.learningresources.com","service.mattel.com","shop.mattel.com",
                   "www.thamesandkosmos.com","thamesandkosmos.com","zurutoys.com","www.zurutoys.com"}


def normalize(value):
    return re.sub(r"[^a-z0-9]+", " ", value.lower()).strip()


def is_private(text):
    return bool(PRIVATE_TOPIC.search(text) or PRIVATE_DATA.search(text) or re.search(
        r"(?:/(?:board|private|shared-result|result|callback|connect|invite)(?:/|\?|$)|https?://[^\s]+[?@#]|read shared plan\b)", text, re.I))


def private_reply(text):
    response = PRIVACY
    if CLARIFICATION.search(text):
        response += " " + CLARIFY
    if STATUS.search(text) or "shared plan" in text.lower():
        response += " " + RECOVER
    return response


def count(value):
    value=value.lower()
    if value.isdigit():
        return int(value)
    if value in ("a","an"):
        return 1
    return NUMBER_WORDS.get(value,0)


def drawer_update(text, state):
    inventory = dict(state.get("inventory", {}))
    tools = set(state.get("tools", []))
    changed = False
    # Split where a new clause changes ownership. Lists of quantities inherit the preceding assertion.
    for clause in re.split(r"(?<!\d)\.|\.(?!\d)|[!?;\n]|\bbut\b|,\s*(?=(?:if|actually|instead|buy|we |I ))|\band\s+(?=(?:if|I |we |I'|we'|need|want|buy|will|would|might|plan to))",text,flags=re.I):
        if re.search(r"\b(?:if|suppose|assuming)\b",clause,re.I):
            continue
        # A trailing location can establish possession as well ("four AA in my drawer").
        location = re.fullmatch(r"(?:there (?:are|is) )?(.+?)\s+(?:in (?:my|our) drawer|on hand)\s*",clause.strip(),re.I)
        if location and not NON_OWNED.search(location[1]):
            clause = "We have " + location[1]
        positive = POSSESSION.search(clause)
        negative = NEGATIVE.search(clause)
        if not positive and not negative:
            continue
        match = negative or positive
        if NON_OWNED.search(clause[:match.start()]):
            continue
        tail = NON_OWNED.split(clause[match.end():],maxsplit=1)[0]
        if re.search(rf"(?<![\w-])(?:[+-]\s*\d+|\d+[.,]\d+|\d+\s*(?:to|[-–/])\s*\d+)\s*{CELL}s?\b",tail,re.I):
            raise ValueError("ambiguous quantity")
        seen = set()
        for item in list(PAIR.finditer(tail)) + list(REVERSED_PAIR.finditer(tail)):
            if re.search(r"\b(?:not|maybe|about|or)\s*$",tail[:item.start()],re.I):
                continue
            size = item["size"].upper()
            n = count(item["n"])
            if negative and n != 0:
                # "I don't have four AA" does not establish a count of zero.
                continue
            if n > 99 or size in seen:
                raise ValueError("ambiguous quantity")
            seen.add(size)
            inventory[size] = n
            changed = True
        if negative and not seen:
            for size in re.findall(rf"(?<!\w)({CELL})s?\b",tail,re.I):
                if not re.search(rf"\b{NUMBER}\s*{re.escape(size)}",tail,re.I):
                    inventory[size.upper()] = 0
                    changed = True
        if TOOL.search(tail):
            if negative or re.search(r"\bno\s+(?:a\s+)?(?:phillips|cross)",tail,re.I):
                tools.discard("phillips screwdriver")
            else:
                tools.add("phillips screwdriver")
            changed = True
    return inventory, sorted(tools), changed


def service_reply(coverage):
    offers = [f"{o['name']} {o['price']['decimal']} USDC ({o['scope']})" for o in coverage.get("accepting", [])]
    availability = "; ".join(offers) if offers else "no currently accepting paid offers"
    return ("Free services include exact product identification, coverage, manufacturer-source passages, "
            "drawer calculations, eligible readiness delegation, preflight, status and authorized recovery. "
            "The reviewed household editions are "+", ".join(x["model"] for x in coverage["supported"])+
            ". Currently accepting fixed-price Base USDC REST offers: "+availability+
            ". Check eligibility for your particular scope before authorizing in your own wallet. "+BASE+"/pricing")


def result_digest(value, sort=False):
    return hashlib.sha256(json.dumps(value,ensure_ascii=False,separators=(",",":"),sort_keys=sort,allow_nan=False).encode()).hexdigest()


def status_reply(state,http):
    if not state.get("job") or not state.get("key"):
        return "This chat has no authenticated order in this session. "+RECOVER
    query = {"id":state["job"]}
    try:
        r=http("/api/v1/status",query,state["key"])
        if r.get("id")!=query["id"] or not isinstance(r.get("status"),str):
            raise ValueError("unexpected status")
        observed=r["status"]
        if observed=="original_attempt_closed_unpaid":
            proof=r.get("settlementResolution") or {}
            if proof.get("state")=="unused_after_quote_expiry" and isinstance(proof.get("height"),int) and re.fullmatch(r"0x[a-fA-F0-9]{64}",str(proof.get("hash",""))):
                return f"The seller reports the original attempt closed unpaid after finalized unused-nonce proof at block {proof['height']}. Keep that journal locked. Only the buyer can elect a distinct order."
            return "The original closure evidence is incomplete. "+RECOVER
        if observed in ("researching","accepted","ready","partial") and "result" in r and not r.get("financial"):
            return "Free delegated job status: "+observed+". Use the original signed delegation for its full result."
        if r.get("financial")!="SETTLEMENT_VERIFIED" and r.get("settlement")!="seller_verified":
            if r.get("submissionHold") or r.get("authorization") or r.get("execution"):
                return "Observed seller status: "+observed+". The attempt is held for reconciliation. "+RECOVER
            deadline=r.get("quoteExpiresAt") or r.get("expiresAt")
            if isinstance(deadline,(int,float)) and deadline<=time.time()*1000:
                return "The quote deadline has passed. Only a definitively unsigned, unattempted quote can be refreshed with the same payer, bearer and scope. For any signature, attempted or uncertain dispatch: "+RECOVER
            return "Observed seller status: "+observed+". Settlement and delivery have separate evidence. "+RECOVER
        try:
            original=http("/api/v1/result",query,state["key"])
        except (OSError,HTTPException,ValueError):
            return "The seller reports verified settlement. The product read was interrupted. "+RECOVER
        expected=state.get("resultSha256") or r.get("resultSha256")
        product=original.get("result")
        if (original.get("id")!=query["id"] or not isinstance(product,dict) or not expected or
                r.get("resultSha256",expected)!=expected or original.get("resultSha256")!=expected or result_digest(product)!=expected):
            return "The seller reports verified settlement. Product delivery or its frozen digest could not be verified. "+RECOVER
        offer=original.get("offer")
        if offer!="plan" or not isinstance(product.get("plan"),dict) or not isinstance(product["plan"].get("shopping"),list):
            return "The seller reports verified settlement. Open the complete operation-specific product and verify its schema and scope in the authenticated buyer client. "+RECOVER
        items=product["plan"]["shopping"]
        needed=", ".join(f"{row['toBuy']} {row['item']}" for row in items if row["toBuy"]>0)
        return "The original Plan digest matches. "+("Shopping list: "+needed+"." if needed else "Its documented battery requirements are covered.")+" Use free result recovery for the complete original JSON."
    except (OSError,HTTPException,ValueError,KeyError,TypeError,AttributeError):
        return "The free order read did not confirm the outcome. "+RECOVER


def matched_models(text, coverage):
    normal=" "+normalize(text)+" "
    matched=[]
    for row in coverage["supported"]:
        model=row["model"]
        names=[model,row["name"],*EDITIONS.get(model,{}).get("aliases",[])]
        if any(" "+normalize(n)+" " in normal for n in names):
            matched.append(model)
    return matched


def summarize(products, inventory, tools, evidence, cite):
    needed=Counter()
    included=Counter()
    required_tools=set()
    unknown=[]
    sources=[]
    for model in products:
        rows=evidence[model]
        facts=EDITIONS.get(model)
        if not isinstance(rows,list) or not facts or result_digest(rows,True)!=facts["evidence_digest"]:
            unknown.append(model)
            continue
        for size,qty,supplied in facts["cells"]:
            if supplied=="no":
                needed[size]+=qty
            elif supplied=="yes":
                included[size]+=qty
            else:
                unknown.append(model+" inclusion")
        required_tools.update(facts["tools"])
        if cite:
            sources.extend(row["quote"]+" "+row["url"]+(" (p. "+str(row["page"])+")" if row.get("page") else "") for row in rows)
    sentences=["Reviewed editions: "+", ".join(products)+"."]
    for size,qty in sorted(needed.items()):
        own=inventory.get(size)
        if own is None:
            sentences.append(f"{qty} {size} required, not included. Drawer quantity unreported.")
        elif own>=qty:
            sentences.append(f"{qty} {size} required, not included; covered by {own} on hand, {own-qty} {size} left.")
        else:
            sentences.append(f"{qty} {size} required, not included; {own} on hand, {qty-own} {size} still needed.")
    for size,qty in sorted(included.items()):
        sentences.append(f"{qty} {size} supplied with the product.")
    for name in sorted(required_tools):
        sentences.append(f"{name}: "+("already on hand." if name.lower() in tools else "needed for installation; ownership unconfirmed."))
    if unknown:
        sentences.append("Current requirements unverified for "+", ".join(unknown)+".")
    sentences.append("Other setup requirements remain unassessed.")
    if sources:sentences.extend(dict.fromkeys(sources))
    return "\n".join(sentences)


def intake_turn(text,state,http,tool,research_answer):
    text=text.strip().replace("’","'")
    if len(text)>1500 or is_private(text):
        return private_reply(text)
    if re.fullmatch(r"(?:stop|delete)",text,re.I):
        return CLARIFY
    if re.fullmatch(r"(?:forget|start over|reset)(?: (?:this|my) (?:chat|drawer|plan))?[.!]?",text,re.I):
        state.clear()
        return "This conversation's drawer and product context have been cleared. Use the original authenticated buyer client for existing orders."
    if re.fullmatch(r"(?:bye|goodbye|end (?:the )?chat)[.!]?",text,re.I):
        return "Goodbye."
    clarification=bool(CLARIFICATION.search(text))
    status=bool(STATUS.search(text))
    service=bool(SERVICE.search(text))
    answers=[]
    if clarification:answers.append(CLARIFY)
    if status:answers.append(status_reply(state,http))
    # Explanations never resolve a pasted URL, resume research or create an order.
    if (status or clarification) and not service:
        return "\n".join(answers)
    coverage = None
    if service:
        coverage = tool("readiness_coverage",{},http)
        answers.append(service_reply(coverage))
        if status or clarification or not (POSSESSION.search(text) or any(m.lower() in text.lower() for m in EDITIONS)):
            return "\n".join(answers)
    current=state.get("products",[])
    try: inventory,tools,owns=drawer_update(text,state)
    except ValueError:
        return "What exact whole quantity from 0 to 99 do you have for each battery size? The previous drawer is still current."
    if coverage is None:
        coverage=tool("readiness_coverage",{},http)
    named=matched_models(text,coverage)
    url=re.search(r"https?://[^\s<>]+",text,re.I)
    retry=bool(re.search(r"\b(?:look it up|search again|try again|no box|without (?:the |a )?box|don't have (?:the |a )?box)\b",text,re.I))
    if url:
        candidate=url[0].rstrip(").,!?")
        parts=urlsplit(candidate)
        known=next((m for m,f in EDITIONS.items() if candidate in f["urls"]),None)
        if known: named=[known]
        elif (parts.scheme=="https" and parts.netloc.lower() in PUBLIC_LISTINGS and not parts.query and not parts.fragment and
              re.fullmatch(r"/[A-Za-z0-9/_.%-]{1,170}",parts.path) and not state.get("job")):
            key=state.get("researchKey") if state.get("researchUrl")==candidate else secrets.token_hex(32)
            result=http("/api/v1/research",{"url":candidate},key)
            state.update(researchUrl=candidate,researchKey=key)
            return research_answer(result)
        else:return "Please use the public manufacturer product page or the printed model. Keep private or signed links in their original client."
    # A different printed identifier must not inherit an earlier product's evidence.
    unknown = [part for part in re.findall(r"\b(?:[A-Za-z]{2,8}[- ]?\d{3,8}|\d{2}-\d{5,7})\b",text)
               if normalize(part) not in {normalize(m) for m in named}]
    if unknown and current and not url:
        return "That identifier is outside the reviewed editions. Which exact public product listing should I check?"
    products=list(dict.fromkeys([*current,*named]))
    if len(products)>8 or (state.get("job") and (products!=current or inventory!=state.get("inventory",{}) or tools!=state.get("tools",[]))):
        return "The current job has a frozen scope. Keep its original order and use free status or recovery. This change was not applied."
    if not products and not owns and not service:
        if retry and state.get("researchKey"):
            return research_answer(http("/api/v1/recover-research",{},state["researchKey"]))
        cleaned=re.sub(r"^(?:(?:can you |please )?(?:look up|check|identify|research)|what do i need for)\s+(?:the )?","",text,flags=re.I).strip("?.! ")
        if re.fullmatch(r"[A-Za-z]{0,10}[ -]?\d[\w-]{2,18}",cleaned):
            ident=tool("identify_product",{"product":cleaned},http)
            if ident.get("state")=="exact":products=[ident["model"]]
        if not products:return ASK_MODEL
    if owns:
        answers.append("Drawer: "+(", ".join(f"{n} {size}" for size,n in sorted(inventory.items())) or "no cell counts reported")+
                       (". Tools on hand: "+", ".join(tools) if tools else "")+".")
    if products and (named or owns or EVIDENCE.search(text) or NEED.search(text) or retry):
        evidence={m:tool("inspect_evidence",{"product":m},http) for m in products}
        answers.append(summarize(products,inventory,tools,evidence,bool(EVIDENCE.search(text) or named or retry)))
    if products and QUOTE.search(text) and not (clarification or status):
        key=state.get("key") or secrets.token_hex(32)
        quote=http("/api/v1/preflight",{"products":products,"inventory":inventory,"tools":tools},key)
        if quote.get("eligible") and quote.get("id"):
            price=quote.get("price") or {}
            if quote.get("purchasable") and price.get("asset")=="USDC" and price.get("scheme")=="exact" and str(price.get("amount","")).isdigit():
                answers.append(f"This Plan quote is eligible at {Decimal(price['amount'])/1000000:f} USDC. Buyer approval belongs in the wallet.")
            else:
                answers.append("The Plan preflight reports eligible. Checkout for this quote is unavailable. Other offers have their own live eligibility.")
            state.update(key=key,job=quote["id"],resultSha256=quote.get("resultSha256"))
        else:answers.append("This Plan preflight did not return a deliverable quote. Check the live price and eligibility for each offer.")
    state.update(products=products,inventory=inventory,tools=tools)
    if not products:answers.append(ASK_MODEL)
    if not answers:answers.append("Which source or drawer requirement would you like to check for "+", ".join(products)+"?")
    return "\n".join(answers)
