"""Create or promote the initial admin user from ADMIN_EMAIL and ADMIN_PASSWORD."""
import sys
from pathlib import Path

API_DIR = Path(__file__).resolve().parent.parent / "api"
sys.path.insert(0, str(API_DIR))

from sqlalchemy import select  # noqa: E402

from app.config import get_settings  # noqa: E402
from app.db.models import User  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402
from app.security import hash_password  # noqa: E402


def main() -> None:
    settings = get_settings()
    email = settings.ADMIN_EMAIL.strip().lower()
    password = settings.ADMIN_PASSWORD.strip()

    if not email or not password:
        print("ADMIN_EMAIL and ADMIN_PASSWORD must be set in .env", file=sys.stderr)
        sys.exit(1)
    if len(password) < 8:
        print("ADMIN_PASSWORD must be at least 8 characters", file=sys.stderr)
        sys.exit(1)

    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == email))
        if user is None:
            user = User(
                email=email,
                name="Admin",
                password_hash=hash_password(password),
                role="admin",
                active=True,
            )
            db.add(user)
            db.commit()
            print(f"Created admin user: {email}")
        else:
            user.role = "admin"
            user.active = True
            user.password_hash = hash_password(password)
            db.commit()
            print(f"Updated existing user to admin: {email}")


if __name__ == "__main__":
    main()
