import uuid

from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.db.models import User
from app.db.session import SessionLocal
from app.deps import require_role
from app.main import app
from app.security import create_access_token, hash_password, login_rate_limiter


@app.get("/_test/editor-only")
def _editor_only_probe(user: User = Depends(require_role("editor", "admin"))):
    return {"ok": True, "role": user.role}


def _cleanup_emails(emails: list[str]) -> None:
    with SessionLocal() as db:
        db.execute(delete(User).where(User.email.in_(emails)))
        db.commit()


def test_phase1_auth_roles_and_inactive_user() -> None:
    login_rate_limiter.reset()
    client = TestClient(app)
    suffix = uuid.uuid4().hex[:8]
    editor_email = f"editor-{suffix}@redmark.test"
    admin_email = f"admin-{suffix}@redmark.test"

    try:
        # Password < 8 chars rejected
        bad_reg = client.post(
            "/auth/register",
            json={"email": editor_email, "name": "Short", "password": "short"},
        )
        assert bad_reg.status_code == 422

        # Register creates editor
        reg = client.post(
            "/auth/register",
            json={"email": editor_email, "name": "Editor User", "password": "password123"},
        )
        assert reg.status_code == 201, reg.text
        reg_data = reg.json()
        assert reg_data["user"]["role"] == "editor"
        editor_id = reg_data["user"]["id"]

        # Login + /auth/me
        login = client.post(
            "/auth/login",
            json={"email": editor_email, "password": "password123"},
        )
        assert login.status_code == 200
        editor_token = login.json()["access_token"]
        me = client.get("/auth/me", headers={"Authorization": f"Bearer {editor_token}"})
        assert me.status_code == 200
        assert me.json()["role"] == "editor"

        # Editor cannot call admin endpoint
        forbidden_admin = client.patch(
            f"/admin/users/{editor_id}",
            json={"role": "viewer"},
            headers={"Authorization": f"Bearer {editor_token}"},
        )
        assert forbidden_admin.status_code == 403

        # Create admin directly in DB and demote editor -> viewer
        with SessionLocal() as db:
            admin_user = User(
                email=admin_email,
                name="Admin User",
                password_hash=hash_password("adminpass123"),
                role="admin",
                active=True,
            )
            db.add(admin_user)
            db.commit()
            db.refresh(admin_user)
            admin_token = create_access_token(admin_user.id, admin_user.role)

        demote = client.patch(
            f"/admin/users/{editor_id}",
            json={"role": "viewer"},
            headers={"Authorization": f"Bearer {admin_token}"},
        )
        assert demote.status_code == 200
        assert demote.json()["role"] == "viewer"

        # Viewer calling editor-only endpoint gets 403
        viewer_probe = client.get(
            "/_test/editor-only",
            headers={"Authorization": f"Bearer {editor_token}"},
        )
        assert viewer_probe.status_code == 403

        # Admin deactivates user -> cannot log in and existing token is rejected
        deactivate = client.patch(
            f"/admin/users/{editor_id}",
            json={"active": False},
            headers={"Authorization": f"Bearer {admin_token}"},
        )
        assert deactivate.status_code == 200
        assert deactivate.json()["active"] is False

        inactive_login = client.post(
            "/auth/login",
            json={"email": editor_email, "password": "password123"},
        )
        assert inactive_login.status_code == 403

        inactive_me = client.get(
            "/auth/me",
            headers={"Authorization": f"Bearer {editor_token}"},
        )
        assert inactive_me.status_code == 401
    finally:
        _cleanup_emails([editor_email, admin_email])
