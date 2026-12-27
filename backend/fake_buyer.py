"""Offline chat stream using the installed SDK's response models."""
from sarvamai.types.chat_completion_chunk import ChatCompletionChunk


def chunk(content=None, *, finish=None, reasoning=None):
    return ChatCompletionChunk(
        id="offline", model="sarvam-105b", created=0,
        choices=[{
            "index": 0,
            "delta": {"content": content, "reasoning_content": reasoning},
            "finish_reason": finish,
        }],
    )


async def fake_stream(*parts, finish="stop"):
    yield chunk(reasoning="Private reasoning")
    for part in parts:
        yield chunk(part)
    yield chunk(finish=finish)
    yield ChatCompletionChunk(id="offline", model="sarvam-105b", created=0, choices=[])
