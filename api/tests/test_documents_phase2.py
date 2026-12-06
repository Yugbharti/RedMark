import uuid
from datetime import date

from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.db.models import Document, User
from app.db.session import SessionLocal
from app.main import app
from app.security import create_access_token, hash_password


def _cleanup(emails: list[str]) -> None:
    with SessionLocal() as db:
        user_ids = [
            u.id
            for u in db.query(User).filter(User.email.in_(emails)).all()
        ]
        if user_ids:
            db.execute(delete(Document).where(Document.owner_id.in_(user_ids)))
            db.execute(delete(User).where(User.id.in_(user_ids)))
            db.commit()


def test_phase2_upload_library_sharing_and_versions() -> None:
    client = TestClient(app)
    s = uuid.uuid4().hex[:8]
    e1 = f"ed1-{s}@redmark.test"
    e2 = f"ed2-{s}@redmark.test"
    v1 = f"vw1-{s}@redmark.test"

    try:
        with SessionLocal() as db:
            u1 = User(email=e1, name="Editor 1", password_hash=hash_password("pass12345"), role="editor", active=True)
            u2 = User(email=e2, name="Editor 2", password_hash=hash_password("pass12345"), role="editor", active=True)
            uv = User(email=v1, name="Viewer 1", password_hash=hash_password("pass12345"), role="viewer", active=True)
            db.add_all([u1, u2, uv])
            db.commit()
            db.refresh(u1)
            db.refresh(u2)
            db.refresh(uv)
            t1 = create_access_token(u1.id, u1.role)
            t2 = create_access_token(u2.id, u2.role)
            tv = create_access_token(uv.id, uv.role)
            u2_id = str(u2.id)

        pdf_v1 = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n"
        pdf_v2 = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Version 2 >>\nendobj\n"

        # Viewer refused upload (403)
        viewer_up = client.post(
            "/documents",
            headers={"Authorization": f"Bearer {tv}"},
            files={"file": ("test.pdf", pdf_v1, "application/pdf")},
            data={"title": "Viewer Doc", "kind": "policy"},
        )
        assert viewer_up.status_code == 403

        # Bad magic bytes rejected (400)
        bad_magic = client.post(
            "/documents",
            headers={"Authorization": f"Bearer {t1}"},
            files={"file": ("fake.pdf", b"not a pdf", "application/pdf")},
            data={"title": "Fake PDF", "kind": "policy"},
        )
        assert bad_magic.status_code == 400

        # Editor 1 uploads PDF
        up = client.post(
            "/documents",
            headers={"Authorization": f"Bearer {t1}"},
            files={"file": ("nda.pdf", pdf_v1, "application/pdf")},
            data={
                "title": "Vendor NDA",
                "kind": "contract",
                "tags": "nda, vendor",
                "effective_from": "2025-01-01",
            },
        )
        assert up.status_code == 201, up.text
        doc_id = up.json()["id"]
        assert up.json()["current_version"]["version_number"] == 1
        assert up.json()["current_version"]["is_current"] is True

        # Editor 1 sees it in library
        list1 = client.get("/documents", headers={"Authorization": f"Bearer {t1}"})
        assert list1.status_code == 200
        assert any(d["id"] == doc_id for d in list1.json())

        # Editor 2 cannot see it until shared
        list2 = client.get("/documents", headers={"Authorization": f"Bearer {t2}"})
        assert list2.status_code == 200
        assert not any(d["id"] == doc_id for d in list2.json())
        assert client.get(f"/documents/{doc_id}", headers={"Authorization": f"Bearer {t2}"}).status_code == 403
        assert (
            client.get(
                f"/documents/{doc_id}/versions/1/download",
                headers={"Authorization": f"Bearer {t2}"},
            ).status_code
            == 403
        )

        # Share with Editor 2
        share = client.post(
            f"/documents/{doc_id}/shares",
            headers={"Authorization": f"Bearer {t1}"},
            json={"email": e2},
        )
        assert share.status_code == 201

        list2_shared = client.get(
            "/documents?scope=shared", headers={"Authorization": f"Bearer {t2}"}
        )
        assert any(d["id"] == doc_id for d in list2_shared.json())
        dl2 = client.get(
            f"/documents/{doc_id}/versions/1/download",
            headers={"Authorization": f"Bearer {t2}"},
        )
        assert dl2.status_code == 200
        assert dl2.content == pdf_v1

        # Shared user is view-only (cannot delete)
        assert client.delete(f"/documents/{doc_id}", headers={"Authorization": f"Bearer {t2}"}).status_code == 403

        # Duplicate SHA-256 rejected on new version
        dup = client.post(
            f"/documents/{doc_id}/versions",
            headers={"Authorization": f"Bearer {t1}"},
            files={"file": ("nda.pdf", pdf_v1, "application/pdf")},
            data={"effective_from": str(date.today())},
        )
        assert dup.status_code == 409

        # Upload version 2 -> flips current badge
        v2 = client.post(
            f"/documents/{doc_id}/versions",
            headers={"Authorization": f"Bearer {t1}"},
            files={"file": ("nda-v2.pdf", pdf_v2, "application/pdf")},
            data={"effective_from": "2025-06-01", "label": "v2", "change_note": "Updated terms"},
        )
        assert v2.status_code == 201, v2.text
        assert v2.json()["version_number"] == 2
        assert v2.json()["is_current"] is True

        detail = client.get(f"/documents/{doc_id}", headers={"Authorization": f"Bearer {t1}"}).json()
        assert detail["current_version"]["version_number"] == 2
        versions_by_num = {v["version_number"]: v for v in detail["versions"]}
        assert versions_by_num[1]["is_current"] is False
        assert versions_by_num[1]["effective_to"] == "2025-06-01"
        assert versions_by_num[2]["is_current"] is True

        # Unshare & soft delete
        assert (
            client.delete(
                f"/documents/{doc_id}/shares/{u2_id}",
                headers={"Authorization": f"Bearer {t1}"},
            ).status_code
            == 204
        )
        assert (
            client.delete(
                f"/documents/{doc_id}",
                headers={"Authorization": f"Bearer {t1}"},
            ).status_code
            == 204
        )
    finally:
        _cleanup([e1, e2, v1])
