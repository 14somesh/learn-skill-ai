"""Stream visible buyer text and play Bulbul WAV clips in sentence order."""
import asyncio
import re
from contextlib import aclosing

from fastapi import WebSocket
from sarvamai import AsyncSarvamAI

if __package__:
    from . import reliability
else:
    import reliability


HANGUP = "[HANGUP]"
# A dot after a digit needs one more character to rule out a decimal price.
BOUNDARY = re.compile(r"[!?।…]+|(?<!\d)\.+|(?<=\d)\.(?=\D)")


class BuyerVoice:
    def __init__(self, client: AsyncSarvamAI, ws: WebSocket, language: str, voice: str):
        self.client = client
        self.sentences: list[str] = []  # of the current reply, as sent to the browser
        self.ws = ws
        self.language = language
        self.voice = voice

    async def synthesize(self, sentence: str) -> list[str]:
        async def convert():
            return await self.client.text_to_speech.convert(
                text=sentence, language_code=self.language, model="bulbul:v4-flash",
                speaker=self.voice, output_audio_codec="wav", request_options={"max_retries": 0},
            )

        result = await reliability.run_with_retry(convert, reliability.VOICE_SECONDS)
        if not result.audios or not all(result.audios):
            raise ValueError("Empty buyer audio")
        return result.audios

    async def send_audio(self, clips: list[str]) -> None:
        for clip in clips:
            await self.ws.send_json({"type": "buyer_audio", "format": "wav", "audio": clip})

    async def opening(self, text: str) -> None:
        self.sentences = [s for s in re.split(r"(?<=[.!?।])\s+", text.strip()) if s]
        await self.ws.send_json({"type": "buyer_text", "text": text, "n": 1})
        async with asyncio.TaskGroup() as group:
            clips = [group.create_task(self.synthesize(s)) for s in self.sentences]
            for task in clips:
                await self.send_audio(await task)

    async def deliver(self, previous: asyncio.Task | None, sentence: str, audio: asyncio.Task) -> None:
        # Synthesis can overlap, but a later clip must never overtake an earlier one.
        if previous is not None:
            await previous
        self.sentences.append(sentence)
        await self.ws.send_json({"type": "buyer_text", "text": sentence, "n": len(self.sentences)})
        await self.send_audio(await audio)

    async def reply(self, model: str, messages: list[dict]) -> tuple[str, bool]:
        previous = None
        self.sentences = []
        async with asyncio.TaskGroup() as group:
            def enqueue(sentence: str) -> None:
                nonlocal previous
                sentence = sentence.strip()
                if sentence:
                    audio = group.create_task(self.synthesize(sentence))
                    previous = group.create_task(self.deliver(previous, sentence, audio))

            # Once speech is queued, restarting chat could duplicate a sentence.
            return await reliability.run_with_retry(
                lambda: self.read_reply(model, messages, enqueue),
                reliability.CHAT_SECONDS,
                can_retry=lambda: previous is None,
            )

    async def read_reply(self, model: str, messages: list[dict], enqueue) -> tuple[str, bool]:
        stream = await self.client.chat.completions_v2(
            model=model, messages=messages, stream=True, reasoning_effort="low", temperature=0.7,
            request_options={"max_retries": 0},
        )
        text = ""
        offset = 0
        finish = None
        async with aclosing(stream):
            async for chunk in stream:
                if not chunk.choices:  # usage-only chunk
                    continue
                choice = chunk.choices[0]
                finish = choice.finish_reason or finish
                text += choice.delta.content or ""
                # The control marker can span multiple deltas. Never speak it.
                visible = text.partition(HANGUP)[0]
                for match in BOUNDARY.finditer(visible, offset):
                    enqueue(visible[offset:match.end()])
                    offset = match.end()

            visible, marker, _ = text.partition(HANGUP)
            if finish != "stop" or not visible.strip():
                raise ValueError("Incomplete buyer reply")
            enqueue(visible[offset:])
        return visible.strip(), bool(marker)
