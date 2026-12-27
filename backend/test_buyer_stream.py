"""Offline streaming, ordering and cleanup checks for buyer speech."""
import asyncio
import unittest
from types import SimpleNamespace as Obj
from unittest.mock import AsyncMock, patch

import reliability
from buyer_stream import BuyerVoice
from fake_buyer import chunk, fake_stream


class BuyerStreamTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.events = []
        self.chat = AsyncMock()
        self.tts = AsyncMock(return_value=Obj(audios=["YQ=="]))
        self.ws = Obj(send_json=AsyncMock(side_effect=self.events.append))
        self.client = Obj(chat=Obj(completions_v2=self.chat), text_to_speech=Obj(convert=self.tts))

    async def reply(self, stream, language="hi-IN"):
        self.chat.return_value = stream
        buyer = BuyerVoice(self.client, self.ws, language, "test_voice")
        async with asyncio.timeout(3):
            return await buyer.reply("sarvam-105b", [{"role": "user", "content": "Hello"}])

    async def test_first_audio_precedes_rest_of_chat(self):
        audio_sent = asyncio.Event()

        def record(event):
            self.events.append(event)
            if event["type"] == "buyer_audio":
                audio_sent.set()

        async def stream():
            yield chunk("हाँ, ")
            yield chunk("बोलिए।")
            await audio_sent.wait()
            yield chunk(" क्या बात है?")
            yield chunk(finish="stop")

        self.ws.send_json.side_effect = record
        result = await self.reply(stream())
        self.assertEqual(result, ("हाँ, बोलिए। क्या बात है?", False))
        self.assertEqual([e["type"] for e in self.events], ["buyer_text", "buyer_audio"] * 2)
        self.assertEqual(self.events[0]["text"], "हाँ, बोलिए।")
        self.assertTrue(self.chat.await_args.kwargs["stream"])
        self.assertEqual(self.tts.await_args_list[0].kwargs, {
            "text": "हाँ, बोलिए।", "speaker": "test_voice", "language_code": "hi-IN",
            "model": "bulbul:v4-flash", "output_audio_codec": "wav",
            "request_options": {"max_retries": 0},
        })

    async def test_second_sentence_finishes_first_but_plays_second(self):
        second_ready = asyncio.Event()

        async def convert(**params):
            if params["text"] == "आता वेळ नाही.":
                await second_ready.wait()
                return Obj(audios=["YQ==", "Yg=="])
            second_ready.set()
            return Obj(audios=["Yw=="])

        self.tts.side_effect = convert
        text = "आता वेळ नाही. नंतर फोन करा!"
        self.assertEqual(await self.reply(fake_stream(text), "mr-IN"), (text, False))
        self.assertEqual([e["audio"] for e in self.events if "audio" in e], ["YQ==", "Yg==", "Yw=="])
        self.assertEqual(self.events[3]["text"], "नंतर फोन करा!")

    async def test_split_hangup_marker_decimal_and_unpunctuated_tail(self):
        stream = fake_stream("Is it 2.", "50?", " Goodbye [HA", "NG", "UP]")
        self.assertEqual(await self.reply(stream, "en-IN"), ("Is it 2.50? Goodbye", True))
        self.assertEqual([c.kwargs["text"] for c in self.tts.await_args_list], ["Is it 2.50?", "Goodbye"])
        self.assertEqual([e["text"] for e in self.events if "text" in e], ["Is it 2.50?", "Goodbye"])

    async def test_empty_or_truncated_stream_rejects_unfinished_text(self):
        for stream in (fake_stream(), fake_stream("Incomplete", finish="length"), fake_stream("Cut", finish=None)):
            with self.assertRaises(ExceptionGroup) as error:
                await self.reply(stream)
            self.assertIsInstance(error.exception.exceptions[0], ValueError)
        self.tts.assert_not_awaited()
        self.assertFalse(self.events)

    async def test_audio_failure_closes_pending_chat(self):
        closed = asyncio.Event()

        async def stream():
            try:
                yield chunk("One.")
                await asyncio.Event().wait()
            finally:
                closed.set()

        self.tts.side_effect = RuntimeError("provider failure")
        with self.assertRaises(ExceptionGroup) as error:
            await self.reply(stream())
        self.assertIsInstance(error.exception.exceptions[0], RuntimeError)
        self.assertTrue(closed.is_set())
        self.assertFalse(any(e["type"] == "buyer_audio" for e in self.events))

    async def test_stalled_chat_retries_before_any_sentence(self):
        async def stalled():
            yield chunk("Partial")
            await asyncio.Event().wait()

        self.chat.side_effect = [stalled(), fake_stream("Recovered.")]
        with patch.object(reliability, "CHAT_SECONDS", 0.05):
            result = await self.reply(None)
        self.assertEqual(result, ("Recovered.", False))
        self.assertEqual(self.chat.await_count, 2)
        self.assertEqual(self.chat.await_args.kwargs["request_options"]["max_retries"], 0)
        self.tts.assert_awaited_once()

    async def test_no_replay_after_speech_is_queued(self):
        async def interrupted():
            yield chunk("Hello.")
            await asyncio.sleep(0)
            raise ConnectionError("stream lost")

        with self.assertRaises(ExceptionGroup):
            await self.reply(interrupted())
        self.chat.assert_awaited_once()
        self.tts.assert_awaited_once()

    async def test_tts_retries_only_failed_sentence(self):
        self.tts.side_effect = [ConnectionError(), Obj(audios=["YQ=="])]
        await self.reply(fake_stream("Hello."))
        self.assertEqual(self.tts.await_count, 2)
        self.assertEqual([e["type"] for e in self.events], ["buyer_text", "buyer_audio"])
        self.chat.assert_awaited_once()

    async def test_voice_timeout_does_not_restart_chat(self):
        async def stalled(**kwargs):
            await asyncio.Event().wait()

        self.tts.side_effect = stalled
        with patch.object(reliability, "VOICE_SECONDS", 0.02):
            with self.assertRaises(ExceptionGroup) as caught:
                await self.reply(fake_stream("Hello."))
        self.assertIsNotNone(caught.exception.subgroup(TimeoutError))
        self.assertEqual(self.tts.await_count, 2)
        self.chat.assert_awaited_once()


if __name__ == "__main__":
    unittest.main()
