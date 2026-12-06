import difflib
import uuid
from datetime import date

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.agent.schemas import VerifiedCitation
from app.db.models import Chunk, Document, DocumentShare, DocumentVersion, User
from app.retrieval.hybrid import SearchResult, VersionMode, hybrid_search


def search_documents(
    db: Session,
    user: User,
    query: str,
    mode: VersionMode = "current",
    as_of: date | None = None,
    document_ids: list[uuid.UUID] | None = None,
    limit: int = 8,
) -> list[SearchResult]:
    return hybrid_search(
        db=db,
        user=user,
        query=query,
        mode=mode,
        as_of=as_of,
        document_ids=document_ids,
        limit=limit,
    )


def list_my_documents(db: Session, user: User) -> list[dict]:
    stmt = select(Document).where(Document.deleted_at.is_(None))
    if user.role != "admin":
        shared_ids = select(DocumentShare.document_id).where(DocumentShare.user_id == user.id)
        stmt = stmt.where(or_(Document.owner_id == user.id, Document.id.in_(shared_ids)))

    docs = db.scalars(stmt.order_by(Document.created_at.desc()).limit(50)).all()
    if not docs:
        return []

    doc_ids = [d.id for d in docs]
    current_versions = {
        v.document_id: v
        for v in db.scalars(
            select(DocumentVersion).where(
                DocumentVersion.document_id.in_(doc_ids),
                DocumentVersion.is_current.is_(True),
            )
        ).all()
    }

    out: list[dict] = []
    for d in docs:
        cv = current_versions.get(d.id)
        out.append(
            {
                "id": str(d.id),
                "title": d.title,
                "kind": d.kind,
                "current_version": cv.version_number if cv else None,
                "version_label": cv.label if cv else None,
                "effective_from": str(cv.effective_from) if cv else None,
                "status": cv.status if cv else None,
            }
        )
    return out


def get_versions(db: Session, user: User, document_id: uuid.UUID) -> list[dict]:
    doc = db.scalar(
        select(Document).where(Document.id == document_id, Document.deleted_at.is_(None))
    )
    if doc is None:
        return []
    if user.role != "admin" and doc.owner_id != user.id:
        shared = db.scalar(
            select(DocumentShare).where(
                DocumentShare.document_id == doc.id,
                DocumentShare.user_id == user.id,
            )
        )
        if shared is None:
            return []

    versions = db.scalars(
        select(DocumentVersion)
        .where(DocumentVersion.document_id == doc.id)
        .order_by(DocumentVersion.version_number.asc())
    ).all()
    return [
        {
            "version_number": v.version_number,
            "label": v.label,
            "effective_from": str(v.effective_from),
            "effective_to": str(v.effective_to) if v.effective_to else None,
            "is_current": v.is_current,
            "status": v.status,
        }
        for v in versions
    ]


def compare_versions_tool(
    db: Session,
    user: User,
    document_hint: str | None = None,
    from_version: int | None = None,
    to_version: int | None = None,
) -> tuple[str, list[VerifiedCitation]]:
    """Find an accessible document and diff two versions with verified citations."""
    docs = list_my_documents(db, user)
    if not docs:
        return "You have no documents in your library to compare.", []

    target = None
    if document_hint:
        hint = document_hint.lower().strip()
        for d in docs:
            if hint in d["title"].lower():
                target = d
                break
    if target is None:
        target = docs[0]

    doc_uuid = uuid.UUID(target["id"])
    versions = db.scalars(
        select(DocumentVersion)
        .where(DocumentVersion.document_id == doc_uuid)
        .order_by(DocumentVersion.version_number.asc())
    ).all()
    if len(versions) < 2:
        return f'"{target["title"]}" only has {len(versions)} version(s); at least 2 are required to compare.', []

    v_from = (
        next((v for v in versions if v.version_number == from_version), None)
        if from_version
        else versions[-2]
    )
    v_to = (
        next((v for v in versions if v.version_number == to_version), None)
        if to_version
        else versions[-1]
    )
    if v_from is None or v_to is None:
        return f'Requested versions not found for "{target["title"]}".', []

    c_from = db.scalars(
        select(Chunk).where(Chunk.version_id == v_from.id).order_by(Chunk.ordinal.asc())
    ).all()
    c_to = db.scalars(
        select(Chunk).where(Chunk.version_id == v_to.id).order_by(Chunk.ordinal.asc())
    ).all()

    text_from = [c.content for c in c_from]
    text_to = [c.content for c in c_to]
    diff_lines = list(
        difflib.unified_diff(
            text_from,
            text_to,
            fromfile=v_from.label or f"v{v_from.version_number}",
            tofile=v_to.label or f"v{v_to.version_number}",
            lineterm="",
            n=0,
        )
    )

    if not diff_lines:
        return (
            f'No text differences found between {v_from.label or f"v{v_from.version_number}"} '
            f'and {v_to.label or f"v{v_to.version_number}"} of "{target["title"]}".',
            [],
        )

    summary_lines = [
        f'Comparison for "{target["title"]}" ({v_from.label or f"v{v_from.version_number}"} → {v_to.label or f"v{v_to.version_number}"}):'
    ]
    for line in diff_lines[:12]:
        if line.startswith(("---", "+++", "@@")):
            continue
        summary_lines.append(line[:240])

    citations: list[VerifiedCitation] = []
    if c_from:
        citations.append(
            VerifiedCitation(
                index=1,
                passage_id="P1",
                chunk_id=c_from[0].id,
                document_id=doc_uuid,
                document_title=target["title"],
                version_number=v_from.version_number,
                version_label=v_from.label,
                effective_from=v_from.effective_from,
                is_current=v_from.is_current,
                page=c_from[0].page,
                heading=c_from[0].heading,
                quote=c_from[0].content[:200],
                claim_text=f"From {v_from.label or f'v{v_from.version_number}'}",
            )
        )
    if c_to:
        citations.append(
            VerifiedCitation(
                index=len(citations) + 1,
                passage_id=f"P{len(citations) + 1}",
                chunk_id=c_to[0].id,
                document_id=doc_uuid,
                document_title=target["title"],
                version_number=v_to.version_number,
                version_label=v_to.label,
                effective_from=v_to.effective_from,
                is_current=v_to.is_current,
                page=c_to[0].page,
                heading=c_to[0].heading,
                quote=c_to[0].content[:200],
                claim_text=f"To {v_to.label or f'v{v_to.version_number}'}",
            )
        )

    return "\n".join(summary_lines), citations
