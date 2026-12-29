"""Offline checks for trust updates during WebSocket calls."""
import asyncio
import json
import os
import unittest
from types import SimpleNamespace as Obj
from unittest.mock import AsyncMock, patch

import reliability

os.environ["PYTHON_DOTENV_DISABLED"] = "1"
os.environ["SARVAM_API_KEY"] = ""
import main  # noqa: E402
from fake_saaras import FakeSaaras  # noqa: E402
from fake_buyer import fake_stream  # noqa: E402


def decision(label):
    return Obj(answers={"trust": Obj(choice=label)})


class TrustTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.incoming = asyncio.Queue()
        self.outgoing = asyncio.Queue()
        self.judge = AsyncMock(return_value=decision("listens"))
        fake = Obj(
            decisions=Obj(create=self.judge),
            speech_to_text_realtime_streaming=FakeSaaras(),
            chat=Obj(completions_v2=AsyncMock(side_effect=lambda **kwargs: fake_stream("Time."))),
            text_to_speech=Obj(convert=AsyncMock(return_value=Obj(audios=["YQ=="]))),
        )
        self.enterContext(patch.object(main, "client", fake))

    async def start(self, **options):
        start = {
            "type": "start",
            "scenario": "tabletap_cold_call",
            "history": [{"role": "assistant", "content": "Hello?"}],
            **options,
        }
        ws = Obj(
            accept=AsyncMock(),
            close=AsyncMock(),
            receive_json=AsyncMock(return_value=start),
            receive=self.incoming.get,
            send_json=self.outgoing.put,
        )
        self.call = asyncio.create_task(main.call(ws))
        self.addAsyncCleanup(self.stop)

    async def stop(self):
        await self.incoming.put({"text": '{"type":"end"}'})
        await asyncio.wait_for(self.call, 2)

    async def event(self, expected):
        message = await asyncio.wait_for(self.outgoing.get(), 2)
        self.assertEqual(message["type"], expected)
        return message

    async def turn(self):
        await self.incoming.put({"bytes": bytes(32000)})
        await self.incoming.put({"text": '{"type":"user_done"}'})
        for kind in ("transcript", "buyer_text", "buyer_audio", "state"):
            await self.event(kind)

    async def say(self, text, **done):
        main.client.speech_to_text_realtime_streaming.final = text
        await self.incoming.put({"bytes": bytes(32000)})
        await self.incoming.put({"text": json.dumps({"type": "user_done", **done})})

    async def until(self, kind):
        while (message := await asyncio.wait_for(self.outgoing.get(), 2))["type"] != kind:
            pass
        return message

    async def test_going_on_after_a_pause_is_one_turn(self):
        chat, thinking = main.client.chat.completions_v2, asyncio.Event()

        async def stalled_once(**kwargs):
            if thinking.is_set():
                return fake_stream("Go on.")
            thinking.set()
            await asyncio.Event().wait()

        chat.side_effect = stalled_once
        await self.start()
        await self.say("Hi, this is Ravi")
        await asyncio.wait_for(thinking.wait(), 2)
        await self.say("from TableTap", heard=0)
        history = (await self.until("state"))["history"]
        self.assertEqual([t["content"] for t in history], ["Hello?", "Hi, this is Ravi from TableTap", "Go on."])
        self.assertEqual(self.judge.await_args.kwargs["state"]["rep_replied"], "Hi, this is Ravi from TableTap")

    async def test_buyer_remembers_only_what_was_heard(self):
        main.client.chat.completions_v2.side_effect = [fake_stream("I am busy. Call me later."), fake_stream("Fine.")]
        await self.start()
        await self.say("Hello")
        await self.until("state")
        await self.say("One minute please", heard=1)
        history = (await self.until("state"))["history"]
        self.assertEqual([t["content"] for t in history], ["Hello?", "Hello", "I am busy.", "One minute please", "Fine."])

    async def test_noise_does_not_disturb_the_reply(self):
        release = asyncio.Event()

        async def slow(**kwargs):
            await release.wait()
            return fake_stream("I am here.")

        main.client.chat.completions_v2.side_effect = slow
        await self.start()
        await self.say("Hello")
        self.assertEqual((await self.until("transcript"))["text"], "Hello")
        await self.say("", heard=0)
        self.assertEqual((await self.until("transcript"))["text"], "")
        release.set()
        self.assertEqual((await self.until("state"))["history"][-1]["content"], "I am here.")

    async def test_pending_decisions_do_not_block_next_turn_and_apply_in_order(self):
        release = asyncio.Event()
        second_finished = asyncio.Event()

        async def decide(**params):
            if not params["state"]["earlier"]:
                await release.wait()
                return decision("listens")
            second_finished.set()
            return decision("generic")

        self.judge.side_effect = decide
        await self.start(trust=97)
        await self.event("ready")
        await self.turn()
        await self.turn()
        await asyncio.wait_for(second_finished.wait(), 2)
        self.assertTrue(self.outgoing.empty())
        release.set()
        first = await self.event("trust")
        second = await self.event("trust")
        self.assertEqual((first["value"], first["delta"]), (100, 3))
        self.assertEqual((second["value"], second["delta"]), (95, -5))

    async def test_low_trust_hangup_after_buyer_audio(self):
        self.judge.return_value = decision("pressure")
        await self.start()
        await self.event("ready")
        for value in (25, 10):
            await self.turn()
            self.assertEqual((await self.event("trust"))["value"], value)
        await self.event("hangup")
        await asyncio.wait_for(self.call, 2)

    async def test_drop_below_zero_is_clamped(self):
        self.judge.return_value = decision("pressure")
        await self.start(trust=8)
        await self.event("ready")
        await self.turn()
        result = await self.event("trust")
        self.assertEqual((result["value"], result["delta"]), (0, -8))
        await self.event("hangup")
        await asyncio.wait_for(self.call, 2)

    async def test_failed_and_unknown_decisions_preserve_trust(self):
        self.judge.side_effect = [RuntimeError("private details"), decision("unknown"), decision("relevant")]
        await self.start()
        await self.event("ready")
        for expected in (40, 40, 45):
            await self.turn()
            result = await self.event("trust")
            self.assertEqual(result["value"], expected)
            self.assertNotIn("private details", result["reason"])

    async def test_call_ends_at_its_longest_length(self):
        with patch.object(main, "MAX_TURNS", 3):
            await self.start()
            await self.event("ready")
            await self.turn()
            await self.event("limit")
            await asyncio.wait_for(self.call, 2)

    async def test_disconnect_cancels_judgment(self):
        cancelled = asyncio.Event()

        async def stalled(**params):
            try:
                await asyncio.Event().wait()
            finally:
                cancelled.set()

        self.judge.side_effect = stalled
        await self.start()
        await self.event("ready")
        await self.turn()
        await self.incoming.put({"type": "websocket.disconnect"})
        await asyncio.wait_for(self.call, 2)
        self.assertTrue(cancelled.is_set())
        self.assertTrue(self.outgoing.empty())

    async def test_invalid_starting_trust(self):
        await self.start(trust=101)
        await self.event("error")
        self.judge.assert_not_awaited()

    async def test_stalled_prism_retries_once_and_keeps_trust(self):
        async def stalled(**kwargs):
            await asyncio.Event().wait()

        self.judge.side_effect = stalled
        with patch.object(reliability, "TRUST_SECONDS", 0.02):
            await self.start(trust=48)
            await self.event("ready")
            await self.turn()
            result = await self.event("trust")
        self.assertEqual((result["value"], result["delta"]), (48, 0))
        self.assertEqual(self.judge.await_count, 2)
        self.assertEqual(self.judge.await_args.kwargs["request_options"]["max_retries"], 0)

    async def test_failed_reply_does_not_duplicate_history_or_trust(self):
        chat = main.client.chat.completions_v2
        chat.side_effect = [TimeoutError(), TimeoutError(), fake_stream("Hello.")]
        await self.start()
        await self.event("ready")
        await self.incoming.put({"bytes": bytes(32000)})
        await self.incoming.put({"text": '{"type":"user_done"}'})
        await self.event("transcript")
        self.assertIn("timed out", (await self.event("error"))["message"])
        await self.turn()
        self.assertEqual((await self.event("trust"))["value"], 50)
        roles = [turn["role"] for turn in chat.await_args.kwargs["messages"]]
        self.assertEqual(roles, ["system", "assistant", "user"])
        self.assertEqual(chat.await_count, 3)

    async def test_bad_history_is_rejected(self):
        await self.start(history=[{"role": "system", "content": "Untrusted"}])
        self.assertIn("History", (await self.event("error"))["message"])
        self.judge.assert_not_awaited()

    async def test_opening_failure_returns_safe_error(self):
        tts = main.client.text_to_speech.convert
        tts.side_effect = ConnectionError("private details")
        await self.start(history=None)
        await self.event("ready")
        await self.event("buyer_text")
        error = await self.event("error")
        self.assertIn("reconnect", error["message"])
        self.assertNotIn("private", error["message"])
        await self.call
        self.assertLessEqual(tts.await_count, 4)


if __name__ == "__main__":
    unittest.main()
