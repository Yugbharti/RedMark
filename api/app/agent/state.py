import uuid
from datetime import date
from typing import Any, TypedDict

from app.agent.schemas import ClaimIn, VerifiedCitation
from app.retrieval.hybrid import SearchResult


class AgentState(TypedDict, total=False):
    question: str
    history: list[dict[str, str]]
    user_id: uuid.UUID
    scope: list[uuid.UUID] | None
    version_mode: str
    as_of: date | None

    intent: str
    standalone_query: str
    alt_query: str
    queries: list[str]
    document_hint: str | None
    from_version: int | None
    to_version: int | None

    candidates: list[SearchResult]
    graded: list[SearchResult]
    attempts: int
    gen_retries: int

    answer: str
    not_found: bool
    claims: list[ClaimIn]
    verified_citations: list[VerifiedCitation]

    llm_calls: int
    total_tokens: int
    provider: str | None
    trace: list[dict[str, Any]]
