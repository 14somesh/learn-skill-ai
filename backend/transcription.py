"""One manual Saaras Realtime utterance per browser turn."""
import asyncio
import base64
import json
from collections.abc import AsyncIterator, Callable
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import dataclass

from fastapi import WebSocket, WebSocketDisconnect
from sarvamai import AsyncSarvamAI, RealtimeAudioInput, RealtimeEnd, RealtimeSpeechEnd, RealtimeSpeechStart

if __package__:
    from . import reliability
else:
    import reliability

SAMPLE_RATE = 16000
MIN_BYTES = SAMPLE_RATE * 2 * 300 // 1000


@dataclass
class Spoken:
    """One turn from the browser."""
    text: str = ""  # empty when there were no words, such as a cough or a door
    over: bool = False  # it started while the buyer was talking
    heard: int | None = None  # sentences of the buyer's last reply that were played; None means all


def words(text: str) -> list[str]:
    return "".join(" " if ch in ".,?!।;:-" else ch for ch in text.casefold()).split()


def is_echo(text: str, buyer: str) -> bool:
    """The microphone picked up the buyer's own voice from the speaker."""
    said, theirs = words(text), set(words(buyer))
    return bool(said) and sum(word in theirs for word in said) >= 0.75 * len(said)


async def audio_chunks(ws: WebSocket, turn: Spoken) -> AsyncIterator[bytes]:
    """Keep the 300 ms noise filter, then forward PCM without accumulating the turn."""
    prefix = bytearray()
    streaming = False
    while True:
        msg = await ws.receive()
        if msg.get("type") == "websocket.disconnect":
            raise WebSocketDisconnect()
        if msg.get("bytes"):
            chunk = msg["bytes"]
            if not streaming:
                prefix.extend(chunk)
                if len(prefix) < MIN_BYTES:
                    continue
                chunk = bytes(prefix)
                prefix.clear()
                streaming = True
            yield chunk
            continue
        if msg.get("bytes") is not None:
            continue
        try:
            control = json.loads(msg.get("text") or "{}")
        except json.JSONDecodeError:
            control = None
        kind = control.get("type") if isinstance(control, dict) else None
        if kind == "end":
            raise WebSocketDisconnect()
        if kind == "turn":
            turn.over = control.get("over") is True
            continue
        if kind == "user_done":
            heard = control.get("heard")
            turn.heard = heard if type(heard) is int and heard >= 0 else None
            return
        await ws.send_json({"type": "error", "message": "Send PCM audio, user_done or end."})


async def read_events(stream, ws: WebSocket, echo: Callable[[str], bool]) -> str:
    finals: dict[int, str] = {}  # one per utterance; a turn can have several
    while True:
        event = await stream.recv()
        if event.event == "transcript.partial" and event.text.strip():
            if echo(event.text):
                continue
            await ws.send_json({"type": "transcript", "final": False, "text": event.text})
        elif event.event == "transcript.final":
            finals[event.utterance_idx] = event.text.strip()
        elif event.event == "error":
            raise RuntimeError("Saaras rejected the audio stream")
        elif event.event == "session.end":
            return " ".join(text for _, text in sorted(finals.items()) if text)


@asynccontextmanager
async def started_stream(client: AsyncSarvamAI, language: str):
    async with client.speech_to_text_realtime_streaming.connect(
        model="saaras:v4", language_code=language,
        # Other modes rewrite "चार बजे बीस मिनट का demo" as "4:20 का demo"
        mode="codemix" if language == "en-IN" else "verbatim",
        endpointing="manual", stream_type="fast", encoding="linear16", sample_rate=str(SAMPLE_RATE),
        # No keyterms: they make the model hear "TableTap" or "demo" in noise, and the buyer then answers it
    ) as stream:
        await stream.send_realtime_speech_start(RealtimeSpeechStart())
        yield stream


async def stream_turn(client: AsyncSarvamAI, language: str, ws: WebSocket,
                      first: bytes, chunks: AsyncIterator[bytes], echo: Callable[[str], bool]) -> str:
    async with AsyncExitStack() as stack:
        # Reconnect only before sending PCM. A mid-turn restart would lose words.
        stream = await reliability.run_with_retry(
            lambda: stack.enter_async_context(started_stream(client, language)),
            reliability.STT_SECONDS,
        )
        reader = asyncio.create_task(read_events(stream, ws, echo))
        try:
            chunk = first
            while chunk:
                if reader.done():
                    reader.result()
                    raise RuntimeError("Saaras ended before user_done")
                audio = RealtimeAudioInput(audio=base64.b64encode(chunk).decode("ascii"))
                async with asyncio.timeout(reliability.STT_SECONDS):
                    await stream.send_realtime_audio_input(audio)
                chunk = await anext(chunks, b"")
            async with asyncio.timeout(reliability.STT_SECONDS):
                await stream.send_realtime_speech_end(RealtimeSpeechEnd())
                await stream.send_realtime_end(RealtimeEnd())
                return await reader
        finally:
            reader.cancel()
            await asyncio.gather(reader, return_exceptions=True)


async def transcribed_turns(client: AsyncSarvamAI, language: str, ws: WebSocket,
                            buyer_said: Callable[[], str] = lambda: "") -> AsyncIterator[Spoken]:
    """Every turn the browser sends, including those with no words in them."""
    while True:
        turn = Spoken()

        def echo(text: str) -> bool:
            return turn.over and is_echo(text, buyer_said())

        chunks = audio_chunks(ws, turn)
        first = await anext(chunks, None)
        if first is not None:
            try:
                text = await stream_turn(client, language, ws, first, chunks, echo)
                turn.text = "" if echo(text) else text
            except WebSocketDisconnect:
                raise
            except Exception as exc:
                # Discard the failed turn through user_done so its tail cannot start another turn.
                async for _ in chunks:
                    pass
                message = "Transcription timed out." if isinstance(exc, TimeoutError) else "Could not transcribe your speech."
                await ws.send_json({"type": "error", "message": f"{message} Please repeat."})
        yield turn
