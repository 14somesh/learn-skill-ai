"""In-memory wire for exercising the installed Saaras SDK without a network."""
import asyncio
import base64
import json
from contextlib import asynccontextmanager

from sarvamai.speech_to_text_realtime_streaming.socket_client import (
    AsyncSpeechToTextRealtimeStreamingSocketClient,
)


class FakeSaaras:
    def __init__(self, final="What is your concern?", partial=None):
        self.final = final
        self.partial = partial
        self.sessions = []
        self.events = []
        self.audio = []
        self.closed = 0

    @asynccontextmanager
    async def connect(self, **options):
        self.sessions.append(options)
        self.inbox = asyncio.Queue()
        self.emit("session.begin", request_id="offline")
        try:
            yield AsyncSpeechToTextRealtimeStreamingSocketClient(websocket=self)
        finally:
            self.closed += 1

    def emit(self, event, **data):
        self.inbox.put_nowait(json.dumps({"event": event, **data}))

    async def recv(self):
        return await self.inbox.get()

    async def send(self, raw):
        message = json.loads(raw)
        kind = message["event"]
        self.events.append(kind)
        if kind == "audio_input":
            self.audio.append(base64.b64decode(message["audio"], validate=True))
            if self.partial:
                self.emit("transcript.partial", utterance_idx=0, text=self.partial)
        elif kind == "speech_end":
            self.emit("transcript.final", utterance_idx=0, text=self.final)
        elif kind == "end":
            self.emit("session.end", request_id="offline")
