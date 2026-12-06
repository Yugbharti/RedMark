"""Initial Redmark schema with pgvector and hybrid search

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-06
"""
from typing import Sequence, Union

from alembic import op

revision: str = "0001_initial"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")

    op.execute(
        """
        CREATE TABLE users (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            email text UNIQUE NOT NULL,
            name text,
            password_hash text NOT NULL,
            role text NOT NULL CHECK (role IN ('admin','editor','viewer')) DEFAULT 'editor',
            active boolean NOT NULL DEFAULT true,
            created_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )

    op.execute(
        """
        CREATE TABLE documents (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            owner_id uuid REFERENCES users(id),
            title text NOT NULL,
            kind text,
            tags text[] NOT NULL DEFAULT '{}',
            created_at timestamptz NOT NULL DEFAULT now(),
            deleted_at timestamptz
        )
        """
    )

    op.execute(
        """
        CREATE TABLE document_versions (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            version_number int NOT NULL,
            label text,
            effective_from date NOT NULL DEFAULT current_date,
            effective_to date,
            is_current boolean NOT NULL DEFAULT false,
            filename text,
            mime text,
            size_bytes int,
            sha256 text,
            status text NOT NULL DEFAULT 'queued',
            error text,
            page_count int,
            chunk_count int,
            change_note text,
            uploaded_by uuid REFERENCES users(id),
            uploaded_at timestamptz NOT NULL DEFAULT now(),
            UNIQUE (document_id, version_number)
        )
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX one_current_version ON document_versions(document_id) WHERE is_current"
    )

    op.execute(
        """
        CREATE TABLE document_files (
            version_id uuid PRIMARY KEY REFERENCES document_versions(id) ON DELETE CASCADE,
            data bytea NOT NULL
        )
        """
    )

    op.execute(
        """
        CREATE TABLE document_shares (
            document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (document_id, user_id)
        )
        """
    )

    op.execute(
        """
        CREATE TABLE chunks (
            id bigserial PRIMARY KEY,
            version_id uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
            document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            ordinal int,
            page int,
            heading text,
            content text NOT NULL,
            embedding vector(768),
            tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED
        )
        """
    )
    op.execute(
        "CREATE INDEX chunks_embedding_hnsw ON chunks USING hnsw (embedding vector_cosine_ops)"
    )
    op.execute("CREATE INDEX chunks_tsv_gin ON chunks USING gin (tsv)")
    op.execute("CREATE INDEX chunks_version_idx ON chunks(version_id)")

    op.execute(
        """
        CREATE TABLE conversations (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id uuid REFERENCES users(id),
            title text,
            created_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )

    op.execute(
        """
        CREATE TABLE messages (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
            role text,
            content text,
            citations jsonb,
            agent_trace jsonb,
            created_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )

    op.execute(
        """
        CREATE TABLE usage_log (
            id bigserial PRIMARY KEY,
            user_id uuid,
            kind text,
            tokens int,
            created_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS usage_log")
    op.execute("DROP TABLE IF EXISTS messages")
    op.execute("DROP TABLE IF EXISTS conversations")
    op.execute("DROP TABLE IF EXISTS chunks")
    op.execute("DROP TABLE IF EXISTS document_shares")
    op.execute("DROP TABLE IF EXISTS document_files")
    op.execute("DROP TABLE IF EXISTS document_versions")
    op.execute("DROP TABLE IF EXISTS documents")
    op.execute("DROP TABLE IF EXISTS users")
