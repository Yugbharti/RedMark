import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.compare.diff import (
    CompareResult,
    VerifiedSummaryItem,
    compute_version_diff,
    summarize_version_diff,
)
from app.db.models import User
from app.deps import current_user, get_db
from app.routers.documents import get_document_for_user

router = APIRouter(prefix="/compare", tags=["compare"])


class CompareRequest(BaseModel):
    document_id: uuid.UUID
    from_version: int
    to_version: int


@router.post("", response_model=CompareResult)
def compare_versions_endpoint(
    body: CompareRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> CompareResult:
    """Compare two versions of a document with word-level & numeric diff."""
    doc = get_document_for_user(db, body.document_id, user, need="view")
    try:
        return compute_version_diff(db, doc, body.from_version, body.to_version)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/summary", response_model=list[VerifiedSummaryItem])
def compare_summary_endpoint(
    body: CompareRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> list[VerifiedSummaryItem]:
    """Summarize substantive changes with code-verified old/new quotes."""
    doc = get_document_for_user(db, body.document_id, user, need="view")
    try:
        return summarize_version_diff(db, user, doc, body.from_version, body.to_version)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
