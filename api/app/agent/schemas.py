import uuid
from datetime import date
from typing import Literal

from pydantic import BaseModel, Field


class ClaimIn(BaseModel):
    text: str = Field(description="One factual statement from the answer.")
    passage_id: str = Field(description="Passage label such as P1, P2, etc.")
    quote: str = Field(description="Exact verbatim substring copied from the cited passage.")


class AnswerOut(BaseModel):
    not_found: bool = Field(
        default=False,
        description="True if the passages do not contain enough evidence to answer.",
    )
    answer: str = Field(
        description="Grounded answer using only the passages, or a clear not-found message."
    )
    claims: list[ClaimIn] = Field(
        default_factory=list,
        description="List of factual claims in the answer, each backed by passage_id and exact quote.",
    )


class VerifiedCitation(BaseModel):
    index: int
    passage_id: str
    chunk_id: int
    document_id: uuid.UUID
    document_title: str
    version_number: int
    version_label: str | None
    effective_from: date
    is_current: bool
    page: int | None
    heading: str | None
    quote: str
    claim_text: str


# Phase 6 agent schemas (kept ready for router/grader)
class RouteOut(BaseModel):
    intent: Literal["chat", "list_docs", "compare", "lookup"]
    standalone_query: str = ""
    alt_query: str = ""
    needs_docs: bool = True
    document_hint: str | None = None
    from_version: int | None = None
    to_version: int | None = None


class GradeItem(BaseModel):
    passage_id: str
    relevant: bool


class GradeOut(BaseModel):
    grades: list[GradeItem] = Field(default_factory=list)
