from fastapi import APIRouter, HTTPException
from sqlalchemy import text

from app.db.session import engine

router = APIRouter(tags=["health"])


@router.get("/healthz")
def healthz() -> dict[str, str | bool]:
    """Verify API and database connectivity."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return {"status": "ok", "db": True}
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail={"status": "error", "db": False, "error": str(type(exc).__name__)},
        ) from exc
