"""No-value tests of chat routing, authenticated reads and sender/session boundaries."""
import asyncio
import copy
from datetime import datetime, timedelta, timezone
from http.client import IncompleteRead
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from uuid import uuid4

from build_edition_facts import render
from conversation import drawer_update, result_digest, status_reply
from readiness import answer_turn, intake

ROOT = Path(__file__).resolve().parent
EDITIONS = json.loads((ROOT.parent / "editions.json").read_text())


class Service:
    def __init__(self):
        self.calls = []
        self.coverage = {"supported": EDITIONS, "accepting":[{"name":"Manual","price":{"decimal":"0.10"},"scope":"one manual"}]}

    def __call__(self, path, body, key=None):
        self.calls.append((path,body))
        if path == "/api/v1/preflight":
            return {"eligible":True,"purchasable":True,"id":"fixture","price":{"scheme":"exact","amount":"73000","asset":"USDC"}}
        assert path == "/mcp"
        op = body["params"]
        if op["name"] == "readiness_coverage":
            result = self.coverage
        elif op["name"] == "inspect_evidence":
            result = next(x["evidence"] for x in EDITIONS if x["model"]==op["arguments"]["product"])
        else:
            result = {"state":"unresolved"}
        return {"result":{"content":[{"text":json.dumps(result)}]}}


class Conversation(unittest.TestCase):
    def setUp(self):
        self.state = {}
        self.service = Service()

    def turn(self,text):
        return intake(text,self.state,self.service)

    def test_generated_facts_match_release_source(self):
        self.assertEqual(render(),(ROOT/"edition_facts.py").read_text())

    def test_privacy_before_retry_or_contact(self):
        for question in ("Is it safe to share my phone number or payment details with you, and how does the household clarification step work if a field in my readiness job is unresolved?",
                         "Should I paste my card number here?", "Try again for LER2938: test@example.invalid",
                         "Look at https://www.vtechkids.com/item?token=example", "Check 4111 1111 1111 1111",
                         "Here is my seed phrase, look up the toy"):
            reply = self.turn(question)
            self.assertIn("out of chat",reply)
            if "clarification" in question:
                for item in ("15-minute","initiates SHARE","explicitly confirms","STOP","DELETE"):
                    self.assertIn(item,reply)
        self.assertEqual(self.state,{})
        self.assertFalse(self.service.calls)

    def test_source_backed_drawer_and_followups(self):
        for first, expected in [("We already have 2 AAA and 0 AA.",{"AAA":2,"AA":0}),
                                ("My drawer currently has 4 AA and 6 AAA batteries. What else do you need from me?",{"AA":4,"AAA":6})]:
            self.assertEqual(self.turn(first).count("?"),1)
            self.assertEqual(self.state["inventory"],expected)
        reply=self.turn("Show me the evidence for LER2938 and 80-548900.")
        for value in ("4 AA required","5 AAA required","1 AAA left","Phillips screwdriver","https://"):
            self.assertIn(value,reply)
        self.assertNotIn("/api/v1/preflight",[x[0] for x in self.service.calls])
        self.assertIn("3 AAA still needed",self.turn("Actually we have 2 AAA. Cite the source."))
        self.assertIn("outside the reviewed editions",self.turn("What does XYZ98765 need?"))
        self.assertEqual(self.state["inventory"],{"AAA":2,"AA":4})

    def test_asserted_quantities_only(self):
        for text,expected in [("I have 4 AA and will buy 6 AAA",{"AA":4}),("If I have 9 AA",{}),
                              ("I don't have four AA",{}),("We don't have any AAA",{"AAA":0}),
                              ("There are two AAA in my drawer",{"AAA":2}),("I have two AA, not 4 AAA",{"AA":2}),
                              ("I have no AA and six AAA",{"AA":0,"AAA":6}),("I ordered 12 AA",{})]:
            with self.subTest(text=text):
                self.assertEqual(drawer_update(text,{})[0],expected)
        self.turn("We have a Phillips screwdriver and 2 AA")
        self.assertEqual(self.state["tools"],["phillips screwdriver"])
        self.turn("I don't have a Phillips screwdriver")
        self.assertEqual(self.state["tools"],[])
        before=copy.deepcopy(self.state)
        self.turn("We have 110 AAA")
        self.assertEqual(self.state,before)

    def test_evidence_and_services(self):
        for product,part in [("What batteries does LER2938 need? Show me the evidence.","Remote Programmer"),("Find the published instructions for 80-548900.","4 AA required")]:
            self.state.clear()
            self.assertIn(part,self.turn(product))
        self.state.clear()
        for prompt in ("What exactly does your readiness service cover and what does it cost?","What services do you offer and which ones are free?","How much will it cost?"):
            reply=self.turn(prompt)
            self.assertIn("Manual 0.10",reply)
            self.assertNotIn("Which product",reply)
        self.turn("I have 4 AA. What services do you offer for 80-548900?")
        self.assertEqual(self.state["inventory"],{"AA":4})
        self.assertNotIn("/api/v1/preflight",[x[0] for x in self.service.calls])

    def test_commercial_language_household_roles_and_model_numbers(self):
        self.assertIn("0.10 USDC",self.turn("What do you charge for checking one manual?"))
        self.assertIn("15-minute",self.turn("Should my helper give you a phone number to confirm one answer?"))
        reply=self.turn("I own both 80-548900 and LER2938 alongside six AAA and four AA in my drawer. Cite the documentation.")
        self.assertIn("1 AAA left",reply)
        for ambiguous in ("I have -2 AA", "I have 3.5 AA", "I have 2 to 4 AA"):
            self.assertIn("exact whole quantity",self.turn(ambiguous))
            self.assertEqual(self.state["inventory"]["AA"],4)

    def test_dynamic_price_and_scope_lock(self):
        self.assertIn("0.073 USDC",self.turn("Get a quote for LER2938"))
        old=copy.deepcopy(self.state)
        self.assertIn("frozen",self.turn("I have 8 AA"))
        self.assertEqual(old,self.state)

    def test_partial_remote_failure_is_atomic(self):
        self.turn("We have 4 AA")
        before=copy.deepcopy(self.state)
        def interrupted(path,body,key=None):
            if body.get("params",{}).get("name")=="inspect_evidence":
                raise IncompleteRead(b"{")
            return self.service(path,body,key)
        self.assertIn("could not verify",intake("We have 3 AAA. Show evidence for LER2938",self.state,interrupted))
        self.assertEqual(self.state,before)


class OrderReads(unittest.TestCase):
    def read(self, status, result=None, frozen=None):
        calls=[]
        def http(path,body,key):
            calls.append(path)
            self.assertIn(path,("/api/v1/status","/api/v1/result"))
            self.assertEqual((body,key),({"id":"j"},"owned"))
            response = status if path.endswith("/status") else result
            if isinstance(response,Exception):
                raise response
            return response
        return status_reply({"job":"j","key":"owned","resultSha256":frozen},http)

    def test_unavailable_pending_held_and_expiry(self):
        for state in (PermissionError("403"),OSError("missing receipt"),{"id":"j","status":"accepted_for_settlement","financial":"SETTLEMENT_PENDING"},
                      {"id":"other","status":"delivered"},{"id":"j","status":"offer_quote","submissionHold":"committed","quoteExpiresAt":1}):
            reply=self.read(state)
            self.assertIn("Do not repeat",reply)
            self.assertNotIn("not charged",reply)
        self.assertIn("unsigned",self.read({"id":"j","status":"eligible","quoteExpiresAt":1}))
        proof={"state":"unused_after_quote_expiry","height":71040898,"hash":"0x"+"ab"*32}
        s={"id":"j","status":"original_attempt_closed_unpaid"}
        self.assertIn("incomplete",self.read(s))
        self.assertIn("71040898",self.read(dict(s,settlementResolution=proof)))

    def test_paid_results_and_failures(self):
        for offer in ("plan","fit","manual","cart","resolve","catalog"):
            product={"plan":{"shopping":[{"item":"AA","toBuy":2}]}} if offer=="plan" else {offer:["fixture"]}
            digest=result_digest(product)
            state={"id":"j","status":"delivered_at_origin","financial":"SETTLEMENT_VERIFIED","resultSha256":digest}
            result={"id":"j","offer":offer,"result":product,"resultSha256":digest}
            answer=self.read(state,result,digest)
            self.assertIn("2 AA" if offer=="plan" else "operation-specific",answer)
            self.assertIn("could not be verified",self.read(state,dict(result,result={}),digest))
            self.assertIn("could not be verified",self.read(state,result,"incorrect"))
            self.assertIn("interrupted",self.read(state,IncompleteRead(b"{"),digest))
            self.assertIn("could not be verified",self.read(state,{"id":"j","status":"awaiting_delivery_proof"},digest))
        self.assertIn("no authenticated order",status_reply({},None))


class Storage(dict):
    def set(self,key,value):
        self[key]=copy.deepcopy(value)


class Session(unittest.IsolatedAsyncioTestCase):
    async def test_replay_concurrency_restart_expiry_and_isolation(self):
        db=Storage()
        ctx=SimpleNamespace(storage=db,session=uuid4())
        def msg(text):
            return SimpleNamespace(timestamp=datetime.now(timezone.utc),msg_id=uuid4(),text=lambda:text)
        first=msg("I have 4 AA")
        http=Service()
        with patch("readiness.intake",side_effect=lambda t,s:intake(t,s,http)):
            both=await asyncio.gather(answer_turn(ctx,"a",first), answer_turn(ctx,"a",first))
            self.assertEqual(both[0],both[1])
            self.assertEqual(len(http.calls),1)
            await answer_turn(ctx,"a",msg("I have 6 AAA"))
            self.assertEqual(next(iter(db.values()))["inventory"],{"AA":4,"AAA":6})
            # Simulate a new process with persistent storage and the same signed session.
            with patch("readiness._locks",{}):
                self.assertEqual(await answer_turn(ctx,"a",first),both[0])
            self.assertIn("Which product",await answer_turn(ctx,"b",msg("Show evidence")))
            other=SimpleNamespace(storage=db,session=uuid4())
            self.assertIn("Which product",await answer_turn(other,"a",msg("Show evidence")))
            before=copy.deepcopy(db)
            await answer_turn(ctx,"a",msg("Use test@example.invalid for my order"))
            self.assertEqual(before,db)
            old=msg("I have 60 AA")
            old.timestamp-=timedelta(seconds=901)
            self.assertIn("outside",await answer_turn(ctx,"a",old))
            for row in db.values():
                row["expires"]=0
            after=await answer_turn(ctx,"a",msg("I have 1 D"))
            self.assertNotIn("AA",after)
