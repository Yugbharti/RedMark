# Redmark Design Notes

This document tracks architectural decisions as Redmark is built phase by phase.

## Free-Tier Constraints & Architecture
- **Neon Postgres + pgvector**: Single database service for relational metadata, `bytea` file storage (<= 5 MB/file), `pgvector` HNSW index (768-dim embeddings to save storage), and Postgres full-text search (`tsvector` + GIN).
- **No local ML models**: Render's free web service has 512 MB RAM / 0.1 CPU, so embeddings and LLM calls use external APIs (Gemini API free tier with Groq fallback).
- **Model & Quota Configuration**: Model names and rate-limit-aware quotas live in `api/app/config.py` and environment variables so they can be updated as free-tier limits evolve.
