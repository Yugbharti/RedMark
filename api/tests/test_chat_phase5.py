import uuid
from datetime import date

import httpx
from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.agent.schemas import AnswerOut, ClaimIn
from app.agent.verify import verify_claims
from app.config import get_settings
from app.db.models import Chunk, Conversation, Document, DocumentVersion, UsageLog, User
from app.db.session import SessionLocal
from app.llm.base import LLMClient
from app.main import app
from app.retrieval.hybrid import SearchResult
from app.security import create_access_token, hash_password


def _make_passage() -> SearchResult:
    return SearchResult(
        chunk_id=101,
        document_id=uuid.uuid4(),
        version_id=uuid.uuid4(),
        version_number=1,
        document_title="Vendor NDA",
        kind="contract",
        version_label="v1",
        effective_from=date(2025, 1, 1),
        effective_to=None,
        is_current=True,
        page=6,
        heading="4.2 Termination",
        content="Either party may terminate this Agreement upon 30 days prior written notice to the other party.",
        snippet="...",
        score=0.032,
    )


def test_verifier_drops_tampered_quotes_and_mismatched_numbers() -> None:
    p = _make_passage()
    pmap = {"P1": p}

    good = ClaimIn(
        text="Termination requires 30 days prior written notice.",
        passage_id="P1",
        quote="terminate this Agreement upon 30 days prior written notice",
    )
    tampered = ClaimIn(
        text="Termination requires 90 days prior written notice.",
        passage_id="P1",
        quote="terminate this Agreement upon 90 days prior written notice",
    )
    num_mismatch = ClaimIn(
        text="Termination requires 60 days notice.",
        passage_id="P1",
        quote="terminate this Agreement upon 30 days prior written notice",
    )

    verified, dropped = verify_claims([good, tampered, num_mismatch], pmap)
    assert len(verified) == 1
    assert dropped == 2
    assert verified[0].index == 1
    assert verified[0].page == 6


def test_llm_client_repair_retry_and_groq_fallback(monkeypatch) -> None:
    client = LLMClient()
    client.settings.GEMINI_API_KEY = "fake-gemini"
    client.settings.GROQ_API_KEY = "fake-groq"

    calls = {"gemini": 0, "groq": 0}

    def _gemini_invalid_then_valid(prompt, system_prompt=None, temperature=0.1):
        calls["gemini"] += 1
        if calls["gemini"] == 1:
            return "{not valid json", 10
        return '{"not_found": true, "answer": "Not found.", "claims": []}', 12

    monkeypatch.setattr("app.llm.base.call_gemini_json", _gemini_invalid_then_valid)
    out, provider, tokens = client.generate_json("hello", AnswerOut)
    assert out.not_found is True
    assert provider == "gemini"
    assert tokens == 22
    assert calls["gemini"] == 2

    # Now test 429 from Gemini -> falls back to Groq
    def _gemini_429(prompt, system_prompt=None, temperature=0.1):
        req = httpx.Request("POST", "https://example.com")
        resp = httpx.Response(429, request=req)
        raise httpx.HTTPStatusError("rate limited", request=req, response=resp)

    def _groq_ok(prompt, system_prompt=None, temperature=0.1):
        calls["groq"] += 1
        return '{"not_found": true, "answer": "Not found via Groq.", "claims": []}', 15

    monkeypatch.setattr("app.llm.base.call_gemini_json", _gemini_429)
    monkeypatch.setattr("app.llm.base.call_groq_json", _groq_ok)
    out2, provider2, _ = client.generate_json("hello", AnswerOut)
    assert provider2 == "groq"
    assert out2.answer == "Not found via Groq."
    assert calls["groq"] == 1


def test_phase5_chat_verified_citations_not_found_and_quota(monkeypatch) -> None:
    settings = get_settings()
    client = TestClient(app)
    s = uuid.uuid4().hex[:8]
    email = f"chat-{s}@redmark.test"

    def _fake_embed_query(_q: str) -> list[float]:
        v = [0.0] * settings.EMBED_DIM
        v[0] = 1.0
        return v

    monkeypatch.setattr("app.retrieval.hybrid.embed_query", _fake_embed_query)

    def _fake_generate_json(self, prompt, schema, system_prompt=None, temperature=0.1):
        if "unrelated quantum" in prompt.lower():
            return (
                AnswerOut(not_found=True, answer="Not found in your documents.", claims=[]),
                "gemini",
                25,
            )
        return (
            AnswerOut(
                not_found=False,
                answer="Termination requires 30 days written notice [1].",
                claims=[
                    ClaimIn(
                        text="Termination requires 30 days written notice.",
                        passage_id="P1",
                        quote="Termination requires 30 days written notice.",
                    )
                ],
            ),
            "gemini",
            50,
        )

    monkeypatch.setattr(LLMClient, "generate_json", _fake_generate_json)

    uid = None
    try:
        with SessionLocal() as db:
            u = User(
                email=email,
                name="Chat Tester",
                password_hash=hash_password("pass12345"),
                role="editor",
                active=True,
            )
            db.add(u)
            db.commit()
            db.refresh(u)
            uid = u.id
            token = create_access_token(u.id, u.role)

            doc = Document(owner_id=u.id, title="Vendor NDA", kind="contract", tags=["nda"])
            db.add(doc)
            db.flush()
            ver = DocumentVersion(
                document_id=doc.id,
                version_number=1,
                label="v1",
                effective_from=date(2025, 1, 1),
                is_current=True,
                status="ready",
                uploaded_by=u.id,
            )
            db.add(ver)
            db.flush()
            vec = [0.0] * settings.EMBED_DIM
            vec[0] = 1.0
            db.add(
                Chunk(
                    version_id=ver.id,
                    document_id=doc.id,
                    ordinal=1,
                    page=6,
                    heading="4.2 Termination",
                    content="Termination requires 30 days written notice.",
                    embedding=vec,
                )
            )
            db.commit()

        # 1. Grounded question -> verified citation
        r1 = client.post(
            "/chat",
            headers={"Authorization": f"Bearer {token}"},
            json={"question": "What is the termination notice period?"},
        )
        assert r1.status_code == 200, r1.text
        d1 = r1.json()
        assert d1["not_found"] is False
        assert len(d1["citations"]) == 1
        assert d1["citations"][0]["page"] == 6
        conv_id = d1["conversation_id"]

        # 2. Uncovered question -> not_found=True
        r2 = client.post(
            "/chat",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "question": "Explain unrelated quantum gravity?",
                "conversation_id": conv_id,
            },
        )
        assert r2.status_code == 200
        assert r2.json()["not_found"] is True
        assert r2.json()["citations"] == []

        # 3. Conversation history endpoint returns all 4 messages
        conv_res = client.get(
            f"/conversations/{conv_id}",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert conv_res.status_code == 200
        assert len(conv_res.json()["messages"]) == 4

        # 4. Quota enforcement (MAX_QUESTIONS_PER_DAY)
        monkeypatch.setattr(settings, "MAX_QUESTIONS_PER_DAY", 2)
        r3 = client.post(
            "/chat",
            headers={"Authorization": f"Bearer {token}"},
            json={"question": "One more question"},
        )
        assert r3.status_code == 429
    finally:
        if uid is not None:
            with SessionLocal() as db:
                db.execute(delete(UsageLog).where(UsageLog.user_id == uid))
                db.execute(delete(Conversation).where(Conversation.user_id == uid))
                db.execute(delete(Document).where(Document.owner_id == uid))
                db.execute(delete(User).where(User.id == uid))
                db.commit()
