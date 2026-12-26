"""Backend for the AI sales-call practice app.

Today's version: one live turn.
The browser streams mic audio and says when the user stopped talking.
We transcribe it (Saaras), the buyer replies (Sarvam 105B), and the
reply is spoken back sentence by sentence (Bulbul).

Next (Sunday): swap the batch transcription for Saaras streaming,
stream the buyer's reply, and add the Prism judge. The messages to
and from the browser stay the same.
"""
import asyncio
import base64
import io
import json
import os
import re
import wave
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from sarvamai import AsyncSarvamAI

if __package__:
    from .reports import Report, ReportRequest, generate_report
else:
    from reports import Report, ReportRequest, generate_report

load_dotenv()

API_KEY = os.getenv("SARVAM_API_KEY")
BUYER_MODEL = os.getenv("BUYER_MODEL", "sarvam-105b")
SAMPLE_RATE = 16000  # the browser sends 16 kHz, 16-bit, mono PCM

client = AsyncSarvamAI(api_subscription_key=API_KEY) if API_KEY else None

def load_scenarios(directory: Path) -> dict[str, dict]:
    scenarios = {}
    for path in sorted(directory.glob("*.json")):
        scenario = json.loads(path.read_text(encoding="utf-8"))
        scenario_id = scenario.get("id") or path.stem
        if scenario_id in scenarios:
            raise ValueError(f"Duplicate scenario ID: {scenario_id}")
        scenarios[scenario_id] = scenario
    return scenarios


SCENARIOS = load_scenarios(Path(__file__).parent / "scenarios")
LANGUAGE_NAMES = {"hi-IN": "Hindi", "mr-IN": "Marathi", "en-IN": "English"}

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.get("/health")
async def health():
    return {"ok": True, "key_set": bool(API_KEY), "scenarios": list(SCENARIOS)}


@app.get("/scenarios")
async def list_scenarios():
    # Explicitly select public fields so new coaching data stays private.
    return [
        {
            "id": scenario_id,
            "title": s["title"],
            "product": {k: s["product"][k] for k in ("name", "what_it_does", "price")},
            "rep_goal": s["rep_goal"],
            "buyer": {k: s["buyer"][k] for k in ("name", "role", "situation")},
            "languages": [lang for lang in s["voices"] if lang in s["opening_line"]],
        }
        for scenario_id, s in SCENARIOS.items()
    ]


@app.post("/report")
async def report(request: ReportRequest) -> Report:
    scenario = SCENARIOS.get(request.scenario)
    if scenario is None:
        raise HTTPException(404, "Unknown scenario.")
    if request.language not in scenario["voices"] or request.language not in scenario["opening_line"]:
        raise HTTPException(422, "Unsupported scenario language.")
    if request.difficulty not in scenario["difficulty"]:
        raise HTTPException(422, "Unsupported scenario difficulty.")
    if client is None:
        raise HTTPException(503, "Report generation is not configured.")
    return await generate_report(client, request, scenario)


@app.websocket("/ws-ping")
async def ws_ping(ws: WebSocket):
    """Hosting test. Uses no Sarvam credits: sends the seconds connected every 10 s
    until the host closes the connection."""
    await ws.accept()
    seconds = 0
    try:
        while True:
            await ws.send_json({"type": "ping", "seconds": seconds})
            await asyncio.sleep(10)
            seconds += 10
    except Exception:
        pass


def buyer_prompt(s: dict, language: str, difficulty: str) -> str:
    lang = LANGUAGE_NAMES.get(language, "English")
    b = s["buyer"]
    return f"""You are {b['name']}, {b['role']}. A salesperson has just phoned you.
Situation: {b['situation']}
Personality: {b['personality']}
Difficulty: {s['difficulty'].get(difficulty, s['difficulty']['busy'])}

They are selling {s['product']['name']}: {s['product']['what_it_does']}, {s['product']['price']}.

Your hidden facts (never volunteer these; reveal one only when the caller asks a relevant, specific question):
- """ + "\n- ".join(s["hidden_facts"]) + f"""

Objections to raise naturally during the call:
- """ + "\n- ".join(s["objections"]) + f"""

Rules:
- Speak only in {lang}, the way people really talk on the phone. Mixing in common English words is fine.
- Write {lang} in its own script (Devanagari for Hindi and Marathi).
- Reply with only the words you say out loud: 1 to 3 short sentences. No lists, no stage directions, no emojis.
- Never help the caller sell. React like a real busy owner.
- If the caller is pushy, rude or vague several times, say a short goodbye and end your reply with [HANGUP].
- Only agree to: {s['win_condition']} if the caller has earned it."""


def pcm_to_wav(pcm: bytes) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SAMPLE_RATE)
        w.writeframes(pcm)
    return buf.getvalue()


def split_sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.!?।])\s+", text.strip())
    return [p for p in parts if p.strip()]


async def speak(text: str, language: str, voice: str) -> list[str]:
    """Returns base64 WAV clips for one sentence."""
    res = await client.text_to_speech.convert(
        text=text, language_code=language, model="bulbul:v4-flash", speaker=voice
    )
    return list(res.audios)


async def send_buyer(ws: WebSocket, text: str, language: str, voice: str):
    await ws.send_json({"type": "buyer_text", "text": text})
    # Start all sentences at once, but send them in order, so the first one plays quickly.
    tasks = [asyncio.create_task(speak(s, language, voice)) for s in split_sentences(text)]
    for t in tasks:
        for clip in await t:
            await ws.send_json({"type": "buyer_audio", "format": "wav", "audio": clip})


@app.websocket("/ws")
async def call(ws: WebSocket):
    await ws.accept()
    if client is None:
        await ws.send_json({"type": "error", "message": "SARVAM_API_KEY is not set on the server"})
        await ws.close()
        return

    try:
        start = await ws.receive_json()
        if start.get("type") != "start" or start.get("scenario") not in SCENARIOS:
            await ws.send_json({"type": "error", "message": "First message must be start with a valid scenario"})
            await ws.close()
            return

        s = SCENARIOS[start["scenario"]]
        language = start.get("language", "hi-IN")
        difficulty = start.get("difficulty", "busy")
        voice = s["voices"][language]
        system = {"role": "system", "content": buyer_prompt(s, language, difficulty)}
        history = start.get("history") or []  # sent by the browser when reconnecting or retrying

        await ws.send_json({"type": "ready"})
        if not history:
            opening = s["opening_line"][language]
            history.append({"role": "assistant", "content": opening})
            await send_buyer(ws, opening, language, voice)
            await ws.send_json({"type": "state", "history": history})

        audio = bytearray()
        while True:
            msg = await ws.receive()
            if msg.get("type") == "websocket.disconnect":
                break
            if msg.get("bytes"):
                audio.extend(msg["bytes"])
                continue
            data = json.loads(msg.get("text") or "{}")

            if data.get("type") == "end":
                break

            if data.get("type") == "user_done":
                pcm, audio = bytes(audio), bytearray()
                if len(pcm) < SAMPLE_RATE * 2 * 0.3:  # under 0.3 s: ignore
                    continue
                try:
                    stt = await client.speech_to_text.transcribe(
                        file=("turn.wav", pcm_to_wav(pcm), "audio/wav"),
                        model="saaras:v4",
                        mode="transcribe",
                        language_code=language,
                    )
                    said = (stt.transcript or "").strip()
                    await ws.send_json({"type": "transcript", "final": True, "text": said})
                    if not said:
                        continue
                    history.append({"role": "user", "content": said})

                    chat = await client.chat.completions_v2(
                        model=BUYER_MODEL,
                        messages=[system, *history],
                        reasoning_effort="low",
                        temperature=0.7,
                    )
                    reply = (chat.choices[0].message.content or "").strip()
                    hangup = "[HANGUP]" in reply
                    reply = reply.replace("[HANGUP]", "").strip()
                    history.append({"role": "assistant", "content": reply})

                    await send_buyer(ws, reply, language, voice)
                    await ws.send_json({"type": "state", "history": history})
                    if hangup:
                        await ws.send_json({"type": "hangup"})
                        break
                except Exception as e:  # show the error in the browser instead of dying silently
                    await ws.send_json({"type": "error", "message": str(e)[:300]})
    except WebSocketDisconnect:
        pass
    finally:
        try:
            await ws.close()
        except Exception:
            pass
