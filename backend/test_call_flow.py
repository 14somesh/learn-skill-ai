"""Checks the whole call flow WITHOUT using any Sarvam credits.
Sarvam is replaced by fake answers, so no request leaves your laptop.
Run from backend/ with the virtual environment active:  python test_call_flow.py
"""
import base64
import json
import os
import types

os.environ.setdefault("SARVAM_API_KEY", "fake-key-for-test")
import main  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

calls = []


class Obj(types.SimpleNamespace):
    pass


async def fake_tts(**k):
    calls.append("tts")
    return Obj(audios=[base64.b64encode(b"RIFF....fake").decode()])


async def fake_stt(**k):
    calls.append("stt")
    return Obj(transcript="Namaste sir, main TableTap se bol raha hoon.")


async def fake_chat(**k):
    calls.append("chat")
    return Obj(choices=[Obj(message=Obj(content="Abhi busy hoon. Jaldi boliye, kya hai?"))])


main.client = Obj(
    text_to_speech=Obj(convert=fake_tts),
    speech_to_text=Obj(transcribe=fake_stt),
    chat=Obj(completions_v2=fake_chat),
)

c = TestClient(main.app)
assert c.get("/health").json()["ok"]

with c.websocket_connect("/ws") as ws:
    ws.send_json({"type": "start", "scenario": "tabletap_cold_call", "language": "hi-IN", "difficulty": "busy"})
    got = [ws.receive_json()["type"] for _ in range(5)]
    assert got == ["ready", "buyer_text", "buyer_audio", "buyer_audio", "state"], got
    ws.send_bytes(b"\x00\x01" * 16000)  # 1 second of fake audio
    ws.send_json({"type": "user_done"})
    got = [ws.receive_json()["type"] for _ in range(5)]
    assert got == ["transcript", "buyer_text", "buyer_audio", "buyer_audio", "state"], got
    ws.send_json({"type": "end"})

assert calls == ["tts", "tts", "stt", "chat", "tts", "tts"], calls
print("PASS: full call flow works. Sarvam credits used: 0")
