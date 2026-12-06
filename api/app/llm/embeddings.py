from typing import Literal

import httpx

from app.config import get_settings
from app.llm.retry import with_backoff

GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta"
TaskType = Literal["RETRIEVAL_DOCUMENT", "RETRIEVAL_QUERY"]


def _embed_batch(
    texts: list[str],
    task_type: TaskType,
    model: str,
    dim: int,
    api_key: str,
) -> list[list[float]]:
    url = f"{GEMINI_BASE}/models/{model}:batchEmbedContents?key={api_key}"
    model_path = f"models/{model}"
    payload = {
        "requests": [
            {
                "model": model_path,
                "content": {"parts": [{"text": t}]},
                "taskType": task_type,
                "outputDimensionality": dim,
            }
            for t in texts
        ]
    }

    def _call() -> list[list[float]]:
        with httpx.Client(timeout=60.0) as client:
            resp = client.post(url, json=payload)
            resp.raise_for_status()
            data = resp.json()
        embeddings = data.get("embeddings", [])
        if len(embeddings) != len(texts):
            raise RuntimeError(
                f"Expected {len(texts)} embeddings, got {len(embeddings)}"
            )
        return [e["values"] for e in embeddings]

    return with_backoff(_call)


def embed_texts(
    texts: list[str],
    task_type: TaskType = "RETRIEVAL_DOCUMENT",
    batch_size: int = 50,
) -> list[list[float]]:
    """Embed a list of texts in batches using Gemini embeddings with retry/backoff."""
    settings = get_settings()
    if not settings.GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY is not configured")
    if not texts:
        return []

    vectors: list[list[float]] = []
    for i in range(0, len(texts), batch_size):
        batch = texts[i : i + batch_size]
        vectors.extend(
            _embed_batch(
                batch,
                task_type=task_type,
                model=settings.EMBED_MODEL,
                dim=settings.EMBED_DIM,
                api_key=settings.GEMINI_API_KEY,
            )
        )
    return vectors


def embed_query(text: str) -> list[float]:
    """Embed a single search/chat query."""
    return embed_texts([text], task_type="RETRIEVAL_QUERY", batch_size=1)[0]
