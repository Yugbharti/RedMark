import uuid
from datetime import date

from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.config import get_settings
from app.db.models import Chunk, Document, DocumentVersion, User
from app.db.session import SessionLocal
from app.main import app
from app.security import create_access_token, hash_password


def _unit_vec(index: int, dim: int = 768) -> list[float]:
    v = [0.0] * dim
    v[index] = 1.0
    return v


def test_phase4_hybrid_search_versions_and_isolation(monkeypatch) -> None:
    settings = get_settings()
    client = TestClient(app)
    s = uuid.uuid4().hex[:8]
    e1 = f"search1-{s}@redmark.test"
    e2 = f"search2-{s}@redmark.test"

    # Deterministic query embeddings so we can test vector similarity + FTS + RRF reliably
    def _fake_embed_query(q: str) -> list[float]:
        ql = q.lower()
        if "paraphrase" in ql or "termination" in ql:
            return _unit_vec(1, settings.EMBED_DIM)
        if "private" in ql:
            return _unit_vec(2, settings.EMBED_DIM)
        return _unit_vec(0, settings.EMBED_DIM)

    monkeypatch.setattr("app.retrieval.hybrid.embed_query", _fake_embed_query)

    uid1 = None
    uid2 = None
    try:
        with SessionLocal() as db:
            u1 = User(email=e1, name="Owner", password_hash=hash_password("pass12345"), role="editor", active=True)
            u2 = User(email=e2, name="Other", password_hash=hash_password("pass12345"), role="editor", active=True)
            db.add_all([u1, u2])
            db.commit()
            db.refresh(u1)
            db.refresh(u2)
            uid1, uid2 = u1.id, u2.id
            t1 = create_access_token(u1.id, u1.role)
            t2 = create_access_token(u2.id, u2.role)

            # Document 1 owned by u1 with v1 (2024-01-01 -> 2025-01-01) and v2 (2025-01-01 -> present, current)
            doc1 = Document(owner_id=u1.id, title="Master Services Agreement", kind="contract", tags=["msa"])
            db.add(doc1)
            db.flush()

            v1 = DocumentVersion(
                document_id=doc1.id,
                version_number=1,
                label="v1",
                effective_from=date(2024, 1, 1),
                effective_to=date(2025, 1, 1),
                is_current=False,
                status="ready",
                uploaded_by=u1.id,
            )
            v2 = DocumentVersion(
                document_id=doc1.id,
                version_number=2,
                label="v2",
                effective_from=date(2025, 1, 1),
                effective_to=None,
                is_current=True,
                status="ready",
                uploaded_by=u1.id,
            )
            db.add_all([v1, v2])
            db.flush()

            c_v1 = Chunk(
                version_id=v1.id,
                document_id=doc1.id,
                ordinal=1,
                page=4,
                heading="Section 4.2",
                content="Section 4.2 Termination requires 30 days written notice before renewal.",
                embedding=_unit_vec(1, settings.EMBED_DIM),
            )
            c_v2 = Chunk(
                version_id=v2.id,
                document_id=doc1.id,
                ordinal=1,
                page=5,
                heading="Section 4.2",
                content="Section 4.2 Termination requires 60 days written notice before renewal.",
                embedding=_unit_vec(1, settings.EMBED_DIM),
            )

            # Private document owned by u2
            doc2 = Document(owner_id=u2.id, title="Private Secret", kind="policy", tags=[])
            db.add(doc2)
            db.flush()
            v_priv = DocumentVersion(
                document_id=doc2.id,
                version_number=1,
                label="v1",
                effective_from=date(2025, 1, 1),
                is_current=True,
                status="ready",
                uploaded_by=u2.id,
            )
            db.add(v_priv)
            db.flush()
            c_priv = Chunk(
                version_id=v_priv.id,
                document_id=doc2.id,
                ordinal=1,
                page=1,
                heading="Confidential",
                content="Private Secret clause: 30 days and Section 4.2.",
                embedding=_unit_vec(2, settings.EMBED_DIM),
            )
            db.add_all([c_v1, c_v2, c_priv])
            db.commit()
            doc1_id = str(doc1.id)

        # 1. Keyword search ("30 days", "Section 4.2") in mode='all' finds v1
        r_kw = client.post(
            "/search",
            headers={"Authorization": f"Bearer {t1}"},
            json={"query": "30 days", "mode": "all"},
        )
        assert r_kw.status_code == 200, r_kw.text
        kw_hits = r_kw.json()
        assert any("30 days" in h["content"] and h["version_number"] == 1 for h in kw_hits)
        assert all(h["document_id"] == doc1_id for h in kw_hits)

        # 2. Vector paraphrase search in mode='current' returns only v2 (current)
        r_vec = client.post(
            "/search",
            headers={"Authorization": f"Bearer {t1}"},
            json={"query": "paraphrase ending the contract", "mode": "current"},
        )
        assert r_vec.status_code == 200
        vec_hits = r_vec.json()
        assert len(vec_hits) >= 1
        assert all(h["version_number"] == 2 and h["is_current"] is True for h in vec_hits)

        # 3. As-of date before v2 returns ONLY v1
        r_asof = client.post(
            "/search",
            headers={"Authorization": f"Bearer {t1}"},
            json={"query": "Section 4.2", "mode": "as_of", "as_of": "2024-06-15"},
        )
        assert r_asof.status_code == 200
        asof_hits = r_asof.json()
        assert len(asof_hits) == 1
        assert asof_hits[0]["version_number"] == 1
        assert asof_hits[0]["is_current"] is False
        assert "30 days" in asof_hits[0]["content"]

        # 4. Permission isolation: u1 never sees u2's private doc, and u2 never sees u1's doc
        r_iso_1 = client.post(
            "/search",
            headers={"Authorization": f"Bearer {t1}"},
            json={"query": "Private Secret", "mode": "all"},
        )
        assert r_iso_1.status_code == 200
        assert not any("Private Secret" in h["content"] for h in r_iso_1.json())

        r_iso_2 = client.post(
            "/search",
            headers={"Authorization": f"Bearer {t2}"},
            json={"query": "Section 4.2", "mode": "all"},
        )
        assert r_iso_2.status_code == 200
        assert all(h["document_id"] != doc1_id for h in r_iso_2.json())

        # 5. Page viewer endpoint returns extracted text for page 4 of v1
        r_page = client.get(
            f"/documents/{doc1_id}/versions/1/pages/4",
            headers={"Authorization": f"Bearer {t1}"},
        )
        assert r_page.status_code == 200
        assert "30 days" in r_page.json()["chunks"][0]["content"]
    finally:
        with SessionLocal() as db:
            uids = [u for u in (uid1, uid2) if u is not None]
            if uids:
                db.execute(delete(Document).where(Document.owner_id.in_(uids)))
                db.execute(delete(User).where(User.id.in_(uids)))
                db.commit()
