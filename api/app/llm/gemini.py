import httpx

from app.config import get_settings
from app.llm.retry import with_backoff

GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta"


def call_gemini_json(prompt: str, system_prompt: str | None = None, temperature: float = 0.1) -> tuple[str, int]:
    """Call Gemini generateContent expecting JSON output. Returns (raw_text, total_tokens)."""
    settings = get_settings()
    if not settings.GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY is not configured")

    url = f"{GEMINI_BASE}/models/{settings.LLM_MODEL}:generateContent?key={settings.GEMINI_API_KEY}"
    payload: dict = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": min(temperature, 0.2),
            "responseMimeType": "application/json",
        },
    }
    if system_prompt:
        payload["systemInstruction"] = {"parts": [{"text": system_prompt}]}

    def _call() -> tuple[str, int]:
        with httpx.Client(timeout=60.0) as client:
            resp = client.post(url, json=payload)
            resp.raise_for_status()
            data = resp.json()
        candidates = data.get("candidates", [])
        if not candidates:
            raise RuntimeError("Gemini returned no candidates")
        parts = candidates[0].get("content", {}).get("parts", [])
        text = "".join(p.get("text", "") for p in parts).strip()
        usage = data.get("usageMetadata", {})
        tokens = int(usage.get("totalTokenCount") or max(1, len(prompt) // 4 + len(text) // 4))
        return text, tokens

    return with_backoff(_call, max_retries=2, base_delay=1.0)
