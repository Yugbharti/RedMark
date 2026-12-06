import json
import re
from dataclasses import dataclass
from typing import TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from app.config import get_settings
from app.llm.gemini import call_gemini_json
from app.llm.groq import call_groq_json
from app.llm.retry import is_retryable_status

T = TypeVar("T", bound=BaseModel)


def _extract_json_object(raw: str) -> str:
    """Strip optional markdown code fences around JSON."""
    s = raw.strip()
    m = re.match(r"^```(?:json)?\s*(.*?)\s*```$", s, re.DOTALL | re.IGNORECASE)
    if m:
        return m.group(1).strip()
    return s


@dataclass
class LLMResponse:
    data: BaseModel
    provider: str
    tokens: int


class LLMClient:
    """Unified LLM client with Pydantic schema validation, repair retry, and Groq fallback."""

    def __init__(self) -> None:
        self.settings = get_settings()

    def _call_provider_with_fallback(
        self, prompt: str, system_prompt: str | None = None, temperature: float = 0.1
    ) -> tuple[str, str, int]:
        """Try Gemini first; fall back to Groq on 429/5xx or missing Gemini key."""
        if self.settings.GEMINI_API_KEY:
            try:
                raw, tokens = call_gemini_json(
                    prompt, system_prompt=system_prompt, temperature=temperature
                )
                return raw, "gemini", tokens
            except httpx.HTTPStatusError as exc:
                if not is_retryable_status(exc.response.status_code) or not self.settings.GROQ_API_KEY:
                    raise
            except (httpx.TransportError, RuntimeError):
                if not self.settings.GROQ_API_KEY:
                    raise

        if self.settings.GROQ_API_KEY:
            raw, tokens = call_groq_json(
                prompt, system_prompt=system_prompt, temperature=temperature
            )
            return raw, "groq", tokens

        raise RuntimeError("No LLM provider key configured (GEMINI_API_KEY or GROQ_API_KEY).")

    def generate_json(
        self,
        prompt: str,
        schema: type[T],
        system_prompt: str | None = None,
        temperature: float = 0.1,
    ) -> tuple[T, str, int]:
        """Generate JSON matching schema, with one automatic repair retry on invalid JSON."""
        schema_json = json.dumps(schema.model_json_schema(), indent=2)
        full_prompt = (
            f"{prompt}\n\n"
            f"Return ONLY valid JSON matching this JSON Schema:\n{schema_json}"
        )

        raw, provider, total_tokens = self._call_provider_with_fallback(
            full_prompt, system_prompt=system_prompt, temperature=temperature
        )

        try:
            parsed = schema.model_validate_json(_extract_json_object(raw))
            return parsed, provider, total_tokens
        except (ValidationError, ValueError) as first_err:
            # One automatic repair retry
            repair_prompt = (
                f"Your previous output was invalid JSON or did not match the schema.\n"
                f"Error: {first_err}\n"
                f"Previous output:\n{raw[:1500]}\n\n"
                f"Fix it and return ONLY valid JSON matching:\n{schema_json}"
            )
            repaired_raw, provider2, repair_tokens = self._call_provider_with_fallback(
                repair_prompt, system_prompt=system_prompt, temperature=0.0
            )
            parsed = schema.model_validate_json(_extract_json_object(repaired_raw))
            return parsed, provider2, total_tokens + repair_tokens
