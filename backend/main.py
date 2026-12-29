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
import re
from pathlib import Path
from typing import Literal

import httpx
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
# One code, or several separated by commas: give each person their own, and drop one to lock them out.
ACCESS_CODE = os.getenv("APP_ACCESS_CODE", "")
CODE_REQUIRED = bool(ACCESS_CODE or os.getenv("VERCEL"))

# httpx drops idle connections after 5 s, less than one turn of talking; reconnecting delays every reply
http = httpx.AsyncClient(timeout=60, follow_redirects=True, limits=httpx.Limits(keepalive_expiry=120))
client = AsyncSarvamAI(api_subscription_key=API_KEY, httpx_client=http) if API_KEY else None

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
    codes = [c.strip().encode() for c in ACCESS_CODE.split(",") if c.strip()]
    return any([hmac.compare_digest(code.strip().encode(), c) for c in codes])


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


def todays_buyer(s: dict, language: str, history: list[dict]) -> dict | None:
    """The call's opening line says which variant this is, so it survives reconnects and retries."""
    first = history[0]["content"] if history else ""
    return next((v for v in s.get("variants", []) if v["opening_line"][language] == first), None)


# Hindi, Marathi and English question words. Hindi and Marathi transcripts carry no question mark.
QUESTION = re.compile(
    r"\?|(?<!\S)(?:क्या|कैसे|कैसा|कैसी|कितन\S*|कौन\S*|कहाँ|कहां|क्यों|कब|किस\S*|बताइए|बताएं|बताएँ|"
    r"काय|कसे|कसं|कसा|कशी|किती|कोण\S*|कुठे|का|केव्हा|कधी|सांगा|"
    r"what|how|which|who|where|why|when|do|does|did|is|are|tell)(?!\S)", re.IGNORECASE)


# Asking about a problem, not being polite: "no problem" and "sorry to trouble you" don't count
PROBLEM = re.compile(
    r"(?<!no )problem|difficult|challenge|issue|trouble(?! you)|goe?s? wrong|दिक्कत|समस्या|परेशानी|मुश्किल|तकलीफ|अडचण|त्रास(?!\s*दे)",
    re.IGNORECASE)
HOW_THEY_WORK = re.compile(
    r"(?<!\S)(?:how|what|which|कैसे|कैसा|कैसी|क्या|कौन\S*|कसे|कसं|कसा|कशी|काय|कोणत\S*)(?!\S).*"
    r"(?:use|manage|handle|track|orders|bills|stock|attendance|fees|records|"
    r"रखते|रखती|इस्तेमाल|चलाते|चलाती|बनाते|बनाती|संभाल|सँभाल|ठेवत|वापर|चालव|सांभाळ|बनव)",
    re.IGNORECASE)


def unlocked(item: dict, said: str) -> bool:
    """True once the caller has used one of the words that make this relevant."""
    def pattern(word: str) -> str:
        # Short English words must match whole, or "app" would match "appointment"
        end = r"(?:s|es|d|ed|ing)?(?![a-z])" if word.isascii() and len(word) <= 4 else ""
        return rf"(?<![\w\u0900-\u097f]){re.escape(word)}{end}"

    return any(re.search(pattern(word), said, re.IGNORECASE) for word in item["when"])


def buyer_prompt(s: dict, language: str, difficulty: str, history: list[dict]) -> str:
    """What the buyer knows at this point in the call.

    A model told "do not mention X" still mentions X. So anything the caller has not touched
    on yet is left out, and the buyer cannot bring it up."""
    lang = LANGUAGE_NAMES.get(language, "English")
    b = s["buyer"]
    turns = [turn["content"] for turn in history if turn["role"] == "user"]
    said, latest = " . ".join(turns), turns[-1] if turns else ""

    if "knows" in b and not unlocked(b["knows"], said):
        said = latest = ""  # until they say what this is about, nothing else they say can be connected to it

    known = []
    if HOW_THEY_WORK.search(said) or PROBLEM.search(said):
        known.append(f"How you work today, which never changes during the call: {s['today_setup']}")
    if "knows" in b and unlocked(b["knows"], said):
        known.append(b["knows"]["say"])
    today = todays_buyer(s, language, history)
    if today and unlocked(today, said):
        known.append(f"On your mind today: {today['today']}")
    doubts = [item["say"] for item in s["objections"] if unlocked(item, said)]
    if doubts:
        known.append("Doubts you may raise, one at a time, only when they fit what the caller just said:\n- " + "\n- ".join(doubts))
    if QUESTION.search(latest):
        facts = [f["say"] for f in s["hidden_facts"] if unlocked(f, latest) or PROBLEM.search(latest)]
        if facts:
            known.append("If the caller's question is about one of these, tell them that one and no other:\n- " + "\n- ".join(facts))

    return f"""You are {b['name']}, a {b['gender']}. {b['role']}. Your phone rang, you said hello, and you do not know who is calling.
Personality: {b['personality']}
Mood: {s['difficulty'].get(difficulty, s['difficulty']['busy'])}

You know nothing about why they are calling except what they have said on this call. You have no idea what they sell until they tell you.
""" + "".join(f"\n{item}\n" for item in known) + f"""
Rules:
- Answer what the caller just said, and only that. Never bring up a product, a price, a problem, an offer or a topic they have not mentioned. Never guess what they want.
- If they have not said who they are, ask who is speaking. If they have but not why they called, ask what it is about. Once they have told you, remember it and never ask again.
- If they only greet you, greet them back and ask who is speaking. Nothing more.
- Only if their words truly make no sense, say you did not catch it and ask them to repeat. A clear sentence always gets a real answer, even a short or annoyed one.
- Speak only in {lang}, the way people really talk on the phone, with the grammar a {b['gender']} uses for themselves. Mixing in common English words is fine.
- Write {lang} in its own script (Devanagari for Hindi and Marathi).
- Reply with only the words you say out loud: usually one short sentence, never more than two. No lists, no stage directions, no emojis.
- Let your reaction follow what they say: warm up to a specific, useful answer; question a vague claim; say so when something does not fit you.
- Never repeat a sentence or an excuse you have already given, such as being busy. Do not describe your mood.
- Write numbers as digits, such as 120. Keep every number, amount and time exactly as the caller said it.
- If they ask about your work, answer honestly and briefly. If you were not told a detail here, say you do not know it offhand.
- Never help the caller sell and never suggest a next step. If they propose one, agree only if they have convinced you it helps you, and repeat the day and time they said. If they gave no time, never talk as if they had.
- Only if the caller has said why they called and is then repeatedly pushy or rude, say a short goodbye and end your reply with [HANGUP]. Never hang up over greetings or words you could not understand."""


MAX_TURNS = 80  # both sides together; stops a forgotten call from using up credits


class CallStart(BaseModel):
    type: Literal["start"]
    code: str = ""
    scenario: str
    language: str = "hi-IN"
    difficulty: str = "busy"
    history: list[Turn] | None = Field(default=None, max_length=MAX_TURNS)
    trust: int = Field(default=INITIAL_TRUST, ge=0, le=100, strict=True)


HEARTBEAT_SECONDS = 3


async def heartbeat(ws: WebSocket) -> None:
    """Lets the browser tell a slow reply from a dead connection."""
    try:
        while True:
            await asyncio.sleep(HEARTBEAT_SECONDS)
            await ws.send_json({"type": "ping"})
    except Exception:  # the socket has closed; the call itself handles that
        pass


@app.websocket("/ws")
async def call(ws: WebSocket):
    await ws.accept()
    if client is None:
        await ws.send_json({"type": "error", "message": "SARVAM_API_KEY is not set on the server"})
        await ws.close()
        return

    trust = listening = replying = None
    beat = asyncio.create_task(heartbeat(ws))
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

        def buyer_said() -> str:
            last = next((t["content"] for t in reversed(history) if t["role"] == "assistant"), "")
            return " ".join([last, *buyer.sentences])

        async def answer() -> bool:
            """The buyer's reply to the last turn. True if it ends the call."""
            system = {"role": "system", "content": buyer_prompt(s, language, difficulty, history)}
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
                return False
            history.append({"role": "assistant", "content": reply})
            await ws.send_json({"type": "state", "history": history})
            if hangup or len(history) >= MAX_TURNS:
                await ws.send_json({"type": "hangup" if hangup else "limit"})
                return True
            return False

        # Listening never stops, so the caller can carry on or cut in while a reply is on its way.
        turns = transcribed_turns(client, language, ws, buyer_said)
        listening = asyncio.create_task(anext(turns))
        while True:
            waiting = {listening}
            if replying:
                waiting.add(replying)
            elif trust.pending:
                waiting.add(trust.pending[0])
            await asyncio.wait(waiting, return_when=asyncio.FIRST_COMPLETED)

            if replying:
                if replying.done():
                    ended, replying = replying.result(), None
                    if ended:
                        break
                    continue
            elif trust.pending and trust.pending[0].done():
                if await trust.publish(ws):
                    await ws.send_json({"type": "hangup"})
                    break
                continue

            turn = listening.result()
            listening = asyncio.create_task(anext(turns))
            said = turn.text
            if said:
                cut_off = replying is not None
                if replying:
                    replying.cancel()
                    await asyncio.gather(replying, return_exceptions=True)
                    replying = None
                    if history[-1]["role"] == "user":
                        history.append({"role": "assistant", "content": ""})
                # The buyer must remember only what the caller heard. The first hello always counts.
                if (cut_off or (turn.heard is not None and buyer.sentences)) and len(history) > 1:
                    heard = buyer.sentences[:turn.heard]
                    history.pop()
                    if heard:
                        history.append({"role": "assistant", "content": " ".join(heard)})
                    else:  # they paused and went on: it is all one turn
                        said = f"{history.pop()['content']} {said}"
                        if trust.pending:
                            await trust.discard_last()
            await ws.send_json({"type": "transcript", "final": True, "text": said})
            if said:
                history.append({"role": "user", "content": said})
                trust.submit(client, history)
                replying = asyncio.create_task(answer())
    except WebSocketDisconnect:
        pass
    finally:
        tasks = [task for task in (beat, listening, replying) if task]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        if trust is not None:
            await trust.close()
        try:
            await ws.close()
        except Exception:
            pass
