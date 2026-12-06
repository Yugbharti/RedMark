"""Seed demo users (admin, editor, viewer) and ingest the public corpus."""
import argparse
import hashlib
import sys
from datetime import date
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
API_DIR = ROOT_DIR / "api"
CORPUS_DIR = Path(__file__).resolve().parent / "corpus"
sys.path.insert(0, str(API_DIR))

from sqlalchemy import select  # noqa: E402

import app.ingestion.pipeline as pipeline_mod  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.db.models import (  # noqa: E402
    Document,
    DocumentFile,
    DocumentShare,
    DocumentVersion,
    User,
)
from app.db.session import SessionLocal  # noqa: E402
from app.ingestion.pipeline import ingest_version  # noqa: E402
from app.security import hash_password  # noqa: E402

DEMO_PASSWORD = "demo-password-123"


def _hash_vec(text: str, dim: int = 768) -> list[float]:
    v = [0.0] * dim
    for tok in text.lower().split():
        idx = int(hashlib.md5(tok.encode("utf-8")).hexdigest(), 16) % dim
        v[idx] += 1.0
    norm = sum(x * x for x in v) ** 0.5 or 1.0
    return [x / norm for x in v]


def _upsert_user(db, email: str, name: str, role: str) -> User:
    u = db.scalar(select(User).where(User.email == email))
    if u is None:
        u = User(
            email=email,
            name=name,
            password_hash=hash_password(DEMO_PASSWORD),
            role=role,
            active=True,
        )
        db.add(u)
        db.flush()
    else:
        u.role = role
        u.active = True
        u.password_hash = hash_password(DEMO_PASSWORD)
    return u


def _seed_doc(
    db,
    owner: User,
    viewer: User,
    title: str,
    kind: str,
    tags: list[str],
    versions: list[tuple[str, str, date, date | None, bool, str]],
) -> list:
    existing = db.scalar(
        select(Document).where(
            Document.owner_id == owner.id,
            Document.title == title,
            Document.deleted_at.is_(None),
        )
    )
    if existing is not None:
        existing_vs = db.scalars(
            select(DocumentVersion).where(DocumentVersion.document_id == existing.id)
        ).all()
        return [v.id for v in existing_vs if v.status != "ready"]

    doc = Document(owner_id=owner.id, title=title, kind=kind, tags=tags)
    db.add(doc)
    db.flush()

    version_ids = []
    for idx, (fname, label, eff_from, eff_to, is_curr, note) in enumerate(versions, start=1):
        data = (CORPUS_DIR / fname).read_bytes()
        ver = DocumentVersion(
            document_id=doc.id,
            version_number=idx,
            label=label,
            effective_from=eff_from,
            effective_to=eff_to,
            is_current=is_curr,
            filename=fname,
            mime="text/markdown",
            size_bytes=len(data),
            sha256=hashlib.sha256(data).hexdigest(),
            status="queued",
            change_note=note,
            uploaded_by=owner.id,
        )
        db.add(ver)
        db.flush()
        db.add(DocumentFile(version_id=ver.id, data=data))
        version_ids.append(ver.id)

    db.add(DocumentShare(document_id=doc.id, user_id=viewer.id))
    return version_ids


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true", help="Use deterministic embeddings if no Gemini key")
    args = parser.parse_args()

    settings = get_settings()
    has_key = bool(settings.GEMINI_API_KEY and settings.GEMINI_API_KEY != "your-gemini-api-key")
    if args.offline or not has_key:
        print("Using offline deterministic embeddings (set GEMINI_API_KEY for live embeddings).")
        pipeline_mod.embed_texts = (  # type: ignore[assignment]
            lambda texts, task_type="RETRIEVAL_DOCUMENT", batch_size=50: [
                _hash_vec(t, settings.EMBED_DIM) for t in texts
            ]
        )

    with SessionLocal() as db:
        admin = _upsert_user(db, "admin@redmark.demo", "Demo Admin", "admin")
        editor = _upsert_user(db, "editor@redmark.demo", "Demo Editor", "editor")
        viewer = _upsert_user(db, "viewer@redmark.demo", "Demo Viewer", "viewer")

        to_ingest = []
        to_ingest.extend(
            _seed_doc(
                db,
                editor,
                viewer,
                "GitHub Terms of Service",
                "terms",
                ["github", "tos", "legal"],
                [
                    ("tos_v1.md", "2023-12", date(2023, 12, 28), date(2025, 1, 1), False, "Historical 2023 snapshot"),
                    ("tos_v2.md", "current", date(2025, 1, 1), None, True, "Current Terms of Service"),
                ],
            )
        )
        to_ingest.extend(
            _seed_doc(
                db,
                editor,
                viewer,
                "GitHub General Privacy Statement",
                "policy",
                ["github", "privacy", "gdpr"],
                [
                    ("privacy_v1.md", "2024-04", date(2024, 4, 18), date(2025, 1, 1), False, "Historical April 2024 snapshot"),
                    ("privacy_v2.md", "current", date(2025, 1, 1), None, True, "Current Privacy Statement"),
                ],
            )
        )
        to_ingest.extend(
            _seed_doc(
                db,
                editor,
                viewer,
                "GitHub Acceptable Use Policies",
                "policy",
                ["github", "aup", "security"],
                [
                    ("aup_v1.md", "v1", date(2025, 1, 1), None, True, "Initial upload"),
                ],
            )
        )
        db.commit()
        print(f"Seeded demo users ({admin.email}, {editor.email}, {viewer.email}). Versions to ingest: {len(to_ingest)}")

    for vid in to_ingest:
        print(f"Ingesting version {vid}...")
        ingest_version(vid)
    print("Done seeding demo corpus.")


if __name__ == "__main__":
    main()
