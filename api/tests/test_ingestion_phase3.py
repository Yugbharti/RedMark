import uuid

from fastapi.testclient import TestClient
from sqlalchemy import delete, select, text

from app.config import get_settings
from app.db.models import Chunk, Document, DocumentVersion, User
from app.db.session import SessionLocal
from app.ingestion.chunk import chunk_pages
from app.ingestion.clean import clean_pages
from app.ingestion.pipeline import ingest_version
from app.main import app
from app.security import create_access_token, hash_password


def _build_pdf(page_texts: list[str]) -> bytes:
    """Build a minimal valid multi-page PDF with extractable text on every page."""
    objects: list[bytes] = []

    # 1: Catalog, 2: Pages, 3: Font
    num_pages = len(page_texts)
    kid_refs = " ".join(f"{4 + i * 2} 0 R" for i in range(num_pages))
    objects.append(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")
    objects.append(f"2 0 obj\n<< /Type /Pages /Kids [{kid_refs}] /Count {num_pages} >>\nendobj\n".encode())
    objects.append(b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n")

    for i, txt in enumerate(page_texts):
        page_obj_id = 4 + i * 2
        stream_obj_id = 5 + i * 2
        safe = txt.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        stream = f"BT /F1 12 Tf 72 720 Td ({safe}) Tj ET".encode("latin-1", errors="replace")
        objects.append(
            f"{page_obj_id} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {stream_obj_id} 0 R >>\nendobj\n".encode()
        )
        objects.append(
            f"{stream_obj_id} 0 obj\n<< /Length {len(stream)} >>\nstream\n".encode()
            + stream
            + b"\nendstream\nendobj\n"
        )

    out = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for obj in objects:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n".encode())
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode())
    out.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode()
    )
    return bytes(out)


def test_clean_and_chunk_page_numbers_and_overlap() -> None:
    pages = [
        "ACME Corp Confidential\n1. Scope\n" + ("Alpha clause details. " * 60),
        "ACME Corp Confidential\n2. Payment Terms\n" + ("Invoices are due within 30 days. " * 20),
        "ACME Corp Confidential\n3. Termination\n" + ("Either party may terminate with 60 days notice. " * 20),
    ]
    cleaned = clean_pages(pages)
    assert all("ACME Corp Confidential" not in p for p in cleaned)

    chunks = chunk_pages(cleaned)
    assert len(chunks) >= 4
    assert chunks[0].page == 1
    assert chunks[0].heading == "1. Scope"
    # Verify overlap on page 1 when multiple chunks exist on page 1
    p1_chunks = [c for c in chunks if c.page == 1]
    assert len(p1_chunks) >= 2
    assert p1_chunks[0].content[-40:] in p1_chunks[1].content
    assert any(c.page == 2 and c.heading == "2. Payment Terms" for c in chunks)
    assert any(c.page == 3 and c.heading == "3. Termination" for c in chunks)


def test_phase3_ingestion_scanned_and_30_page_pdf(monkeypatch) -> None:
    settings = get_settings()
    client = TestClient(app)
    s = uuid.uuid4().hex[:8]
    email = f"ingest-{s}@redmark.test"

    # If GEMINI_API_KEY is not set in .env, fall back to deterministic 768-dim vectors
    use_live_gemini = bool(
        settings.GEMINI_API_KEY and settings.GEMINI_API_KEY != "your-gemini-api-key"
    )
    if not use_live_gemini:
        monkeypatch.setattr(
            "app.ingestion.pipeline.embed_texts",
            lambda texts, task_type="RETRIEVAL_DOCUMENT", batch_size=50: [
                [0.01] * settings.EMBED_DIM for _ in texts
            ],
        )

    try:
        with SessionLocal() as db:
            u = User(
                email=email,
                name="Ingest Tester",
                password_hash=hash_password("pass12345"),
                role="editor",
                active=True,
            )
            db.add(u)
            db.commit()
            db.refresh(u)
            token = create_access_token(u.id, u.role)
            uid = u.id

        # 1. Scanned PDF (blank page) -> status=failed with clear message
        scanned_pdf = _build_pdf([""])
        r_scan = client.post(
            "/documents",
            headers={"Authorization": f"Bearer {token}"},
            files={"file": ("scanned.pdf", scanned_pdf, "application/pdf")},
            data={"title": "Scanned Doc", "kind": "other"},
        )
        assert r_scan.status_code == 201
        scan_vid = uuid.UUID(r_scan.json()["current_version"]["id"])
        ingest_version(scan_vid)

        with SessionLocal() as db:
            sv = db.get(DocumentVersion, scan_vid)
            assert sv is not None
            assert sv.status == "failed"
            assert sv.error == "Scanned PDFs are not supported."

        # 2. 30-page real PDF -> ready, correct page numbers, 768-dim vectors, idempotent reprocess
        pages_30 = [
            f"Section {i}. Policy terms for page {i} require 30 days notice and compliance review."
            for i in range(1, 31)
        ]
        pdf_30 = _build_pdf(pages_30)
        r_30 = client.post(
            "/documents",
            headers={"Authorization": f"Bearer {token}"},
            files={"file": ("policy30.pdf", pdf_30, "application/pdf")},
            data={"title": "30 Page Policy", "kind": "policy"},
        )
        assert r_30.status_code == 201
        doc_id = r_30.json()["id"]
        vid_30 = uuid.UUID(r_30.json()["current_version"]["id"])

        # Run ingestion twice (reprocess) and verify no duplicate chunks
        ingest_version(vid_30)
        ingest_version(vid_30)

        with SessionLocal() as db:
            v30 = db.get(DocumentVersion, vid_30)
            assert v30 is not None
            assert v30.status == "ready", v30.error
            assert v30.page_count == 30
            assert v30.chunk_count == 30

            rows = db.scalars(
                select(Chunk).where(Chunk.version_id == vid_30).order_by(Chunk.ordinal.asc())
            ).all()
            assert len(rows) == 30
            # Spot-check 10 pages
            for p in [1, 3, 6, 10, 14, 18, 21, 25, 28, 30]:
                assert rows[p - 1].page == p
                assert f"page {p}" in rows[p - 1].content

            dim = db.execute(
                text("SELECT vector_dims(embedding) FROM chunks WHERE version_id = :vid LIMIT 1"),
                {"vid": str(vid_30)},
            ).scalar()
            assert dim == 768

        # Also test reprocess endpoint returns queued
        rep = client.post(
            f"/documents/{doc_id}/versions/1/reprocess",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert rep.status_code == 200
        assert rep.json()["status"] in ("queued", "processing", "ready")
    finally:
        with SessionLocal() as db:
            db.execute(delete(Document).where(Document.owner_id == uid))
            db.execute(delete(User).where(User.id == uid))
            db.commit()
