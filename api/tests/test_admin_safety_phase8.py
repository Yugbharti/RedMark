import uuid
from datetime import date

from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.db.models import Document, DocumentFile, DocumentVersion, User
from app.db.session import SessionLocal
from app.main import app
from app.routers import documents as doc_router
from app.security import create_access_token, hash_password


def test_phase8_admin_usage_idor_and_quotas(monkeypatch) -> None:
    client = TestClient(app)
    s = uuid.uuid4().hex[:8]
    admin_email = f"adm8-{s}@redmark.test"
    a_email = f"usera-{s}@redmark.test"
    b_email = f"userb-{s}@redmark.test"

    uid_adm = uid_a = uid_b = None
    try:
        with SessionLocal() as db:
            u_adm = User(email=admin_email, name="Admin", password_hash=hash_password("pass12345"), role="admin", active=True)
            u_a = User(email=a_email, name="User A", password_hash=hash_password("pass12345"), role="editor", active=True)
            u_b = User(email=b_email, name="User B", password_hash=hash_password("pass12345"), role="editor", active=True)
            db.add_all([u_adm, u_a, u_b])
            db.commit()
            db.refresh(u_adm)
            db.refresh(u_a)
            db.refresh(u_b)
            uid_adm, uid_a, uid_b = u_adm.id, u_a.id, u_b.id

            t_adm = create_access_token(u_adm.id, u_adm.role)
            t_a = create_access_token(u_a.id, u_a.role)
            t_b = create_access_token(u_b.id, u_b.role)

            doc = Document(owner_id=u_a.id, title="User A Secret", kind="contract", tags=[])
            db.add(doc)
            db.flush()
            ver = DocumentVersion(
                document_id=doc.id,
                version_number=1,
                label="v1",
                effective_from=date(2025, 1, 1),
                is_current=True,
                size_bytes=120,
                status="ready",
                uploaded_by=u_a.id,
            )
            db.add(ver)
            db.flush()
            db.add(DocumentFile(version_id=ver.id, data=b"secret content"))
            db.commit()
            doc_id = str(doc.id)

        # 1. Admin endpoints: forbidden for non-admin, accessible for admin
        assert client.get("/admin/usage", headers={"Authorization": f"Bearer {t_a}"}).status_code == 403
        assert client.get("/admin/documents", headers={"Authorization": f"Bearer {t_a}"}).status_code == 403

        r_usage = client.get("/admin/usage", headers={"Authorization": f"Bearer {t_adm}"})
        assert r_usage.status_code == 200
        assert r_usage.json()["db_size_bytes"] > 0
        assert r_usage.json()["db_limit_bytes"] == 1024 * 1024 * 1024

        r_docs = client.get("/admin/documents", headers={"Authorization": f"Bearer {t_adm}"})
        assert r_docs.status_code == 200
        assert any(d["id"] == doc_id for d in r_docs.json())

        # 2. IDOR checks: User B cannot access or mutate User A's document
        h_b = {"Authorization": f"Bearer {t_b}"}
        assert client.get(f"/documents/{doc_id}", headers=h_b).status_code == 403
        assert client.get(f"/documents/{doc_id}/versions/1/download", headers=h_b).status_code == 403
        assert client.get(f"/documents/{doc_id}/versions/1/pages/1", headers=h_b).status_code == 403
        assert client.post(f"/documents/{doc_id}/versions/1/reprocess", headers=h_b).status_code == 403
        assert client.post(f"/documents/{doc_id}/versions/1/make-current", headers=h_b).status_code == 403
        assert client.get(f"/documents/{doc_id}/shares", headers=h_b).status_code == 403
        assert client.post(f"/documents/{doc_id}/shares", headers=h_b, json={"email": b_email}).status_code == 403
        assert client.delete(f"/documents/{doc_id}/shares/{uid_a}", headers=h_b).status_code == 403
        assert client.delete(f"/documents/{doc_id}", headers=h_b).status_code == 403
        assert client.post("/compare", headers=h_b, json={"document_id": doc_id, "from_version": 1, "to_version": 1}).status_code == 403
        assert client.post(
            f"/documents/{doc_id}/versions",
            headers=h_b,
            files={"file": ("hack.txt", b"hacked text", "text/plain")},
        ).status_code == 403

        # 3. Per-user document cap refusal
        monkeypatch.setattr(doc_router.settings, "MAX_DOCS_PER_USER", 1)
        r_cap = client.post(
            "/documents",
            headers={"Authorization": f"Bearer {t_a}"},
            files={"file": ("second.txt", b"hello world", "text/plain")},
            data={"title": "Second Doc"},
        )
        assert r_cap.status_code == 403

        # 4. Per-user storage quota refusal
        monkeypatch.setattr(doc_router.settings, "MAX_DOCS_PER_USER", 20)
        monkeypatch.setattr(doc_router.settings, "MAX_STORAGE_MB_PER_USER", 0)
        r_quota = client.post(
            "/documents",
            headers={"Authorization": f"Bearer {t_a}"},
            files={"file": ("over.txt", b"hello world", "text/plain")},
            data={"title": "Over Quota"},
        )
        assert r_quota.status_code == 403

        # 5. Global DB 85% storage guard refusal (507)
        monkeypatch.setattr(doc_router.settings, "DB_STORAGE_LIMIT_MB", 1)
        r_guard = client.post(
            "/documents",
            headers={"Authorization": f"Bearer {t_a}"},
            files={"file": ("guard.txt", b"hello world", "text/plain")},
            data={"title": "Over DB Limit"},
        )
        assert r_guard.status_code == 507
    finally:
        with SessionLocal() as db:
            uids = [u for u in (uid_adm, uid_a, uid_b) if u is not None]
            if uids:
                db.execute(delete(Document).where(Document.owner_id.in_(uids)))
                db.execute(delete(User).where(User.id.in_(uids)))
                db.commit()
