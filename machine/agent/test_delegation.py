"""Credential-free regressions for the signed request adapter and its HTTP boundary."""
import io
import os
import unittest
from unittest.mock import patch

from readiness import DelegatedReadinessRequest, call, delegated


class PublicDelegationTest(unittest.TestCase):
    def setUp(self):
        self.message = DelegatedReadinessRequest(
            intent="ab" * 32, action="delegate", products=["LER2938", "80-548900"],
            inventory={"AA": 1, "AAA": 2}, tools=[]
        )
        self.calls = []

    def capture(self, path, body, key=None):
        self.calls.append((path, body, key))
        return {"id": "257626ec-3352-41bf-b455-edbe24dc804d", "eligible": False}

    def invoke(self, sender="sender-A", **changes):
        return delegated(sender, self.message.copy(update=changes), self.capture)

    def test_public_delegation_and_recovery_use_same_key(self):
        job = self.invoke()
        self.assertEqual(self.invoke(), job)
        self.invoke(action="result", job=job["id"])
        self.invoke(action="status", job=job["id"])
        self.assertEqual([c[0] for c in self.calls], [
            "/api/v1/delegate", "/api/v1/delegate", "/api/v1/result", "/api/v1/status"
        ])
        self.assertEqual(len(set(c[2] for c in self.calls)), 1)
        self.assertEqual(self.calls[0][1]["inventory"], {"AA": 1, "AAA": 2})
        self.assertEqual(self.calls[2][1], {"id": job["id"]})
        original = self.calls[0][2]
        self.invoke("sender-B", action="result", job=job["id"])
        self.assertNotEqual(original, self.calls[-1][2])
        self.invoke(intent="bc" * 32)
        self.assertNotEqual(original, self.calls[-1][2])

    def test_start_remains_preflight(self):
        self.assertEqual(self.invoke(action="start")["status"], "incomplete_coverage")
        self.assertEqual(self.calls[0][0], "/api/v1/preflight")
        delegated("pilot", self.message.copy(update={"action": "start"}), self.capture, pilot=True)
        self.assertEqual(self.calls[-1][0], "/api/v1/delegate")

    def test_invalid_requests_never_reach_service(self):
        for changes in ({"intent": "short"}, {"action": "plan"}, {"products": []},
                        {"action": "result", "job": ""}, {"products": ["a"]}):
            with self.subTest(changes=changes):
                self.assertIn("status", self.invoke(**changes))
        self.assertEqual(self.calls, [])

    def test_pilot_credential_is_used_only_for_explicit_pilot_delegation(self):
        with patch.dict(os.environ, {"BNI_DELEGATION_PILOT": "fixture"}):
            for path, pilot, expected in [("delegate", False, None), ("delegate", True, "fixture"),
                                          ("status", True, None), ("result", False, None)]:
                with self.subTest(path=path, pilot=pilot), patch("readiness.urllib.request.build_opener") as build:
                    opener = build.return_value
                    opener.open.return_value = io.BytesIO(b'{}')
                    call("/api/v1/" + path, {}, "test-key", pilot=pilot)
                    request = opener.open.call_args.args[0]
                    self.assertEqual(request.get_header("Bni-pilot"), expected)


if __name__ == "__main__":
    unittest.main()
