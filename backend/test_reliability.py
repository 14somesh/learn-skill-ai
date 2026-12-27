"""Retry policy checks with no provider connection."""
import asyncio
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from sarvamai.core.api_error import ApiError

from reliability import run_with_retry


class RetryTests(unittest.IsolatedAsyncioTestCase):
    async def test_rate_limit_respects_short_retry_after(self):
        limited = ApiError(status_code=429, headers={"Retry-After": "1"})
        operation = AsyncMock(side_effect=[limited, "recovered"])
        with patch("reliability.asyncio.sleep", new_callable=AsyncMock) as delay:
            self.assertEqual(await run_with_retry(operation, 1), "recovered")
        delay.assert_awaited_once_with(1)
        self.assertEqual(operation.await_count, 2)

    async def test_long_rate_limit_does_not_stall_the_live_call(self):
        limited = ApiError(status_code=429, headers={"retry-after": "30"})
        operation = AsyncMock(side_effect=limited)
        with self.assertRaises(ApiError):
            await run_with_retry(operation, 1)
        operation.assert_awaited_once()

    async def test_transport_timeout_exhausts_exactly_one_retry(self):
        operation = AsyncMock(side_effect=httpx.ReadTimeout("private details"))
        with self.assertRaises(TimeoutError) as error:
            await run_with_retry(operation, 1)
        self.assertNotIn("private", str(error.exception))
        self.assertEqual(operation.await_count, 2)

    async def test_cancellation_propagates_without_retry(self):
        running = asyncio.Event()

        async def stalled():
            running.set()
            await asyncio.Event().wait()

        operation = AsyncMock(side_effect=stalled)
        task = asyncio.create_task(run_with_retry(operation, 1))
        await asyncio.wait_for(running.wait(), 1)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        operation.assert_awaited_once()


if __name__ == "__main__":
    unittest.main()
