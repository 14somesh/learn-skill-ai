"""Offline turn-boundary and error tests for Saaras Realtime."""
import asyncio
import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi import WebSocketDisconnect

from fake_saaras import FakeSaaras
import reliability
from transcription import Spoken, transcribed_turns


AUDIO = {"bytes": bytes(9600)}
DONE = {"text": json.dumps({"type": "user_done"})}
END = {"text": json.dumps({"type": "end"})}


class TranscriptionTests(unittest.IsolatedAsyncioTestCase):
    async def run_turns(self, stt, messages, language="hi-IN", buyer=""):
        incoming = asyncio.Queue()
        for msg in messages:
            incoming.put_nowait(msg)
        ws = SimpleNamespace(receive=incoming.get, send_json=AsyncMock())
        client = SimpleNamespace(speech_to_text_realtime_streaming=stt)
        turns = []
        async with asyncio.timeout(3):
            with self.assertRaises(WebSocketDisconnect):
                async for turn in transcribed_turns(client, language, ws, lambda: buyer):
                    turns.append(turn)
        return turns, [call.args[0] for call in ws.send_json.await_args_list]

    async def test_languages_and_session_options(self):
        for language, text in [("hi-IN", "कल demo करें?"), ("mr-IN", "आज demo घेऊया?"), ("en-IN", "A demo?")]:
            with self.subTest(language=language):
                stt = FakeSaaras(final=text)
                turns, events = await self.run_turns(stt, [AUDIO, DONE, END], language)
                self.assertEqual(stt.sessions, [{
                    "language_code": language, "model": "saaras:v4", "mode": "codemix" if language == "en-IN" else "verbatim",
                    "endpointing": "manual", "encoding": "linear16", "sample_rate": "16000",
                    "stream_type": "fast",
                }])
                self.assertEqual(turns, [Spoken(text)])
                self.assertEqual(events, [])
                self.assertEqual(stt.closed, 1)

    async def test_short_audio_and_blank_final_do_not_trigger_buyer(self):
        stt = FakeSaaras(final=" ", partial="Maybe")
        turns, events = await self.run_turns(stt, [{"bytes": bytes(9598)}, DONE, AUDIO, DONE, END])
        self.assertEqual(stt.audio, [AUDIO["bytes"]])
        self.assertEqual(stt.closed, 1)
        self.assertEqual(turns, [Spoken(), Spoken()])  # every turn gets an answer

    async def test_buyers_own_voice_from_the_speaker_is_ignored(self):
        over = {"text": json.dumps({"type": "turn", "over": True})}
        done = {"text": json.dumps({"type": "user_done", "heard": 1})}
        for final, expected in (("busy right now", ""), ("One minute, please", "One minute, please")):
            stt = FakeSaaras(final=final, partial=final)
            turns, events = await self.run_turns(stt, [over, AUDIO, done, END], buyer="I am busy right now.")
            self.assertEqual(turns, [Spoken(expected, over=True, heard=1)])
            self.assertEqual(bool(events), bool(expected))  # no live words either

    async def test_failed_stream_discards_its_tail_then_recovers(self):
        class FailOnce(FakeSaaras):
            async def send(self, raw):
                if len(self.sessions) == 1 and json.loads(raw)["event"] == "audio_input":
                    raise ConnectionError("private details")
                await super().send(raw)

        stt = FailOnce()
        turns, events = await self.run_turns(stt, [AUDIO, AUDIO, DONE, AUDIO, DONE, END])
        self.assertEqual(turns, [Spoken(), Spoken(stt.final)])
        self.assertEqual([e["type"] for e in events], ["error"])
        self.assertNotIn("private details", events[0]["message"])
        self.assertEqual(stt.closed, 2)

    async def test_provider_error_does_not_commit_partial_text(self):
        class RejectAudio(FakeSaaras):
            async def send(self, raw):
                await super().send(raw)
                if json.loads(raw)["event"] == "audio_input":
                    self.emit("error", code="invalid_audio", is_fatal=True, message="private details")

        stt = RejectAudio(partial="Hello")
        turns, events = await self.run_turns(stt, [AUDIO, DONE, END])
        self.assertEqual(turns, [Spoken()])
        self.assertEqual(events[-1]["type"], "error")
        self.assertNotIn("private details", events[-1]["message"])
        self.assertEqual(stt.closed, 1)

    async def test_mid_turn_disconnect_closes_session(self):
        for stop in (END, {"type": "websocket.disconnect"}):
            stt = FakeSaaras()
            turns, events = await self.run_turns(stt, [AUDIO, stop])
            self.assertEqual((turns, events), ([], []))
            self.assertEqual(stt.closed, 1)

    async def test_stalled_start_reconnects_before_sending_audio(self):
        class SlowStart(FakeSaaras):
            async def send(self, raw):
                if len(self.sessions) == 1:
                    await asyncio.Event().wait()
                await super().send(raw)

        stt = SlowStart()
        with patch.object(reliability, "STT_SECONDS", 0.05):
            turns, _ = await self.run_turns(stt, [AUDIO, DONE, END])
        self.assertEqual(turns, [Spoken(stt.final)])
        self.assertEqual(stt.closed, 2)
        self.assertEqual(stt.audio, [AUDIO["bytes"]])

    async def test_missing_session_end_times_out_without_replaying_audio(self):
        class MissingEnd(FakeSaaras):
            async def send(self, raw):
                if json.loads(raw)["event"] != "end":
                    await super().send(raw)

        stt = MissingEnd()
        with patch.object(reliability, "STT_SECONDS", 0.05):
            turns, events = await self.run_turns(stt, [AUDIO, DONE, END])
        self.assertEqual(turns, [Spoken()])
        self.assertIn("timed out", events[0]["message"])
        self.assertEqual(stt.closed, 1)

    async def test_bad_control_frame_does_not_break_the_next_turn(self):
        stt = FakeSaaras()
        turns, events = await self.run_turns(stt, [{"text": "{"}, AUDIO, DONE, END])
        self.assertEqual(turns, [Spoken(stt.final)])
        self.assertEqual([e["type"] for e in events], ["error"])


if __name__ == "__main__":
    unittest.main()
