import hashlib
import mimetypes
import uuid
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db.models import Chunk, Document, DocumentFile, DocumentShare, DocumentVersion, User
from app.deps import current_user, get_db, require_role
from app.ingestion.pipeline import ingest_version

router = APIRouter(prefix="/documents", tags=["documents"])
settings = get_settings()

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".txt", ".md"}


def get_document_for_user(
    db: Session,
    doc_id: uuid.UUID,
    user: User,
    need: Literal["view", "edit"] = "view",
) -> Document:
    """Fetch a non-deleted document and enforce view/edit permissions."""
    doc = db.scalar(
        select(Document).where(Document.id == doc_id, Document.deleted_at.is_(None))
    )
    if doc is None:
        raise HTTPException(status_code=404, detail="Document not found")

    if user.role == "admin":
        return doc

    if need == "edit":
        if user.role not in ("editor", "admin") or doc.owner_id != user.id:
            raise HTTPException(status_code=403, detail="Insufficient permissions")
        return doc

    # need == "view"
    if doc.owner_id == user.id:
        return doc

    shared = db.scalar(
        select(DocumentShare).where(
            DocumentShare.document_id == doc.id,
            DocumentShare.user_id == user.id,
        )
    )
    if shared is None:
        raise HTTPException(status_code=403, detail="Insufficient permissions")
    return doc


def _validate_upload(filename: str, data: bytes) -> tuple[str, str]:
    ext = Path(filename or "").suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{ext}'. Allowed: pdf, docx, txt, md.",
        )

    max_bytes = settings.MAX_UPLOAD_MB * 1024 * 1024
    if len(data) == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(data) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds {settings.MAX_UPLOAD_MB} MB limit.",
        )

    # Magic-byte sniff
    if ext == ".pdf" and not data.startswith(b"%PDF-"):
        raise HTTPException(status_code=400, detail="File does not match PDF signature.")
    if ext == ".docx" and not data.startswith(b"PK\x03\x04"):
        raise HTTPException(status_code=400, detail="File does not match DOCX signature.")
    if ext in (".txt", ".md"):
        if b"\x00" in data[:1024]:
            raise HTTPException(status_code=400, detail="Text file contains binary data.")
        try:
            data.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise HTTPException(status_code=400, detail="Text file must be valid UTF-8.") from exc

    mime, _ = mimetypes.guess_type(filename)
    if not mime:
        mime = {
            ".pdf": "application/pdf",
            ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            ".txt": "text/plain",
            ".md": "text/markdown",
        }[ext]
    return ext, mime


def _check_upload_quotas(db: Session, user: User, new_bytes: int) -> None:
    """Enforce global Neon DB 85% storage guard and per-user storage quota."""
    db_size = db.execute(text("SELECT pg_database_size(current_database())")).scalar() or 0
    limit_bytes = int(settings.DB_STORAGE_LIMIT_MB * 1024 * 1024 * settings.DB_STORAGE_GUARD_RATIO)
    if db_size + new_bytes > limit_bytes:
        raise HTTPException(
            status_code=507,
            detail="Database storage limit reached (85% of free-tier capacity). Uploads are temporarily paused.",
        )

    if user.role != "admin":
        used_bytes = (
            db.scalar(
                select(func.coalesce(func.sum(DocumentVersion.size_bytes), 0))
                .join(Document, Document.id == DocumentVersion.document_id)
                .where(Document.owner_id == user.id, Document.deleted_at.is_(None))
            )
            or 0
        )
        max_user_bytes = settings.MAX_STORAGE_MB_PER_USER * 1024 * 1024
        if used_bytes + new_bytes > max_user_bytes:
            raise HTTPException(
                status_code=403,
                detail=f"Per-user storage quota exceeded ({settings.MAX_STORAGE_MB_PER_USER} MB max).",
            )


def _parse_tags(raw_tags: str | None) -> list[str]:
    if not raw_tags:
        return []
    seen: list[str] = []
    for part in raw_tags.split(","):
        t = part.strip().lower()
        if t and t not in seen:
            seen.append(t)
    return seen


class VersionOut(BaseModel):
    id: uuid.UUID
    version_number: int
    label: str | None
    effective_from: date
    effective_to: date | None
    is_current: bool
    filename: str | None
    mime: str | None
    size_bytes: int | None
    sha256: str | None
    status: str
    error: str | None
    page_count: int | None
    chunk_count: int | None
    change_note: str | None
    uploaded_by: uuid.UUID | None
    uploaded_at: datetime

    model_config = {"from_attributes": True}


class ShareOut(BaseModel):
    user_id: uuid.UUID
    email: str
    name: str | None
    created_at: datetime


class DocumentOut(BaseModel):
    id: uuid.UUID
    owner_id: uuid.UUID | None
    owner_email: str | None = None
    owner_name: str | None = None
    title: str
    kind: str | None
    tags: list[str]
    created_at: datetime
    current_version: VersionOut | None = None
    is_shared_with_me: bool = False


class DocumentDetailOut(DocumentOut):
    versions: list[VersionOut] = []
    shares: list[ShareOut] = []


class ShareCreateRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)


@router.post("", response_model=DocumentDetailOut, status_code=status.HTTP_201_CREATED)
async def upload_document(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    title: str = Form(...),
    kind: str = Form("other"),
    tags: str = Form(""),
    effective_from: date | None = Form(None),
    label: str | None = Form(None),
    user: User = Depends(require_role("editor", "admin")),
    db: Session = Depends(get_db),
) -> DocumentDetailOut:
    """Upload a new document and create version 1."""
    doc_count = db.scalar(
        select(func.count(Document.id)).where(
            Document.owner_id == user.id,
            Document.deleted_at.is_(None),
        )
    )
    if (doc_count or 0) >= settings.MAX_DOCS_PER_USER and user.role != "admin":
        raise HTTPException(
            status_code=403,
            detail=f"Document limit reached ({settings.MAX_DOCS_PER_USER} documents).",
        )

    data = await file.read()
    filename = file.filename or "document"
    _, mime = _validate_upload(filename, data)
    _check_upload_quotas(db, user, len(data))
    sha256 = hashlib.sha256(data).hexdigest()

    eff_date = effective_from or date.today()
    doc = Document(
        owner_id=user.id,
        title=title.strip() or filename,
        kind=kind.strip() or "other",
        tags=_parse_tags(tags),
    )
    db.add(doc)
    db.flush()

    version = DocumentVersion(
        document_id=doc.id,
        version_number=1,
        label=(label.strip() if label else None) or "v1",
        effective_from=eff_date,
        effective_to=None,
        is_current=True,
        filename=filename,
        mime=mime,
        size_bytes=len(data),
        sha256=sha256,
        status="queued",
        uploaded_by=user.id,
    )
    db.add(version)
    db.flush()

    db.add(DocumentFile(version_id=version.id, data=data))
    db.commit()
    db.refresh(doc)
    db.refresh(version)
    background_tasks.add_task(ingest_version, version.id)

    return DocumentDetailOut(
        id=doc.id,
        owner_id=doc.owner_id,
        owner_email=user.email,
        owner_name=user.name,
        title=doc.title,
        kind=doc.kind,
        tags=doc.tags,
        created_at=doc.created_at,
        current_version=VersionOut.model_validate(version),
        versions=[VersionOut.model_validate(version)],
        shares=[],
    )


@router.post("/{doc_id}/versions", response_model=VersionOut, status_code=status.HTTP_201_CREATED)
async def upload_new_version(
    doc_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    effective_from: date | None = Form(None),
    label: str | None = Form(None),
    change_note: str | None = Form(None),
    user: User = Depends(require_role("editor", "admin")),
    db: Session = Depends(get_db),
) -> VersionOut:
    """Upload a new version, closing the previous current version in one transaction."""
    doc = get_document_for_user(db, doc_id, user, need="edit")
    data = await file.read()
    filename = file.filename or "document"
    _, mime = _validate_upload(filename, data)
    _check_upload_quotas(db, user, len(data))
    sha256 = hashlib.sha256(data).hexdigest()

    existing_versions = db.scalars(
        select(DocumentVersion)
        .where(DocumentVersion.document_id == doc.id)
        .order_by(DocumentVersion.version_number.asc())
    ).all()

    if any(v.sha256 == sha256 for v in existing_versions):
        raise HTTPException(
            status_code=409,
            detail="Identical file content already exists in this document's versions.",
        )

    eff_date = effective_from or date.today()
    current_v = next((v for v in existing_versions if v.is_current), None)
    if current_v is not None and eff_date < current_v.effective_from:
        raise HTTPException(
            status_code=409,
            detail="effective_from cannot be earlier than the current version's effective_from.",
        )

    for v in existing_versions:
        if v.is_current:
            continue
        if v.effective_from <= eff_date and (v.effective_to is None or eff_date < v.effective_to):
            raise HTTPException(
                status_code=409,
                detail="effective_from overlaps an existing historical version.",
            )

    if current_v is not None:
        current_v.is_current = False
        current_v.effective_to = eff_date
        db.flush()

    next_num = (max((v.version_number for v in existing_versions), default=0)) + 1
    new_v = DocumentVersion(
        document_id=doc.id,
        version_number=next_num,
        label=(label.strip() if label else None) or f"v{next_num}",
        effective_from=eff_date,
        effective_to=None,
        is_current=True,
        filename=filename,
        mime=mime,
        size_bytes=len(data),
        sha256=sha256,
        status="queued",
        change_note=change_note.strip() if change_note else None,
        uploaded_by=user.id,
    )
    db.add(new_v)
    db.flush()
    db.add(DocumentFile(version_id=new_v.id, data=data))
    db.commit()
    db.refresh(new_v)
    background_tasks.add_task(ingest_version, new_v.id)
    return VersionOut.model_validate(new_v)


@router.get("", response_model=list[DocumentOut])
def list_documents(
    q: str | None = Query(default=None),
    kind: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    scope: Literal["all", "mine", "shared"] = Query(default="all"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> list[DocumentOut]:
    """List documents visible to the current user (owned + shared, or all for admin)."""
    stmt = select(Document).where(Document.deleted_at.is_(None))

    if scope == "mine":
        stmt = stmt.where(Document.owner_id == user.id)
    elif scope == "shared":
        shared_ids = select(DocumentShare.document_id).where(DocumentShare.user_id == user.id)
        stmt = stmt.where(Document.id.in_(shared_ids))
    elif user.role != "admin":
        shared_ids = select(DocumentShare.document_id).where(DocumentShare.user_id == user.id)
        stmt = stmt.where(or_(Document.owner_id == user.id, Document.id.in_(shared_ids)))

    if q:
        stmt = stmt.where(Document.title.ilike(f"%{q.strip()}%"))
    if kind:
        stmt = stmt.where(Document.kind == kind.strip())
    if tag:
        stmt = stmt.where(Document.tags.contains([tag.strip().lower()]))
    if status_filter:
        matching_versions = select(DocumentVersion.document_id).where(
            DocumentVersion.is_current.is_(True),
            DocumentVersion.status == status_filter.strip(),
        )
        stmt = stmt.where(Document.id.in_(matching_versions))

    docs = db.scalars(
        stmt.order_by(Document.created_at.desc()).limit(limit).offset(offset)
    ).all()
    if not docs:
        return []

    doc_ids = [d.id for d in docs]
    owner_ids = {d.owner_id for d in docs if d.owner_id is not None}

    owners = (
        {u.id: u for u in db.scalars(select(User).where(User.id.in_(owner_ids))).all()}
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
    shared_with_me = set(
        db.scalars(
            select(DocumentShare.document_id).where(
                DocumentShare.user_id == user.id,
                DocumentShare.document_id.in_(doc_ids),
            )
        ).all()
    )

    results: list[DocumentOut] = []
    for d in docs:
        owner = owners.get(d.owner_id) if d.owner_id else None
        cv = current_versions.get(d.id)
        results.append(
            DocumentOut(
                id=d.id,
                owner_id=d.owner_id,
                owner_email=owner.email if owner else None,
                owner_name=owner.name if owner else None,
                title=d.title,
                kind=d.kind,
                tags=d.tags,
                created_at=d.created_at,
                current_version=VersionOut.model_validate(cv) if cv else None,
                is_shared_with_me=d.id in shared_with_me,
            )
        )
    return results


@router.get("/{doc_id}", response_model=DocumentDetailOut)
def get_document(
    doc_id: uuid.UUID,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> DocumentDetailOut:
    """Get a single document with its versions and shares."""
    doc = get_document_for_user(db, doc_id, user, need="view")
    owner = db.get(User, doc.owner_id) if doc.owner_id else None
    versions = db.scalars(
        select(DocumentVersion)
        .where(DocumentVersion.document_id == doc.id)
        .order_by(DocumentVersion.version_number.desc())
    ).all()
    current_v = next((v for v in versions if v.is_current), None)

    shares: list[ShareOut] = []
    if user.role == "admin" or doc.owner_id == user.id:
        rows = db.execute(
            select(DocumentShare, User)
            .join(User, User.id == DocumentShare.user_id)
            .where(DocumentShare.document_id == doc.id)
            .order_by(DocumentShare.created_at.asc())
        ).all()
        shares = [
            ShareOut(
                user_id=u.id,
                email=u.email,
                name=u.name,
                created_at=s.created_at,
            )
            for s, u in rows
        ]

    return DocumentDetailOut(
        id=doc.id,
        owner_id=doc.owner_id,
        owner_email=owner.email if owner else None,
        owner_name=owner.name if owner else None,
        title=doc.title,
        kind=doc.kind,
        tags=doc.tags,
        created_at=doc.created_at,
        current_version=VersionOut.model_validate(current_v) if current_v else None,
        versions=[VersionOut.model_validate(v) for v in versions],
        shares=shares,
    )


@router.post("/{doc_id}/versions/{version_number}/make-current", response_model=VersionOut)
def make_version_current(
    doc_id: uuid.UUID,
    version_number: int,
    user: User = Depends(require_role("editor", "admin")),
    db: Session = Depends(get_db),
) -> VersionOut:
    """Promote an existing version to be the current version."""
    doc = get_document_for_user(db, doc_id, user, need="edit")
    versions = db.scalars(
        select(DocumentVersion).where(DocumentVersion.document_id == doc.id)
    ).all()
    target = next((v for v in versions if v.version_number == version_number), None)
    if target is None:
        raise HTTPException(status_code=404, detail="Version not found")

    for v in versions:
        if v.id != target.id and v.is_current:
            v.is_current = False
            if v.effective_to is None:
                v.effective_to = date.today()
    db.flush()

    target.is_current = True
    target.effective_to = None
    db.commit()
    db.refresh(target)
    return VersionOut.model_validate(target)


@router.post("/{doc_id}/versions/{version_number}/reprocess", response_model=VersionOut)
def reprocess_version(
    doc_id: uuid.UUID,
    version_number: int,
    background_tasks: BackgroundTasks,
    user: User = Depends(require_role("editor", "admin")),
    db: Session = Depends(get_db),
) -> VersionOut:
    """Re-queue and re-run ingestion for a document version."""
    doc = get_document_for_user(db, doc_id, user, need="edit")
    version = db.scalar(
        select(DocumentVersion).where(
            DocumentVersion.document_id == doc.id,
            DocumentVersion.version_number == version_number,
        )
    )
    if version is None:
        raise HTTPException(status_code=404, detail="Version not found")

    version.status = "queued"
    version.error = None
    db.commit()
    db.refresh(version)
    background_tasks.add_task(ingest_version, version.id)
    return VersionOut.model_validate(version)


class PageChunkOut(BaseModel):
    id: int
    ordinal: int | None
    heading: str | None
    content: str


class PageTextOut(BaseModel):
    document_id: uuid.UUID
    version_number: int
    page: int
    chunks: list[PageChunkOut]


@router.get("/{doc_id}/versions/{version_number}/pages/{page}", response_model=PageTextOut)
def get_version_page(
    doc_id: uuid.UUID,
    version_number: int,
    page: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> PageTextOut:
    """Return extracted chunks for a specific page of a document version."""
    doc = get_document_for_user(db, doc_id, user, need="view")
    version = db.scalar(
        select(DocumentVersion).where(
            DocumentVersion.document_id == doc.id,
            DocumentVersion.version_number == version_number,
        )
    )
    if version is None:
        raise HTTPException(status_code=404, detail="Version not found")

    chunks = db.scalars(
        select(Chunk)
        .where(Chunk.version_id == version.id, Chunk.page == page)
        .order_by(Chunk.ordinal.asc())
    ).all()
    return PageTextOut(
        document_id=doc.id,
        version_number=version_number,
        page=page,
        chunks=[
            PageChunkOut(id=c.id, ordinal=c.ordinal, heading=c.heading, content=c.content)
            for c in chunks
        ],
    )


@router.get("/{doc_id}/versions/{version_number}/download")
def download_version(
    doc_id: uuid.UUID,
    version_number: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> Response:
    """Download the raw file bytes for a specific document version."""
    doc = get_document_for_user(db, doc_id, user, need="view")
    version = db.scalar(
        select(DocumentVersion).where(
            DocumentVersion.document_id == doc.id,
            DocumentVersion.version_number == version_number,
        )
    )
    if version is None:
        raise HTTPException(status_code=404, detail="Version not found")

    doc_file = db.get(DocumentFile, version.id)
    if doc_file is None:
        raise HTTPException(status_code=404, detail="File bytes not found")

    safe_name = (version.filename or f"{doc.title}-v{version_number}").replace('"', "")
    return Response(
        content=doc_file.data,
        media_type=version.mime or "application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


@router.delete("/{doc_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document(
    doc_id: uuid.UUID,
    user: User = Depends(require_role("editor", "admin")),
    db: Session = Depends(get_db),
) -> Response:
    """Soft-delete a document."""
    doc = get_document_for_user(db, doc_id, user, need="edit")
    doc.deleted_at = datetime.now(timezone.utc)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{doc_id}/shares", response_model=list[ShareOut])
def list_shares(
    doc_id: uuid.UUID,
    user: User = Depends(require_role("editor", "admin")),
    db: Session = Depends(get_db),
) -> list[ShareOut]:
    doc = get_document_for_user(db, doc_id, user, need="edit")
    rows = db.execute(
        select(DocumentShare, User)
        .join(User, User.id == DocumentShare.user_id)
        .where(DocumentShare.document_id == doc.id)
        .order_by(DocumentShare.created_at.asc())
    ).all()
    return [
        ShareOut(user_id=u.id, email=u.email, name=u.name, created_at=s.created_at)
        for s, u in rows
    ]


@router.post("/{doc_id}/shares", response_model=ShareOut, status_code=status.HTTP_201_CREATED)
def add_share(
    doc_id: uuid.UUID,
    body: ShareCreateRequest,
    user: User = Depends(require_role("editor", "admin")),
    db: Session = Depends(get_db),
) -> ShareOut:
    """Share a document (view-only) with another user by email."""
    doc = get_document_for_user(db, doc_id, user, need="edit")
    target = db.scalar(select(User).where(User.email == body.email.strip().lower()))
    if target is None or not target.active:
        raise HTTPException(status_code=404, detail="Target user not found")
    if target.id == doc.owner_id:
        raise HTTPException(status_code=400, detail="Document owner already has access")

    existing = db.scalar(
        select(DocumentShare).where(
            DocumentShare.document_id == doc.id,
            DocumentShare.user_id == target.id,
        )
    )
    if existing is not None:
        return ShareOut(
            user_id=target.id,
            email=target.email,
            name=target.name,
            created_at=existing.created_at,
        )

    share = DocumentShare(document_id=doc.id, user_id=target.id)
    db.add(share)
    db.commit()
    db.refresh(share)
    return ShareOut(
        user_id=target.id,
        email=target.email,
        name=target.name,
        created_at=share.created_at,
    )


@router.delete("/{doc_id}/shares/{target_user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_share(
    doc_id: uuid.UUID,
    target_user_id: uuid.UUID,
    user: User = Depends(require_role("editor", "admin")),
    db: Session = Depends(get_db),
) -> Response:
    """Revoke view access for a shared user."""
    doc = get_document_for_user(db, doc_id, user, need="edit")
    share = db.scalar(
        select(DocumentShare).where(
            DocumentShare.document_id == doc.id,
            DocumentShare.user_id == target_user_id,
        )
    )
    if share is not None:
        db.delete(share)
        db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
