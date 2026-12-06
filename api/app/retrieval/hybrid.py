import html
import re
import uuid
from datetime import date
from typing import Literal

from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.db.models import User
from app.llm.embeddings import embed_query

VersionMode = Literal["current", "as_of", "all"]

_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has",
    "he", "in", "is", "it", "its", "of", "on", "or", "that", "the", "to",
    "was", "were", "will", "with", "what", "when", "where", "which", "who",
}


class SearchResult(BaseModel):
    chunk_id: int
    document_id: uuid.UUID
    version_id: uuid.UUID
    version_number: int
    document_title: str
    kind: str | None
    version_label: str | None
    effective_from: date
    effective_to: date | None
    is_current: bool
    page: int | None
    heading: str | None
    content: str
    snippet: str
    score: float


def _format_vec(vec: list[float]) -> str:
    return "[" + ",".join(f"{x:.8f}" for x in vec) + "]"


def build_snippet(content: str, query: str, max_len: int = 320) -> str:
    """Create an HTML-escaped snippet with <mark> highlights for matched query terms."""
    tokens = [
        t
        for t in re.findall(r"[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*", query)
        if len(t) >= 2 and t.lower() not in _STOPWORDS
    ]
    text_clean = " ".join(content.split())

    start = 0
    if tokens:
        pattern = re.compile(
            "|".join(re.escape(t) for t in sorted(tokens, key=len, reverse=True)),
            re.IGNORECASE,
        )
        m = pattern.search(text_clean)
        if m and m.start() > 80:
            start = max(0, m.start() - 60)
    else:
        pattern = None

    excerpt = text_clean[start : start + max_len]
    if start > 0:
        excerpt = "..." + excerpt
    if start + max_len < len(text_clean):
        excerpt = excerpt + "..."

    escaped = html.escape(excerpt)
    if pattern is None:
        return escaped
    return pattern.sub(lambda match: f"<mark>{match.group(0)}</mark>", escaped)


def hybrid_search(
    db: Session,
    user: User,
    query: str,
    mode: VersionMode = "current",
    as_of: date | None = None,
    document_ids: list[uuid.UUID] | None = None,
    kind: str | None = None,
    limit: int = 8,
    query_vec: list[float] | None = None,
) -> list[SearchResult]:
    """Run version-aware hybrid search (pgvector HNSW + Postgres FTS + RRF) with SQL permissions."""
    q = query.strip()
    if not q:
        return []

    if mode == "as_of" and as_of is None:
        raise ValueError("as_of date is required when mode='as_of'")

    vec = query_vec if query_vec is not None else embed_query(q)
    vec_literal = _format_vec(vec)

    doc_ids_param = [str(d) for d in document_ids] if document_ids else None
    kind_param = kind.strip() if kind else None

    sql = text(
        """
        WITH allowed AS (
            SELECT
                v.id AS version_id,
                v.version_number,
                v.label AS version_label,
                v.effective_from,
                v.effective_to,
                v.is_current,
                d.title AS document_title,
                d.kind AS kind
            FROM document_versions v
            JOIN documents d ON d.id = v.document_id AND d.deleted_at IS NULL
            WHERE v.status = 'ready'
              AND (
                  d.owner_id = CAST(:uid AS uuid)
                  OR :is_admin
                  OR EXISTS (
                      SELECT 1 FROM document_shares s
                      WHERE s.document_id = d.id AND s.user_id = CAST(:uid AS uuid)
                  )
              )
              AND (
                  CASE :mode
                      WHEN 'current' THEN v.is_current
                      WHEN 'as_of' THEN v.effective_from <= CAST(:as_of AS date)
                                    AND (v.effective_to IS NULL OR v.effective_to > CAST(:as_of AS date))
                      ELSE true
                  END
              )
              AND (:has_doc_ids = false OR d.id = ANY(CAST(:doc_ids AS uuid[])))
              AND (CAST(:kind AS text) IS NULL OR d.kind = CAST(:kind AS text))
        ),
        vec AS (
            SELECT c.id, row_number() OVER (ORDER BY c.embedding <=> CAST(:qvec AS vector)) AS r
            FROM chunks c
            JOIN allowed a ON a.version_id = c.version_id
            WHERE c.embedding IS NOT NULL
            ORDER BY c.embedding <=> CAST(:qvec AS vector)
            LIMIT 30
        ),
        fts AS (
            SELECT c.id, row_number() OVER (ORDER BY ts_rank_cd(c.tsv, q) DESC) AS r
            FROM chunks c
            JOIN allowed a ON a.version_id = c.version_id,
                 websearch_to_tsquery('english', :qtext) q
            WHERE c.tsv @@ q
            ORDER BY ts_rank_cd(c.tsv, q) DESC
            LIMIT 30
        )
        SELECT
            c.id AS chunk_id,
            c.document_id,
            c.version_id,
            a.version_number,
            a.document_title,
            a.kind,
            a.version_label,
            a.effective_from,
            a.effective_to,
            a.is_current,
            c.page,
            c.heading,
            c.content,
            COALESCE(1.0 / (60 + vec.r), 0.0) + COALESCE(1.0 / (60 + fts.r), 0.0) AS score
        FROM chunks c
        JOIN allowed a ON a.version_id = c.version_id
        LEFT JOIN vec ON vec.id = c.id
        LEFT JOIN fts ON fts.id = c.id
        WHERE vec.id IS NOT NULL OR fts.id IS NOT NULL
        ORDER BY score DESC
        LIMIT :limit
        """
    )

    rows = db.execute(
        sql,
        {
            "uid": str(user.id),
            "is_admin": user.role == "admin",
            "mode": mode,
            "as_of": as_of,
            "has_doc_ids": bool(doc_ids_param),
            "doc_ids": doc_ids_param or [],
            "kind": kind_param,
            "qvec": vec_literal,
            "qtext": q,
            "limit": limit,
        },
    ).mappings().all()

    return [
        SearchResult(
            chunk_id=int(r["chunk_id"]),
            document_id=r["document_id"],
            version_id=r["version_id"],
            version_number=int(r["version_number"]),
            document_title=r["document_title"],
            kind=r["kind"],
            version_label=r["version_label"],
            effective_from=r["effective_from"],
            effective_to=r["effective_to"],
            is_current=bool(r["is_current"]),
            page=r["page"],
            heading=r["heading"],
            content=r["content"],
            snippet=build_snippet(r["content"], q),
            score=float(r["score"]),
        )
        for r in rows
    ]
