"""Bound provider work and retry transient failures once at a safe boundary."""
import asyncio
from collections.abc import Awaitable, Callable
from typing import TypeVar

import httpx
from websockets.exceptions import ConnectionClosedError

T = TypeVar("T")
REPORT_SECONDS = 45
TRUST_SECONDS = 3
SCORE_SECONDS = 10
CHAT_SECONDS = 20
VOICE_SECONDS = 10
STT_SECONDS = 10
RETRY_DELAY = 0.25


def retry_delay(exc: Exception) -> float | None:
    if isinstance(exc, (TimeoutError, ConnectionError, httpx.TransportError, ConnectionClosedError)):
        return RETRY_DELAY
    if getattr(exc, "status_code", None) not in (408, 429, 500, 502, 503, 504):
        return None
    headers = getattr(exc, "headers", None) or {}
    value = headers.get("retry-after", headers.get("Retry-After"))
    if value is None:
        return RETRY_DELAY
    try:
        delay = float(value)
    except (TypeError, ValueError):
        return None
    # Don't block a live call or retry sooner than the provider allows.
    return max(RETRY_DELAY, delay) if 0 <= delay <= 2 else None


async def run_with_retry(
    operation: Callable[[], Awaitable[T]],
    seconds: float,
    *,
    can_retry: Callable[[], bool] | None = None,
) -> T:
    async def attempt() -> T:
        try:
            async with asyncio.timeout(seconds):
                return await operation()
        except httpx.TimeoutException:
            raise TimeoutError("Provider request timed out") from None

    try:
        return await attempt()
    except Exception as exc:
        delay = retry_delay(exc)
        if delay is None or (can_retry is not None and not can_retry()):
            raise
    await asyncio.sleep(delay)
    return await attempt()
