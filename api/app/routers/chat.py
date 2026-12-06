import json
import uuid
from datetime import date, datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.agent.graph import build_agent_graph
from app.agent.schemas import VerifiedCitation
from app.config import get_settings
from app.db.models import Conversation, Message, UsageLog, User
from app.deps import current_user, get_db

router = APIRouter(tags=["chat"])
settings = get_settings()


def check_daily_question_quota(db: Session, user: User) -> None:
    today_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    used_today = db.scalar(
        select(func.count(UsageLog.id)).where(
            UsageLog.user_id == user.id,
            UsageLog.kind == "chat",
            UsageLog.created_at >= today_start,
        )
    )
    if (used_today or 0) >= settings.MAX_QUESTIONS_PER_DAY:
        raise HTTPException(
            status_code=429,
            detail=f"Daily question limit reached ({settings.MAX_QUESTIONS_PER_DAY} questions/day). Please try again tomorrow.",
        )


def _get_or_create_conversation(
    db: Session, user: User, conversation_id: uuid.UUID | None, question: str
) -> tuple[Conversation, list[dict[str, str]]]:
    if conversation_id is not None:
        conv = db.get(Conversation, conversation_id)
        if conv is None or conv.user_id != user.id:
            raise HTTPException(status_code=404, detail="Conversation not found")
        prev_msgs = db.scalars(
            select(Message)
            .where(Message.conversation_id == conv.id)
            .order_by(Message.created_at.desc())
            .limit(6)
        ).all()
        history = [
            {"role": m.role or "user", "content": m.content or ""}
            for m in reversed(prev_msgs)
        ]
    else:
        conv = Conversation(user_id=user.id, title=question.strip()[:80])
        db.add(conv)
        db.flush()
        history = []

    db.add(Message(conversation_id=conv.id, role="user", content=question.strip()))
    db.flush()
    return conv, history


class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    conversation_id: uuid.UUID | None = None
    mode: Literal["current", "as_of", "all"] = "current"
    as_of: date | None = None
    document_ids: list[uuid.UUID] | None = None


class ChatResponse(BaseModel):
    conversation_id: uuid.UUID
    message_id: uuid.UUID
    answer: str
    not_found: bool
    citations: list[VerifiedCitation]
    agent_trace: list[dict] = []
    llm_calls: int = 0
    provider: str | None = None


class ConversationOut(BaseModel):
    id: uuid.UUID
    title: str | None
    created_at: datetime

    model_config = {"from_attributes": True}


class MessageOut(BaseModel):
    id: uuid.UUID
    role: str | None
    content: str | None
    citations: list[dict] | None = None
    agent_trace: list[dict] | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class ConversationDetailOut(ConversationOut):
    messages: list[MessageOut] = []


@router.post("/chat", response_model=ChatResponse)
def chat(
    body: ChatRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> ChatResponse:
    """Run the LangGraph agentic RAG pipeline and return grounded answer + trace."""
    if body.mode == "as_of" and body.as_of is None:
        raise HTTPException(status_code=400, detail="as_of date is required when mode='as_of'.")

    check_daily_question_quota(db, user)
    conv, history = _get_or_create_conversation(db, user, body.conversation_id, body.question)

    graph = build_agent_graph(db, user)
    final_state = graph.invoke(
        {
            "question": body.question.strip(),
            "history": history,
            "user_id": user.id,
            "scope": body.document_ids,
            "version_mode": body.mode,
            "as_of": body.as_of,
            "trace": [],
            "llm_calls": 0,
            "total_tokens": 0,
        }
    )

    verified: list[VerifiedCitation] = final_state.get("verified_citations", [])
    not_found: bool = bool(final_state.get("not_found", False))
    answer_text: str = final_state.get("answer", "Not found in your documents.")
    trace: list[dict] = final_state.get("trace", [])
    citations_json = [c.model_dump(mode="json") for c in verified]

    assistant_msg = Message(
        conversation_id=conv.id,
        role="assistant",
        content=answer_text,
        citations=citations_json,
        agent_trace=trace,
    )
    db.add(assistant_msg)
    db.add(
        UsageLog(
            user_id=user.id,
            kind="chat",
            tokens=int(final_state.get("total_tokens", 0)),
        )
    )
    db.commit()
    db.refresh(assistant_msg)

    return ChatResponse(
        conversation_id=conv.id,
        message_id=assistant_msg.id,
        answer=answer_text,
        not_found=not_found,
        citations=verified,
        agent_trace=trace,
        llm_calls=int(final_state.get("llm_calls", 0)),
        provider=final_state.get("provider"),
    )


@router.post("/chat/stream")
def chat_stream(
    body: ChatRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    """Stream agent steps, final answer, and verified citations over SSE."""
    if body.mode == "as_of" and body.as_of is None:
        raise HTTPException(status_code=400, detail="as_of date is required when mode='as_of'.")

    check_daily_question_quota(db, user)
    conv, history = _get_or_create_conversation(db, user, body.conversation_id, body.question)
    db.commit()

    graph = build_agent_graph(db, user)
    initial_state = {
        "question": body.question.strip(),
        "history": history,
        "user_id": user.id,
        "scope": body.document_ids,
        "version_mode": body.mode,
        "as_of": body.as_of,
        "trace": [],
        "llm_calls": 0,
        "total_tokens": 0,
    }

    def _sse(event: str, data: object) -> str:
        return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"

    def event_generator():
        state_acc = dict(initial_state)
        emitted_steps = 0
        for update in graph.stream(initial_state, stream_mode="updates"):
            for _node_name, node_out in update.items():
                if isinstance(node_out, dict):
                    state_acc.update(node_out)
                    trace = state_acc.get("trace", [])
                    while emitted_steps < len(trace):
                        yield _sse("step", trace[emitted_steps])
                        emitted_steps += 1

        verified: list[VerifiedCitation] = state_acc.get("verified_citations", [])
        not_found: bool = bool(state_acc.get("not_found", False))
        answer_text: str = state_acc.get("answer", "Not found in your documents.")
        trace: list[dict] = state_acc.get("trace", [])
        citations_json = [c.model_dump(mode="json") for c in verified]

        assistant_msg = Message(
            conversation_id=conv.id,
            role="assistant",
            content=answer_text,
            citations=citations_json,
            agent_trace=trace,
        )
        db.add(assistant_msg)
        db.add(
            UsageLog(
                user_id=user.id,
                kind="chat",
                tokens=int(state_acc.get("total_tokens", 0)),
            )
        )
        db.commit()
        db.refresh(assistant_msg)

        yield _sse(
            "answer",
            {
                "conversation_id": str(conv.id),
                "message_id": str(assistant_msg.id),
                "answer": answer_text,
                "not_found": not_found,
                "llm_calls": int(state_acc.get("llm_calls", 0)),
                "provider": state_acc.get("provider"),
            },
        )
        yield _sse("citations", citations_json)
        yield _sse("done", {"ok": True})

    return StreamingResponse(event_generator(), media_type="text/event-stream")


@router.get("/conversations", response_model=list[ConversationOut])
def list_conversations(
    limit: int = Query(default=30, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> list[ConversationOut]:
    convs = db.scalars(
        select(Conversation)
        .where(Conversation.user_id == user.id)
        .order_by(Conversation.created_at.desc())
        .limit(limit)
        .offset(offset)
    ).all()
    return [ConversationOut.model_validate(c) for c in convs]


@router.get("/conversations/{conversation_id}", response_model=ConversationDetailOut)
def get_conversation(
    conversation_id: uuid.UUID,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> ConversationDetailOut:
    conv = db.get(Conversation, conversation_id)
    if conv is None or conv.user_id != user.id:
        raise HTTPException(status_code=404, detail="Conversation not found")

    msgs = db.scalars(
        select(Message)
        .where(Message.conversation_id == conv.id)
        .order_by(Message.created_at.asc())
    ).all()
    return ConversationDetailOut(
        id=conv.id,
        title=conv.title,
        created_at=conv.created_at,
        messages=[MessageOut.model_validate(m) for m in msgs],
    )
