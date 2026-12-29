"""One manual Saaras Realtime utterance per browser turn."""
import asyncio
import base64
import json
from collections.abc import AsyncIterator, Sequence
from contextlib import AsyncExitStack, asynccontextmanager

from fastapi import WebSocket, WebSocketDisconnect
from sarvamai import AsyncSarvamAI, RealtimeAudioInput, RealtimeEnd, RealtimeSpeechEnd, RealtimeSpeechStart

if __package__:
    from . import reliability
else:
    import reliability

SAMPLE_RATE = 16000
MIN_BYTES = SAMPLE_RATE * 2 * 300 // 1000


async def audio_chunks(ws: WebSocket, trust) -> AsyncIterator[bytes]:
    """Keep the 300 ms noise filter, then forward PCM without accumulating the turn."""
    prefix = bytearray()
    streaming = False
    while True:
        msg = await trust.receive(ws)
        if msg is None or msg.get("type") == "websocket.disconnect":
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
        if kind == "user_done":
            return
        await ws.send_json({"type": "error", "message": "Send PCM audio, user_done or end."})


async def read_events(stream, ws: WebSocket) -> str:
    finals: dict[int, str] = {}  # one per utterance; a turn can have several
    while True:
        event = await stream.recv()
        if event.event == "transcript.partial" and event.text.strip():
            await ws.send_json({"type": "transcript", "final": False, "text": event.text})
        elif event.event == "transcript.final":
            finals[event.utterance_idx] = event.text.strip()
        elif event.event == "error":
            raise RuntimeError("Saaras rejected the audio stream")
        elif event.event == "session.end":
            return " ".join(text for _, text in sorted(finals.items()) if text)


@asynccontextmanager
async def started_stream(client: AsyncSarvamAI, language: str, keyterms: Sequence[str] = ()):
    async with client.speech_to_text_realtime_streaming.connect(
        model="saaras:v4", language_code=language,
        # Other modes rewrite "चार बजे बीस मिनट का demo" as "4:20 का demo"
        mode="codemix" if language == "en-IN" else "verbatim",
        endpointing="manual", stream_type="fast", encoding="linear16", sample_rate=str(SAMPLE_RATE),
        keyterms=json.dumps(list(keyterms)) if keyterms else None,
    ) as stream:
        await stream.send_realtime_speech_start(RealtimeSpeechStart())
        yield stream


async def stream_turn(client: AsyncSarvamAI, language: str, ws: WebSocket,
                      first: bytes, chunks: AsyncIterator[bytes], keyterms: Sequence[str] = ()) -> str:
    async with AsyncExitStack() as stack:
        # Reconnect only before sending PCM. A mid-turn restart would lose words.
        stream = await reliability.run_with_retry(
            lambda: stack.enter_async_context(started_stream(client, language, keyterms)),
            reliability.STT_SECONDS,
        )
        reader = asyncio.create_task(read_events(stream, ws))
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


async def transcribed_turns(client: AsyncSarvamAI, language: str, ws: WebSocket, trust,
                            keyterms: Sequence[str] = ()) -> AsyncIterator[str]:
    while True:
        chunks = audio_chunks(ws, trust)
        first = await anext(chunks, None)
        if first is None:
            # Too short to hold a word. Answer anyway, or the browser waits for a reply that never comes.
            await ws.send_json({"type": "transcript", "final": True, "text": ""})
            continue
        try:
            said = await stream_turn(client, language, ws, first, chunks, keyterms)
        except WebSocketDisconnect:
            raise
        except Exception as exc:
            # Discard the failed turn through user_done so its tail cannot start another turn.
            async for _ in chunks:
                pass
            message = "Transcription timed out." if isinstance(exc, TimeoutError) else "Could not transcribe your speech."
            await ws.send_json({"type": "error", "message": f"{message} Please repeat."})
            continue
        await ws.send_json({"type": "transcript", "final": True, "text": said})
        if said:
            yield said
