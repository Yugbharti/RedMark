# Redmark

**Version-Aware Document Q&A with an Agentic RAG Pipeline**

Redmark is a full-stack document intelligence web application where users sign in, upload documents (contracts, policies, terms, handbooks, reports) with full version history, run hybrid search across versions, and ask questions answered by a LangGraph agentic RAG pipeline with code-verified citations.

## Architecture

```
Browser (Vercel, Next.js)
   │  HTTPS + Bearer JWT
   ▼
FastAPI on Render ───────────────► Gemini API (LLM + embeddings)  ──fallback──► Groq (LLM)
   │
   ▼
Neon Postgres: users · documents · versions · file bytes · chunks (+pgvector +tsvector) · chats · usage
```

## Local Setup

1. Copy `.env.example` to `.env` (or `api/.env` and `web/.env.local`) and fill in your Neon `DATABASE_URL`, `GEMINI_API_KEY`, `GROQ_API_KEY`, and `JWT_SECRET`.
2. Backend:
   ```bash
   cd api
   python -m venv .venv
   # Activate venv, then:
   pip install -r requirements.txt
   uvicorn app.main:app --reload
   ```
3. Frontend:
   ```bash
   cd web
   npm install
   npm run dev
   ```
4. Visit `http://localhost:3000` (web) and `http://localhost:8000/healthz` (API health check).

## Evaluation (`eval/results.md`)

Corpus: real public GitHub `site-policy` documents (Terms of Service v1/v2, General Privacy Statement v1/v2, Acceptable Use Policies) — 35 questions (`eval/golden.jsonl`), run in `offline-deterministic` mode (re-run `scripts/seed_demo.py` and `eval/run_eval.py` with `GEMINI_API_KEY` set for live API metrics).

| Metric | Result | Target |
|---|---|---|
| Hit@8 (answerable) | 100.00% (27/27) | >= 85% |
| Citation validity (post-verifier) | 100.00% (30 verified claims) | 100% |
| Correct "not found" rate (unanswerable + injection) | 50.00% (4/8) | >= 85% |
| Wrong-version rate (`as_of`) | 0.00% (0/8) | 0% |
| Avg LLM calls / question | 3.37 | <= 3.00 |
| Avg end-to-end latency | 1945 ms | — |
