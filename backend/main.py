"""Backend for the AI sales-call practice app.

The browser streams mic audio and says when the user stopped talking.
Saaras transcribes it. Bulbul speaks each sentence as the buyer's
reply streams from Sarvam 105B.

Prism judges the rep's turns in the background. Only this connection
holds pending decisions. The browser supplies history and trust on resume.
"""
import asyncio
import hmac
import json
import os
import random
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, ValidationError
from sarvamai import AsyncSarvamAI

if __package__:
    from .buyer_stream import BuyerVoice
    from .reports import Report, ReportRequest, Turn, generate_report
    from .transcription import transcribed_turns
    from .trust import INITIAL_TRUST, CallTrust
else:
    from buyer_stream import BuyerVoice
    from reports import Report, ReportRequest, Turn, generate_report
    from transcription import transcribed_turns
    from trust import INITIAL_TRUST, CallTrust

load_dotenv()

API_KEY = os.getenv("SARVAM_API_KEY")
BUYER_MODEL = os.getenv("BUYER_MODEL", "sarvam-105b-conversations")
# Guards everything that spends Sarvam credits. On Vercel a missing code locks the app.
ACCESS_CODE = os.getenv("APP_ACCESS_CODE", "")
CODE_REQUIRED = bool(ACCESS_CODE or os.getenv("VERCEL"))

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

def allowed(code: str) -> bool:
    if not CODE_REQUIRED:
        return True
    return bool(ACCESS_CODE) and hmac.compare_digest(code.encode(), ACCESS_CODE.encode())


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
            "product": {k: s["product"][k] for k in ("name", "what_it_does", "how_it_helps", "price") if k in s["product"]},
            "rep_goal": s["rep_goal"],
            "buyer": {k: s["buyer"][k] for k in ("name", "role", "situation")},
            "languages": [lang for lang in s["voices"] if lang in s["opening_line"]],
        }
        for scenario_id, s in SCENARIOS.items()
    ]


@app.post("/report")
async def report(request: ReportRequest, x_access_code: str = Header("")) -> Report:
    if not allowed(x_access_code):
        raise HTTPException(401, "Wrong access code.")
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


def todays_buyer(s: dict, language: str, history: list[dict]) -> str:
    """The call's opening line says which variant this is, so it survives reconnects and retries."""
    first = history[0]["content"] if history else ""
    return next((v["today"] for v in s.get("variants", []) if v["opening_line"][language] == first), "")


def buyer_prompt(s: dict, language: str, difficulty: str, today: str = "") -> str:
    lang = LANGUAGE_NAMES.get(language, "English")
    b = s["buyer"]
    return f"""You are {b['name']}, {b['role']}. A salesperson has just phoned you.
Situation: {b['situation']}
Personality: {b['personality']}
Difficulty: {s['difficulty'].get(difficulty, s['difficulty']['busy'])}
On your mind today: {today or 'Nothing special.'}

You have never heard of the caller, their company or their product. You know only what they have said on this call. Never mention their product, its features or its price before they do.

Your hidden facts (never volunteer these; reveal one only when the caller asks a relevant, specific question):
- """ + "\n- ".join(s["hidden_facts"]) + f"""

Concerns you have. Raise them only after you know who is calling and why, one at a time:
- """ + "\n- ".join(s["objections"]) + f"""

Rules:
- Speak only in {lang}, the way people really talk on the phone. Mixing in common English words is fine.
- Write {lang} in its own script (Devanagari for Hindi and Marathi).
- Reply with only the words you say out loud: 1 to 3 short sentences. No lists, no stage directions, no emojis.
- Talk like a real person on a phone. Answer what the caller just said before anything else.
- Let your reaction follow what they say: warm up to a specific, useful answer; question a vague claim; say so when something does not fit your restaurant.
- If they only greet you, greet them back and ask who is speaking. Nothing more.
- If you did not understand them, ask them to say it again. Do not guess.
- If they ask how you work today or what you use now, answer honestly and briefly from your own situation.
- Never repeat a sentence you have already said.
- Never help the caller sell. React like a real owner in the mood given under Difficulty.
- Only if the caller has said why they called and is then repeatedly pushy or rude, say a short goodbye and end your reply with [HANGUP]. Never hang up over greetings or words you could not understand.
- Only agree to: {s['win_condition']} if the caller has earned it."""


class CallStart(BaseModel):
    type: Literal["start"]
    code: str = ""
    scenario: str
    language: str = "hi-IN"
    difficulty: str = "busy"
    history: list[Turn] | None = None
    trust: int = Field(default=INITIAL_TRUST, ge=0, le=100, strict=True)


@app.websocket("/ws")
async def call(ws: WebSocket):
    await ws.accept()
    if client is None:
        await ws.send_json({"type": "error", "message": "SARVAM_API_KEY is not set on the server"})
        await ws.close()
        return

    trust = None
    try:
        try:
            async with asyncio.timeout(15):
                start = CallStart.model_validate(await ws.receive_json())
        except TimeoutError:
            await ws.send_json({"type": "error", "message": "Call start timed out. Please reconnect."})
            return
        except ValidationError as exc:
            field = exc.errors(include_input=False)[0]["loc"]
            message = {
                "trust": "Trust must be an integer from 0 to 100.",
                "history": "History must contain user or assistant turns with nonempty text.",
            }.get(field[0] if field else None, "Send a start message with a valid scenario.")
            await ws.send_json({"type": "error", "message": message})
            return
        except (ValueError, KeyError, TypeError):
            await ws.send_json({"type": "error", "message": "The first message must be JSON of type start."})
            return

        if not allowed(start.code):
            await ws.send_json({"type": "error", "message": "Wrong access code."})
            return

        s = SCENARIOS.get(start.scenario)
        language, difficulty = start.language, start.difficulty
        if s is None:
            await ws.send_json({"type": "error", "message": "Unknown scenario. Choose one from /scenarios."})
            return
        if language not in s["voices"] or language not in s["opening_line"]:
            await ws.send_json({"type": "error", "message": "Unsupported language for this scenario."})
            return
        if difficulty not in s["difficulty"]:
            await ws.send_json({"type": "error", "message": "Unsupported difficulty for this scenario."})
            return
        trust = CallTrust(start.trust)
        buyer = BuyerVoice(client, ws, language, s["voices"][language])
        history = [turn.model_dump() for turn in start.history or []]

        await ws.send_json({"type": "ready"})
        if not history:  # the browser sends [] on a new call
            opening = random.choice(s.get("variants") or [s])["opening_line"][language]
            history.append({"role": "assistant", "content": opening})
            try:
                await buyer.opening(opening)
            except Exception:
                await ws.send_json({"type": "error", "message": "Buyer audio unavailable. Please reconnect."})
                return
            await ws.send_json({"type": "state", "history": history})

        system = {"role": "system", "content": buyer_prompt(s, language, difficulty, todays_buyer(s, language, history))}
        async for said in transcribed_turns(client, language, ws, trust):
            history.append({"role": "user", "content": said})
            trust.submit(client, history)
            try:
                reply, hangup = await buyer.reply(BUYER_MODEL, [system, *history])
            except Exception as exc:
                # Keep retries aligned with the last state sent to the browser.
                history.pop()
                await trust.discard_last()
                timed_out = isinstance(exc, TimeoutError) or (
                    isinstance(exc, ExceptionGroup) and exc.subgroup(TimeoutError) is not None
                )
                cause = "timed out" if timed_out else "was interrupted"
                await ws.send_json({"type": "error", "message": f"Buyer reply {cause}. Please repeat your turn."})
            else:
                history.append({"role": "assistant", "content": reply})
                await ws.send_json({"type": "state", "history": history})
                if hangup:
                    await ws.send_json({"type": "hangup"})
                    break
    except WebSocketDisconnect:
        pass
    finally:
        if trust is not None:
            await trust.close()
        try:
            await ws.close()
        except Exception:
            pass
