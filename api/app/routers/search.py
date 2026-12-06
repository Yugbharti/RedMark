import uuid
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.db.models import UsageLog, User
from app.deps import current_user, get_db
from app.retrieval.hybrid import SearchResult, hybrid_search

router = APIRouter(prefix="/search", tags=["search"])


class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    mode: Literal["current", "as_of", "all"] = "current"
    as_of: date | None = None
    document_ids: list[uuid.UUID] | None = None
    kind: str | None = None


@router.post("", response_model=list[SearchResult])
def search_documents(
    body: SearchRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> list[SearchResult]:
    """Run version-aware hybrid search across the user's allowed documents."""
    if body.mode == "as_of" and body.as_of is None:
        raise HTTPException(
            status_code=400,
            detail="as_of date is required when mode is 'as_of'.",
        )

    results = hybrid_search(
        db=db,
        user=user,
        query=body.query,
        mode=body.mode,
        as_of=body.as_of,
        document_ids=body.document_ids,
        kind=body.kind,
        limit=8,
    )

    db.add(
        UsageLog(
            user_id=user.id,
            kind="search",
            tokens=max(1, len(body.query) // 4),
        )
    )
    db.commit()
    return results
