import logging
import time
import uuid

from sqlalchemy import delete, select

from app.db.models import Chunk, DocumentFile, DocumentVersion, UsageLog
from app.db.session import SessionLocal
from app.ingestion.chunk import chunk_pages
from app.ingestion.clean import clean_pages
from app.ingestion.parse import ScannedPDFError, parse_document
from app.llm.embeddings import embed_texts

logger = logging.getLogger("redmark.ingestion")


def ingest_version(version_id: uuid.UUID) -> None:
    """Parse, clean, chunk, embed, and atomically replace chunks for a document version."""
    t0 = time.monotonic()
    with SessionLocal() as db:
        version = db.get(DocumentVersion, version_id)
        if version is None:
            return

        doc_file = db.get(DocumentFile, version_id)
        if doc_file is None:
            version.status = "failed"
            version.error = "Source file bytes not found."
            db.commit()
            return

        version.status = "processing"
        version.error = None
        db.commit()

        filename = version.filename or "document"
        raw_bytes = doc_file.data
        document_id = version.document_id
        uploaded_by = version.uploaded_by

    try:
        pages = parse_document(raw_bytes, filename)
        cleaned = clean_pages(pages)
        items = chunk_pages(cleaned, max_chunks=600)
        if not items:
            raise ValueError("No extractable text chunks found in document.")

        embed_inputs = [
            f"{item.heading}\n{item.content}" if item.heading else item.content
            for item in items
        ]
        vectors = embed_texts(embed_inputs, task_type="RETRIEVAL_DOCUMENT", batch_size=50)
        approx_tokens = sum(max(1, len(t) // 4) for t in embed_inputs)

        with SessionLocal() as db:
            version = db.get(DocumentVersion, version_id)
            if version is None:
                return

            # Atomic replace of chunks for this version
            db.execute(delete(Chunk).where(Chunk.version_id == version_id))
            db.add_all(
                [
                    Chunk(
                        version_id=version_id,
                        document_id=document_id,
                        ordinal=item.ordinal,
                        page=item.page,
                        heading=item.heading,
                        content=item.content,
                        embedding=vec,
                    )
                    for item, vec in zip(items, vectors, strict=True)
                ]
            )
            version.page_count = len(pages)
            version.chunk_count = len(items)
            version.status = "ready"
            version.error = None

            db.add(
                UsageLog(
                    user_id=uploaded_by,
                    kind="embed",
                    tokens=approx_tokens,
                )
            )
            db.commit()

        elapsed_ms = int((time.monotonic() - t0) * 1000)
        logger.info(
            "Ingested version_id=%s pages=%d chunks=%d ms=%d",
            version_id,
            len(pages),
            len(items),
            elapsed_ms,
        )
    except ScannedPDFError as exc:
        _mark_failed(version_id, str(exc))
    except Exception as exc:
        logger.exception("Ingestion failed for version_id=%s", version_id)
        _mark_failed(version_id, f"{type(exc).__name__}: {str(exc)[:300]}")


def _mark_failed(version_id: uuid.UUID, message: str) -> None:
    with SessionLocal() as db:
        version = db.get(DocumentVersion, version_id)
        if version is not None:
            version.status = "failed"
            version.error = message
            db.commit()


def requeue_stuck_versions() -> int:
    """Reset any versions stuck in 'processing' back to 'queued' on startup."""
    with SessionLocal() as db:
        stuck = db.scalars(
            select(DocumentVersion).where(DocumentVersion.status == "processing")
        ).all()
        for v in stuck:
            v.status = "queued"
        if stuck:
            db.commit()
        return len(stuck)
