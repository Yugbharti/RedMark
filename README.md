<div align="center">

# `redmark`

### Structure every record. Track every decision.

**Version-Aware Document Intelligence & Grounded Agentic RAG Platform**

<p>
  <img src="https://img.shields.io/badge/Next.js-16.5-000000?style=for-the-badge&logo=nextdotjs&logoColor=white" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/React-19.3-20232A?style=for-the-badge&logo=react&logoColor=61DAFB" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-4.3-0F172A?style=for-the-badge&logo=tailwindcss&logoColor=38BDF8" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/FastAPI-0.115+-009688?style=for-the-badge&logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/LangGraph-Agentic_RAG-FF4F64?style=for-the-badge&logo=langchain&logoColor=white" alt="LangGraph" />
  <img src="https://img.shields.io/badge/Postgres_+_pgvector-16-4169E1?style=for-the-badge&logo=postgresql&logoColor=white" alt="PostgreSQL + pgvector" />
  <img src="https://img.shields.io/badge/Neon_Auth-OAuth_%2B_JWKS-00E599?style=for-the-badge&logo=neon&logoColor=000000" alt="Neon Auth" />
</p>

<p>
  <img src="https://img.shields.io/badge/Gemini_2.5_Flash-Primary_LLM-8E75B2?style=flat-square&logo=googlegemini&logoColor=white" alt="Gemini 2.5 Flash" />
  <img src="https://img.shields.io/badge/Groq-Fast_Fallback-F55036?style=flat-square" alt="Groq Fallback" />
  <img src="https://img.shields.io/badge/WebGL2-Custom_Shaders-F43F5E?style=flat-square&logo=webgl&logoColor=white" alt="WebGL2" />
  <img src="https://img.shields.io/badge/Matter.js-2D_Physics-6366F1?style=flat-square" alt="Matter.js" />
  <img src="https://img.shields.io/badge/Alembic-Migrations-F59E0B?style=flat-square" alt="Alembic" />
</p>

</div>

---

## ✨ What Redmark Does

**Redmark** is an auditable document intelligence workspace built for legal, compliance, procurement, and operations teams whose documents never stay static.

Instead of treating PDFs and contracts as flat files, Redmark tracks **every revision**, surfaces **clause-level redlines**, and answers questions strictly from **verified passages with exact citations**.

| Capability | How It Works |
| :--- | :--- |
| 📁 **Interactive Folder Vault** | Organize PDF, DOCX, TXT, and MD files inside user-scoped folders (`FolderFloat` with Matter.js physics). Re-uploading a document automatically creates a tracked version (`v1`, `v2`, `v3`). |
| 🔍 **Clause-Level Version Diffing** | Compare any two revisions side-by-side to inspect added obligations, removed limits, and modified terms before sign-off. |
| ⚡ **Hybrid Vector + Full-Text Search** | Merges `pgvector` semantic similarity (`gemini-embedding-001`, 768-dim) with PostgreSQL `tsvector` keyword ranking, scoped to active or historical versions. |
| 🧠 **Grounded Agentic Q&A** | A multi-step **LangGraph** pipeline retrieves evidence, checks grounding, and synthesizes answers with clickable `[1]`, `[2]` citations (`document · version · page`)—refusing to guess when evidence is absent. |
| 🔐 **Email + Google OAuth** | Supports both JWT email/password auth and **Google Sign-In** via **Neon Auth** (`@neon/auth`) bridged to FastAPI via JWKS verification (`POST /auth/neon-exchange`). |
| 🎨 **Custom WebGL2 & Canvas UI** | Dark-mode workspace featuring custom WebGL2 shaders (`GhostFibers`, `LaserFlow`, `Strands`, `SpecularButton`) and interactive 2D Canvas components (`TechText`, `LatticeLoader`). |

---

## 🏗️ System Architecture

```mermaid
flowchart LR
    subgraph Client["Next.js 16 Frontend (web/)"]
        UI["Landing · Vault · Search · Ask"]
        GL["WebGL2 Shaders & Canvas UI"]
        NA["Neon Auth Client (Google OAuth)"]
    end

    subgraph Bridge["Next.js Server Routes"]
        AUTH["/api/auth/[...path]"]
        BR["/api/auth/redmark-bridge"]
    end

    subgraph API["FastAPI Backend (api/)"]
        R["Auth · Docs · Search · Chat · Compare · Admin"]
        LG["LangGraph Agentic RAG Pipeline"]
        ING["Async Ingestion & Chunking"]
    end

    subgraph Data["Data & AI Providers"]
        PG[("Neon Postgres + pgvector + tsvector")]
        GEM["Gemini 2.5 Flash + Embeddings"]
        GRQ["Groq Fallback LLM"]
    end

    UI --> R
    NA --> AUTH --> BR --> R
    R --> LG
    R --> ING
    ING --> PG
    LG --> PG
    LG --> GEM
    LG -. fallback .-> GRQ
```

---

## 🛠️ Tech Stack & Skills Demonstrated

### Frontend (`web/`)
![Next.js](https://img.shields.io/badge/Next.js_16.5-App_Router-black?style=flat-square&logo=nextdotjs)
![React](https://img.shields.io/badge/React_19-Client_%26_Server-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind_CSS_4-Dark_UI-0F172A?style=flat-square&logo=tailwindcss&logoColor=38BDF8)
![WebGL2](https://img.shields.io/badge/WebGL2-GLSL_Shaders-F43F5E?style=flat-square)
![Matter.js](https://img.shields.io/badge/Matter.js-Physics_Folders-6366F1?style=flat-square)

- **Custom GLSL / WebGL2 Shaders**: `GhostFibers` (3D particle ribbons + depth-of-field bloom), `LaserFlow` (volumetric beam + surface spill), `Strands` (refractive glass orb), `SpecularButton` (cursor-tracking rim lighting)
- **2D Canvas & Micro-Interactions**: `TechText` (interactive dashed vector wordmark with spring physics), `LatticeLoader` (live step timer & status animations), `PromptBar` (bottom-docked command/source/model bar)
- **Typography**: `Syne` (display), `Plus Jakarta Sans` (editorial body), `Geist Mono` (citations, diffs, scores)

### Backend & AI (`api/`)
![FastAPI](https://img.shields.io/badge/FastAPI-REST_%2B_SSE-009688?style=flat-square&logo=fastapi&logoColor=white)
![LangGraph](https://img.shields.io/badge/LangGraph-Multi--Step_RAG-FF4F64?style=flat-square)
![SQLAlchemy](https://img.shields.io/badge/SQLAlchemy_2.0-ORM-D71F00?style=flat-square)
![Alembic](https://img.shields.io/badge/Alembic-Schema_Migrations-F59E0B?style=flat-square)
![Pytest](https://img.shields.io/badge/Pytest-Test_Suite-0A9EDC?style=flat-square&logo=pytest&logoColor=white)

- **Retrieval & Parsing**: `pypdf`, `python-docx`, `langchain-text-splitters`, `pgvector` cosine similarity + PostgreSQL `tsvector` full-text search
- **Security & Auth**: `bcrypt` password hashing, `PyJWT` (`HS256` session tokens + `EdDSA`/`RS256` JWKS verification for Neon Auth Google OAuth), sliding-window rate limiting, role-based access (`admin`, `editor`, `viewer`), and per-user upload/storage/query quotas

---

## 📂 Repository Structure

```text
redmark/
├── api/                        # FastAPI backend, LangGraph RAG & ingestion
│   ├── alembic/                # Database migrations (pgvector, versions, chunks)
│   ├── app/
│   │   ├── ingestion/          # PDF/DOCX parsing, chunking & embedding worker
│   │   ├── rag/                # LangGraph retrieval, grounding & synthesis
│   │   ├── routers/            # auth, documents, search, chat, compare, admin
│   │   ├── config.py           # Pydantic settings
│   │   └── security.py         # JWT & bcrypt helpers
│   ├── tests/                  # Pytest suite
│   └── requirements.txt
├── web/                        # Next.js 16 App Router frontend
│   ├── app/
│   │   ├── page.tsx            # Landing page (GhostFibers + LaserFlow + TechText)
│   │   ├── library/            # FolderFloat vault, upload & version management
│   │   ├── search/             # Hybrid search + Strands + SpecularButton PromptBar
│   │   ├── ask/                # Grounded Q&A chat + live agent step trace
│   │   ├── documents/[id]/     # Document viewer, version history & clause diff
│   │   ├── login/ & register/  # Email/password + Google OAuth
│   │   └── api/auth/           # Neon Auth proxy & Redmark JWT bridge
│   ├── components/             # WebGL2 shaders, FolderFloat, PromptBar, Navbar
│   └── lib/                    # AuthContext, API client, S3/Neon helpers
├── eval/                       # RAG evaluation scripts
├── docs/                       # Architecture & design notes
├── .env.example                # Environment template
└── neon.ts                     # Neon project configuration
```

---

## 🚀 Getting Started

### 1. Prerequisites
- **Python 3.11+**
- **Node.js 20+**
- **PostgreSQL 16+** with `pgvector` (or a **Neon** database project)
- **Gemini API Key** (and optional **Groq API Key** for fallback)

### 2. Configure Environment Variables
Copy `.env.example` to `.env` (root) and `web/.env.local`:

```bash
cp .env.example .env
```

Fill in your database URL, `JWT_SECRET`, `GEMINI_API_KEY`, and (for Google Sign-In) your Neon Auth values (`NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`, `NEON_AUTH_COOKIE_SECRET`).

> **Google OAuth Setup**: In the **Neon Console → Auth → Social Providers**, enable **Google** and add `http://localhost:3000` under **Trusted Domains**.

### 3. Start the Backend (`api/`)

```powershell
cd api
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m pip install cryptography
alembic upgrade head
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### 4. Start the Frontend (`web/`)

```powershell
cd web
npm install
npm run dev
```

Open **[http://localhost:3000](http://localhost:3000)** in your browser.

---

## ✅ Verification

```powershell
# Backend tests
cd api
.\.venv\Scripts\python.exe -m pytest -q

# Frontend typecheck & production build
cd web
npx tsc --noEmit
npm run build
```

---

<div align="center">
  <sub>Built with Next.js 16 · FastAPI · LangGraph · Neon Postgres + pgvector · WebGL2</sub>
</div>
