import httpx

from app.config import get_settings
from app.llm.retry import with_backoff

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"


def call_groq_json(prompt: str, system_prompt: str | None = None, temperature: float = 0.1) -> tuple[str, int]:
    """Call Groq chat completions expecting JSON output. Returns (raw_text, total_tokens)."""
    settings = get_settings()
    if not settings.GROQ_API_KEY:
        raise RuntimeError("GROQ_API_KEY is not configured")

    messages = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "user", "content": prompt})

    payload = {
        "model": settings.GROQ_MODEL,
        "messages": messages,
        "temperature": min(temperature, 0.2),
        "response_format": {"type": "json_object"},
    }
    headers = {
        "Authorization": f"Bearer {settings.GROQ_API_KEY}",
        "Content-Type": "application/json",
    }

    def _call() -> tuple[str, int]:
        with httpx.Client(timeout=60.0) as client:
            resp = client.post(GROQ_URL, headers=headers, json=payload)
            resp.raise_for_status()
            data = resp.json()
        text = data["choices"][0]["message"]["content"].strip()
        usage = data.get("usage", {})
        tokens = int(usage.get("total_tokens") or max(1, len(prompt) // 4 + len(text) // 4))
        return text, tokens

    return with_backoff(_call, max_retries=2, base_delay=1.0)
