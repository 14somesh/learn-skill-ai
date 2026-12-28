"""Offline tests for the access code. Run with python test_access.py."""
import os
import unittest
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

os.environ["PYTHON_DOTENV_DISABLED"] = "1"
os.environ["SARVAM_API_KEY"] = ""
import main  # noqa: E402


class AccessTests(unittest.TestCase):
    def setUp(self):
        self.client = MagicMock()
        self.enterContext(patch.object(main, "client", self.client))
        self.http = self.enterContext(TestClient(main.app))
        self.report = {
            "scenario": "tabletap_cold_call", "language": "en-IN", "difficulty": "busy",
            "history": [{"role": "user", "content": "Hello"}],
        }

    def gate(self, code):
        self.enterContext(patch.multiple(main, ACCESS_CODE=code, CODE_REQUIRED=True))

    def assert_rejected(self, sent):
        response = self.http.post("/report", json=self.report, headers={"X-Access-Code": sent})
        self.assertEqual(response.status_code, 401)
        with self.http.websocket_connect("/ws") as ws:
            ws.send_json({"type": "start", "scenario": "tabletap_cold_call", "code": sent})
            self.assertEqual(ws.receive_json(), {"type": "error", "message": "Wrong access code."})
        self.assertEqual(self.client.mock_calls, [])

    def test_wrong_or_missing_code_spends_nothing(self):
        self.gate("open-sesame")
        for sent in ("", "open", "open-sesame-2"):
            self.assert_rejected(sent)

    def test_locked_when_no_code_is_configured(self):
        self.gate("")
        self.assert_rejected("")

    def test_new_call_with_empty_history_gets_the_opening_line(self):
        self.gate("open-sesame")
        with patch.object(main.BuyerVoice, "opening") as opening, \
                self.http.websocket_connect("/ws") as ws:
            ws.send_json({"type": "start", "scenario": "tabletap_cold_call", "code": "open-sesame", "history": []})
            self.assertEqual(ws.receive_json(), {"type": "ready"})
            state = ws.receive_json()
            self.assertEqual((state["type"], len(state["history"])), ("state", 1))
            opening.assert_awaited_once()
            ws.send_json({"type": "end"})

    def test_each_new_call_keeps_its_own_buyer(self):
        scenario = main.SCENARIOS["tabletap_cold_call"]
        for variant in scenario["variants"]:
            for language, line in variant["opening_line"].items():
                history = [{"role": "assistant", "content": line}]
                self.assertEqual(main.todays_buyer(scenario, language, history), variant["today"])
        self.assertEqual(main.todays_buyer(scenario, "en-IN", []), "")

    def test_buyer_is_not_told_what_is_being_sold(self):
        scenario = main.SCENARIOS["tabletap_cold_call"]
        prompt = main.buyer_prompt(scenario, "hi-IN", "friendly")
        product = scenario["product"]
        for private in (product["name"], product["what_it_does"], product["price"], *product["how_it_helps"]):
            self.assertNotIn(private, prompt)

    def test_right_code_is_accepted(self):
        self.gate("open-sesame")
        self.assertTrue(main.allowed("open-sesame"))


if __name__ == "__main__":
    unittest.main()
