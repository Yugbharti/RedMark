import uuid
from datetime import date

from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.compare.diff import CompareSummaryOut, SummaryItemIn
from app.db.models import Chunk, Document, DocumentVersion, UsageLog, User
from app.db.session import SessionLocal
from app.llm.base import LLMClient
from app.main import app
from app.security import create_access_token, hash_password


def test_phase7_compare_numeric_diff_summary_and_make_current(monkeypatch) -> None:
    client = TestClient(app)
    s = uuid.uuid4().hex[:8]
    email = f"compare-{s}@redmark.test"

    def _fake_generate_json(self, prompt, schema, system_prompt=None, temperature=0.1):
        assert schema is CompareSummaryOut
        return (
            CompareSummaryOut(
                items=[
                    SummaryItemIn(
                        what_changed="Notice period increased from 30 days to 60 days.",
                        old_quote="30 days written notice",
                        new_quote="60 days written notice",
                        page_from=2,
                        page_to=2,
                    ),
                    SummaryItemIn(
                        what_changed="Hallucinated clause that should be dropped.",
                        old_quote="999 days fabricated quote",
                        new_quote="60 days written notice",
                        page_from=2,
                        page_to=2,
                    ),
                ]
            ),
            "gemini",
            40,
        )

    monkeypatch.setattr(LLMClient, "generate_json", _fake_generate_json)

    uid = None
    try:
        with SessionLocal() as db:
            u = User(
                email=email,
                name="Compare Tester",
                password_hash=hash_password("pass12345"),
                role="editor",
                active=True,
            )
            db.add(u)
            db.commit()
            db.refresh(u)
            uid = u.id
            token = create_access_token(u.id, u.role)

            doc = Document(owner_id=u.id, title="MSA", kind="contract", tags=["msa"])
            db.add(doc)
            db.flush()

            v1 = DocumentVersion(
                document_id=doc.id,
                version_number=1,
                label="v1",
                effective_from=date(2024, 1, 1),
                effective_to=date(2025, 1, 1),
                is_current=False,
                status="ready",
                uploaded_by=u.id,
            )
            v2 = DocumentVersion(
                document_id=doc.id,
                version_number=2,
                label="v2",
                effective_from=date(2025, 1, 1),
                is_current=True,
                status="ready",
                uploaded_by=u.id,
            )
            db.add_all([v1, v2])
            db.flush()

            db.add_all(
                [
                    Chunk(
                        version_id=v1.id,
                        document_id=doc.id,
                        ordinal=1,
                        page=1,
                        heading="1. Definitions",
                        content="Agreement means this Master Services Agreement.",
                    ),
                    Chunk(
                        version_id=v1.id,
                        document_id=doc.id,
                        ordinal=2,
                        page=2,
                        heading="4.2 Termination",
                        content="Termination requires 30 days written notice and $1,000 fee.",
                    ),
                    Chunk(
                        version_id=v2.id,
                        document_id=doc.id,
                        ordinal=1,
                        page=1,
                        heading="1. Definitions",
                        content="Agreement means this Master Services Agreement.",
                    ),
                    Chunk(
                        version_id=v2.id,
                        document_id=doc.id,
                        ordinal=2,
                        page=2,
                        heading="4.2 Termination",
                        content="Termination requires 60 days written notice and $2,500 fee.",
                    ),
                ]
            )
            db.commit()
            doc_id = str(doc.id)

        # 1. Word-level & numeric diff
        r_cmp = client.post(
            "/compare",
            headers={"Authorization": f"Bearer {token}"},
            json={"document_id": doc_id, "from_version": 1, "to_version": 2},
        )
        assert r_cmp.status_code == 200, r_cmp.text
        changes = r_cmp.json()["changes"]
        assert len(changes) == 1
        chg = changes[0]
        assert any("30" in n and "60" in n for n in chg["numeric_changes"])
        assert any(seg["is_numeric"] and seg["kind"] == "delete" for seg in chg["old_segments"])
        assert any(seg["is_numeric"] and seg["kind"] == "insert" for seg in chg["new_segments"])

        # 2. Summary verifies quotes and drops fabricated quote
        r_sum = client.post(
            "/compare/summary",
            headers={"Authorization": f"Bearer {token}"},
            json={"document_id": doc_id, "from_version": 1, "to_version": 2},
        )
        assert r_sum.status_code == 200, r_sum.text
        items = r_sum.json()
        assert len(items) == 1
        assert items[0]["old_quote"] == "30 days written notice"
        assert items[0]["new_quote"] == "60 days written notice"

        # 3. Make v1 current again
        r_mc = client.post(
            f"/documents/{doc_id}/versions/1/make-current",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert r_mc.status_code == 200
        assert r_mc.json()["is_current"] is True
    finally:
        if uid is not None:
            with SessionLocal() as db:
                db.execute(delete(UsageLog).where(UsageLog.user_id == uid))
                db.execute(delete(Document).where(Document.owner_id == uid))
                db.execute(delete(User).where(User.id == uid))
                db.commit()
