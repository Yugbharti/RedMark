from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.ingestion.pipeline import requeue_stuck_versions
from app.routers import admin, auth, chat, compare, documents, health, search

settings = get_settings()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    requeue_stuck_versions()
    yield


app = FastAPI(
    title="Redmark API",
    version="0.1.0",
    description="Version-aware document Q&A with an agentic RAG pipeline",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router)
app.include_router(auth.router)
app.include_router(admin.router)
app.include_router(documents.router)
app.include_router(search.router)
app.include_router(chat.router)
app.include_router(compare.router)
