import uuid
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db.models import Document, DocumentVersion, UsageLog, User
from app.deps import get_db, require_role
from app.routers.auth import UserOut

router = APIRouter(prefix="/admin", tags=["admin"])
settings = get_settings()


class UpdateUserRequest(BaseModel):
    role: Literal["admin", "editor", "viewer"] | None = None
    active: bool | None = None


class AdminDocumentOut(BaseModel):
    id: uuid.UUID
    title: str
    kind: str | None
    owner_email: str | None
    current_version: int | None
    status: str | None
    error: str | None
    size_bytes: int | None
    created_at: datetime


class AdminUsageOut(BaseModel):
    questions_today: int
    searches_today: int
    embeddings_today: int
    total_documents: int
    total_users: int
    db_size_bytes: int
    db_limit_bytes: int


@router.get("/users", response_model=list[UserOut])
def list_users(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _admin: User = Depends(require_role("admin")),
    db: Session = Depends(get_db),
) -> list[UserOut]:
    """List users (admin only)."""
    users = db.scalars(
        select(User).order_by(User.created_at.desc()).limit(limit).offset(offset)
    ).all()
    return [UserOut.model_validate(u) for u in users]


@router.patch("/users/{user_id}", response_model=UserOut)
def update_user(
    user_id: uuid.UUID,
    body: UpdateUserRequest,
    _admin: User = Depends(require_role("admin")),
    db: Session = Depends(get_db),
) -> UserOut:
    """Update a user's role or active status (admin only)."""
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")

    if body.role is not None:
        user.role = body.role
    if body.active is not None:
        user.active = body.active

    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.get("/documents", response_model=list[AdminDocumentOut])
def list_all_documents(
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _admin: User = Depends(require_role("admin")),
    db: Session = Depends(get_db),
) -> list[AdminDocumentOut]:
    """List all non-deleted documents across all users (admin only)."""
    docs = db.scalars(
        select(Document)
        .where(Document.deleted_at.is_(None))
        .order_by(Document.created_at.desc())
        .limit(limit)
        .offset(offset)
    ).all()
    if not docs:
        return []

    doc_ids = [d.id for d in docs]
    owner_ids = {d.owner_id for d in docs if d.owner_id is not None}
    owners = (
        {u.id: u.email for u in db.scalars(select(User).where(User.id.in_(owner_ids))).all()}
        if owner_ids
        else {}
    )
    current_versions = {
        v.document_id: v
        for v in db.scalars(
            select(DocumentVersion).where(
                DocumentVersion.document_id.in_(doc_ids),
                DocumentVersion.is_current.is_(True),
            )
        ).all()
    }

    out: list[AdminDocumentOut] = []
    for d in docs:
        cv = current_versions.get(d.id)
        out.append(
            AdminDocumentOut(
                id=d.id,
                title=d.title,
                kind=d.kind,
                owner_email=owners.get(d.owner_id) if d.owner_id else None,
                current_version=cv.version_number if cv else None,
                status=cv.status if cv else None,
                error=cv.error if cv else None,
                size_bytes=cv.size_bytes if cv else None,
                created_at=d.created_at,
            )
        )
    return out


@router.get("/usage", response_model=AdminUsageOut)
def get_usage(
    _admin: User = Depends(require_role("admin")),
    db: Session = Depends(get_db),
) -> AdminUsageOut:
    """Return daily usage counts and database storage vs free-tier limit (admin only)."""
    today_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)

    def _count_kind(kind: str) -> int:
        return (
            db.scalar(
                select(func.count(UsageLog.id)).where(
                    UsageLog.kind == kind, UsageLog.created_at >= today_start
                )
            )
            or 0
        )

    total_docs = (
        db.scalar(select(func.count(Document.id)).where(Document.deleted_at.is_(None))) or 0
    )
    total_users = db.scalar(select(func.count(User.id))) or 0
    db_size = int(db.execute(text("SELECT pg_database_size(current_database())")).scalar() or 0)

    return AdminUsageOut(
        questions_today=_count_kind("chat"),
        searches_today=_count_kind("search"),
        embeddings_today=_count_kind("embed"),
        total_documents=total_docs,
        total_users=total_users,
        db_size_bytes=db_size,
        db_limit_bytes=settings.DB_STORAGE_LIMIT_MB * 1024 * 1024,
    )
