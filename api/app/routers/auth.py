import secrets
import uuid
from datetime import datetime
from functools import lru_cache

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.deps import current_user, get_db
from app.db.models import User
from app.security import (
    create_access_token,
    hash_password,
    login_rate_limiter,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])


class RegisterRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    name: str | None = Field(default=None, max_length=120)
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=128)


class UserOut(BaseModel):
    id: uuid.UUID
    email: str
    name: str | None
    role: str
    active: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class NeonExchangeRequest(BaseModel):
    neon_token: str = Field(min_length=10)


@lru_cache(maxsize=4)
def _jwks_client(jwks_url: str) -> jwt.PyJWKClient:
    return jwt.PyJWKClient(jwks_url)


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def register(body: RegisterRequest, db: Session = Depends(get_db)) -> TokenResponse:
    """Register a new editor account."""
    normalized_email = body.email.strip().lower()
    if "@" not in normalized_email:
        raise HTTPException(status_code=400, detail="Invalid email address")

    existing = db.scalar(select(User).where(User.email == normalized_email))
    if existing is not None:
        raise HTTPException(status_code=409, detail="Email already registered")

    user = User(
        email=normalized_email,
        name=body.name.strip() if body.name else None,
        password_hash=hash_password(body.password),
        role="editor",
        active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    token = create_access_token(user.id, user.role)
    return TokenResponse(access_token=token, user=UserOut.model_validate(user))


@router.post("/login", response_model=TokenResponse)
def login(body: LoginRequest, request: Request, db: Session = Depends(get_db)) -> TokenResponse:
    """Authenticate user with email/password and return a JWT."""
    normalized_email = body.email.strip().lower()
    client_ip = request.client.host if request.client else "unknown"
    if not login_rate_limiter.check(f"{client_ip}:{normalized_email}"):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many login attempts. Please wait a minute and try again.",
        )

    user = db.scalar(select(User).where(User.email == normalized_email))
    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if not user.active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is inactive",
        )

    token = create_access_token(user.id, user.role)
    return TokenResponse(access_token=token, user=UserOut.model_validate(user))


@router.post("/neon-exchange", response_model=TokenResponse)
def neon_exchange(body: NeonExchangeRequest, db: Session = Depends(get_db)) -> TokenResponse:
    """Verify a Neon Auth JWT via JWKS and issue a Redmark session JWT."""
    settings = get_settings()
    if not settings.NEON_AUTH_JWKS_URL:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="NEON_AUTH_JWKS_URL is not configured on the API server.",
        )

    try:
        signing_key = _jwks_client(settings.NEON_AUTH_JWKS_URL).get_signing_key_from_jwt(body.neon_token)
        claims = jwt.decode(
            body.neon_token,
            signing_key.key,
            algorithms=["EdDSA", "RS256", "ES256"],
            options={"verify_aud": False},
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid Neon Auth token: {exc}",
        ) from exc

    email = str(claims.get("email") or "").strip().lower()
    if "@" not in email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Neon Auth token did not include a valid email claim.",
        )

    name_claim = claims.get("name")
    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        user = User(
            email=email,
            name=str(name_claim).strip() if name_claim else None,
            password_hash=hash_password(secrets.token_urlsafe(32)),
            role="editor",
            active=True,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
    elif not user.active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is inactive",
        )

    token = create_access_token(user.id, user.role)
    return TokenResponse(access_token=token, user=UserOut.model_validate(user))


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)) -> UserOut:
    """Return the currently authenticated user."""
    return UserOut.model_validate(user)
