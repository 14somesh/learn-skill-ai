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
                self.assertEqual(main.todays_buyer(scenario, language, history)["today"], variant["today"])
        self.assertEqual(main.todays_buyer(scenario, "en-IN", []), None)

    def test_buyer_is_not_told_what_is_being_sold(self):
        scenario = main.SCENARIOS["tabletap_cold_call"]
        prompt = main.buyer_prompt(scenario, "hi-IN", "friendly", [])
        product = scenario["product"]
        for private in (product["name"], product["what_it_does"], product["price"], *product["how_it_helps"]):
            self.assertNotIn(private, prompt)
        self.assertNotIn("software", scenario["buyer"]["situation"])

    def test_every_scenario_is_complete(self):
        self.assertGreaterEqual(len(main.SCENARIOS), 4)
        for name, scenario in main.SCENARIOS.items():
            with self.subTest(name):
                languages = set(scenario["voices"])
                self.assertEqual(languages, set(main.LANGUAGE_NAMES))
                self.assertEqual(set(scenario["difficulty"]), {"friendly", "busy", "tough"})
                for spoken in (scenario, *scenario["variants"]):
                    self.assertEqual(set(spoken["opening_line"]), languages)
                for language in languages:
                    lines = [v["opening_line"][language] for v in scenario["variants"]]
                    self.assertEqual(len(lines), len(set(lines)))
                    prompt = main.buyer_prompt(scenario, language, "friendly", [])
                    self.assertNotIn(scenario["rep_goal"], prompt)
                    if name != "tabletap_cold_call":
                        self.assertNotIn("restaurant", prompt)

    def prompt(self, scenario, *said):
        opening = {"role": "assistant", "content": scenario["variants"][0]["opening_line"]["hi-IN"]}
        return main.buyer_prompt(scenario, "hi-IN", "busy", [opening, *({"role": "user", "content": s} for s in said)])

    def test_buyer_knows_nothing_the_caller_has_not_mentioned(self):
        for scenario in main.SCENARIOS.values():
            private = [i["say"] for i in (*scenario["objections"], *scenario["hidden_facts"])]
            private += [v["today"] for v in scenario["variants"]] + [scenario["today_setup"], scenario["product"]["name"]]
            if "knows" in scenario["buyer"]:
                private.append(scenario["buyer"]["knows"]["say"])
            for said in ([], ["Hello"], ["नमस्ते, मैं रवि बोल रहा हूँ।"], ["Hi, this is Ravi. Do you have one minute?"], ["हाँ"]):
                prompt = self.prompt(scenario, *said)
                for secret in private:
                    self.assertNotIn(secret, prompt, (scenario["id"], said))

    def test_topics_unlock_what_the_buyer_knows(self):
        tabletap = main.SCENARIOS["tabletap_cold_call"]
        waste, machine = tabletap["hidden_facts"][0]["say"], tabletap["objections"][0]["say"]
        for said in ("आप stock कैसे रखते हैं", "How do you track stock", "तुम्ही स्टॉक कसा ठेवता"):
            self.assertIn(waste, self.prompt(tabletap, said))
            self.assertIn(tabletap["today_setup"], self.prompt(tabletap, said))
        self.assertNotIn(waste, self.prompt(tabletap, "We track stock for you."))  # a pitch is not a question
        for said in ("आमचं सॉफ्टवेअर सगळ्यात बेस्ट आहे", "Can I book an appointment?", "No problem, can I call later?", "महिन्याला 1499 रुपये"):
            self.assertNotIn("billing machine", self.prompt(tabletap, said), said)
            self.assertNotIn(waste, self.prompt(tabletap, said), said)
        self.assertIn(machine, self.prompt(tabletap, "हमारा बिलिंग सॉफ्टवेयर है।", "ठीक है"))  # and it stays unlocked
        solar = main.SCENARIOS["solar_follow_up"]
        self.assertNotIn("45,000", self.prompt(solar, "आपका बिजली का बिल कितना है?"))  # who is this, though?
        self.assertIn(solar["buyer"]["knows"]["say"], self.prompt(solar, "मैंने सोलर का कोटेशन भेजा था"))

    def test_each_person_can_have_their_own_code(self):
        self.gate("asha-1234, ravi-5678,")
        for code in ("asha-1234", "ravi-5678"):
            self.assertTrue(main.allowed(code))
        for code in ("", ",", "asha-1234, ravi-5678", "asha"):
            self.assertFalse(main.allowed(code))

    def test_right_code_is_accepted(self):
        self.gate("open-sesame")
        self.assertTrue(main.allowed("open-sesame"))


if __name__ == "__main__":
    unittest.main()
