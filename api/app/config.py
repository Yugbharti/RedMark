from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application configuration loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Database
    DATABASE_URL: str = "postgresql+psycopg://postgres:postgres@localhost:5432/redmark"

    # Security / Auth
    JWT_SECRET: str = "change-me-long-random-secret-at-least-32-chars"
    JWT_EXPIRE_HOURS: int = 12
    ALLOWED_ORIGINS: str = "http://localhost:3000"
    NEON_AUTH_JWKS_URL: str = ""

    # LLM & Embeddings (defaults reflect current free-tier models; override via env)
    GEMINI_API_KEY: str = ""
    GROQ_API_KEY: str = ""
    LLM_MODEL: str = "gemini-2.5-flash"
    GROQ_MODEL: str = "openai/gpt-oss-120b"
    EMBED_MODEL: str = "gemini-embedding-001"
    EMBED_DIM: int = 768

    # Quotas & Limits
    MAX_UPLOAD_MB: int = 5
    MAX_DOCS_PER_USER: int = 20
    MAX_STORAGE_MB_PER_USER: int = 25
    MAX_QUESTIONS_PER_DAY: int = 30
    DB_STORAGE_LIMIT_MB: int = 1024
    DB_STORAGE_GUARD_RATIO: float = 0.85

    # Seed Admin
    ADMIN_EMAIL: str = "admin@redmark.local"
    ADMIN_PASSWORD: str = ""

    @property
    def sqlalchemy_database_url(self) -> str:
        url = self.DATABASE_URL.strip()
        if url.startswith("postgres://"):
            return "postgresql+psycopg://" + url[len("postgres://"):]
        if url.startswith("postgresql://"):
            return "postgresql+psycopg://" + url[len("postgresql://"):]
        return url

    @property
    def allowed_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.ALLOWED_ORIGINS.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
