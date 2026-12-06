import time
from collections.abc import Callable
from typing import TypeVar

import httpx

T = TypeVar("T")


def is_retryable_status(status_code: int) -> bool:
    return status_code == 429 or 500 <= status_code < 600


def with_backoff(
    fn: Callable[[], T],
    max_retries: int = 4,
    base_delay: float = 1.0,
) -> T:
    """Execute fn with exponential backoff on HTTP 429/5xx or transport errors."""
    last_exc: Exception | None = None
    for attempt in range(max_retries + 1):
        try:
            return fn()
        except httpx.HTTPStatusError as exc:
            last_exc = exc
            if not is_retryable_status(exc.response.status_code) or attempt == max_retries:
                raise
        except httpx.TransportError as exc:
            last_exc = exc
            if attempt == max_retries:
                raise
        time.sleep(base_delay * (2**attempt))
    assert last_exc is not None
    raise last_exc
