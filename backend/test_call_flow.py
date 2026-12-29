"""Checks the whole call flow WITHOUT using any Sarvam credits.
Sarvam is replaced by fake answers, so no request leaves your laptop.
Run from backend/ with the virtual environment active:  python test_call_flow.py
"""
import base64
import json
import os
import types
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

os.environ.setdefault("SARVAM_API_KEY", "fake-key-for-test")
os.environ["PYTHON_DOTENV_DISABLED"] = "1"
import main  # noqa: E402
from fake_saaras import FakeSaaras  # noqa: E402
from fake_buyer import fake_stream  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

calls = []
judgments = []


class Obj(types.SimpleNamespace):
    pass


async def fake_tts(**k):
    assert k["model"] == "bulbul:v4-flash" and k["output_audio_codec"] == "wav"
    calls.append("tts")
    return Obj(audios=[base64.b64encode(b"RIFF....fake").decode()])


stt = FakeSaaras(final="नमस्ते सर, मैं TableTap से बोल रहा हूँ।", partial="नमस्ते सर")


async def fake_chat(**k):
    assert k["stream"] is True
    assert k["messages"][-1] == {"role": "user", "content": stt.final}
    calls.append("chat")
    return fake_stream("Abhi busy", " hoon.", " Jaldi boliye, kya hai?")


async def fake_decision(**k):
    judgments.append(k)
    assert k["model"] == "sarvam-prism"
    assert k["questions"]["trust"]["type"] == "choice"
    assert k["state"]["buyer_just_said"] and k["state"]["earlier"] == []
    assert k["state"]["rep_replied"] == stt.final
    return Obj(answers={"trust": Obj(choice="relevant")})


main.client = Obj(
    decisions=Obj(create=fake_decision),
    text_to_speech=Obj(convert=fake_tts),
    speech_to_text_realtime_streaming=stt,
    chat=Obj(completions_v2=fake_chat),
)

c = TestClient(main.app)
assert c.get("/health").json()["ok"]

response = c.get("/scenarios")
assert response.status_code == 200
catalog = {item["id"]: item for item in response.json()}
assert catalog.keys() == main.SCENARIOS.keys()
source = main.SCENARIOS["tabletap_cold_call"]
expected = {
    "id": "tabletap_cold_call",
    "title": source["title"],
    "product": {k: source["product"][k] for k in ("name", "what_it_does", "how_it_helps", "price") if k in source["product"]},
    "rep_goal": source["rep_goal"],
    "buyer": {k: source["buyer"][k] for k in ("name", "role", "situation")},
    "languages": ["hi-IN", "mr-IN", "en-IN"],
}
assert catalog["tabletap_cold_call"] == expected

with TemporaryDirectory(dir=Path(__file__).parent) as folder:
    extra = {
        **source,
        "id": "practice",
        "title": "Practice call",
        "product": {**source["product"], "internal_notes": "private"},
        "opening_line": {"mr-IN": "नमस्कार"},
    }
    directory = Path(folder)
    (directory / "another.json").write_text(json.dumps(extra), encoding="utf-8")
    (directory / "original.json").write_text(json.dumps(source), encoding="utf-8")
    with patch.object(main, "SCENARIOS", main.load_scenarios(directory)):
        assert c.get("/scenarios").json() == [
            {**expected, "id": "practice", "title": "Practice call", "languages": ["mr-IN"]},
            expected,
        ]
assert not calls
print("PASS: scenario discovery, languages and public fields")

# Clip counts below belong to the fixed opening line; variants are tested in test_access.py
main.SCENARIOS["tabletap_cold_call"].pop("variants", None)

with c.websocket_connect("/ws") as ws:
    ws.send_json({"type": "start", "scenario": "tabletap_cold_call", "language": "hi-IN", "difficulty": "busy"})
    got = [ws.receive_json()["type"] for _ in range(5)]
    assert got == ["ready", "buyer_text", "buyer_audio", "buyer_audio", "state"], got
    for _ in range(3):
        ws.send_bytes(b"\x00\x01" * 1600)
    assert ws.receive_json() == {"type": "transcript", "final": False, "text": stt.partial}
    assert not judgments
    assert calls == ["tts", "tts"]
    ws.send_bytes(b"\x02\x03" * 1600)
    assert ws.receive_json()["final"] is False
    ws.send_json({"type": "user_done"})
    assert ws.receive_json() == {"type": "transcript", "final": True, "text": stt.final}
    for n, sentence in enumerate(("Abhi busy hoon.", "Jaldi boliye, kya hai?"), 1):
        assert ws.receive_json() == {"type": "buyer_text", "text": sentence, "n": n}
        assert ws.receive_json()["type"] == "buyer_audio"
    state = ws.receive_json()
    assert state["type"] == "state" and state["history"][1] == {"role": "user", "content": stt.final}
    assert state["history"][2:] == [{"role": "assistant", "content": "Abhi busy hoon. Jaldi boliye, kya hai?"}]
    trust = ws.receive_json()
    assert trust["type"] == "trust" and trust["value"] == 45 and trust["delta"] == 5 and trust["reason"]
    ws.send_json({"type": "end"})

assert stt.audio == [b"\x00\x01" * 4800, b"\x02\x03" * 1600]
assert stt.events == ["speech_start", "audio_input", "audio_input", "speech_end", "end"]
assert stt.closed == 1
assert len(judgments) == 1
assert calls == ["tts", "tts", "chat", "tts", "tts"], calls
print("PASS: full call flow works. Sarvam credits used: 0")


async def goodbye(**kwargs):
    return fake_stream("Good", "bye. [HAN", "GUP]")


with patch.object(main.client.chat, "completions_v2", goodbye), c.websocket_connect("/ws") as ws:
    ws.send_json({
        "type": "start", "scenario": "tabletap_cold_call", "language": "en-IN", "difficulty": "busy",
        "history": [{"role": "assistant", "content": "Hello?"}],
    })
    assert ws.receive_json() == {"type": "ready"}
    ws.send_bytes(bytes(9600))
    ws.send_json({"type": "user_done"})
    assert ws.receive_json()["final"] is False
    assert ws.receive_json()["final"] is True
    assert ws.receive_json() == {"type": "buyer_text", "text": "Goodbye.", "n": 1}
    assert ws.receive_json()["type"] == "buyer_audio"
    state = ws.receive_json()
    assert state["type"] == "state" and state["history"][-1] == {"role": "assistant", "content": "Goodbye."}
    assert ws.receive_json() == {"type": "hangup"}
print("PASS: streamed goodbye audio and history precede hangup")

with patch.object(main, "HEARTBEAT_SECONDS", 0.01), c.websocket_connect("/ws") as ws:
    ws.send_json({
        "type": "start", "scenario": "tabletap_cold_call", "language": "en-IN", "difficulty": "busy",
        "history": [{"role": "assistant", "content": "Hello?"}],
    })
    while (message := ws.receive_json())["type"] != "ping":
        assert message == {"type": "ready"}
    ws.send_json({"type": "end"})
print("PASS: an idle call keeps sending pings")
