import time
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.agent.prompts import __name__ as _unused_pkg  # noqa: F401
from app.agent.schemas import AnswerOut, GradeOut, RouteOut
from app.agent.state import AgentState
from app.agent.tools import compare_versions_tool, list_my_documents, search_documents
from app.agent.verify import verify_claims
from app.db.models import User
from app.llm.base import LLMClient
from app.retrieval.hybrid import SearchResult

PROMPTS_DIR = Path(__file__).resolve().parent / "prompts"


class RewriteOut(BaseModel):
    standalone_query: str = Field(description="Refined primary search query.")
    alt_query: str = Field(description="Alternative search query with synonyms.")


def format_passages(results: list[SearchResult]) -> tuple[str, dict[str, SearchResult]]:
    lines: list[str] = []
    passage_map: dict[str, SearchResult] = {}
    for idx, r in enumerate(results, start=1):
        pid = f"P{idx}"
        passage_map[pid] = r
        v_label = r.version_label or f"v{r.version_number}"
        status_tag = "current" if r.is_current else "superseded"
        page_str = f"p.{r.page}" if r.page is not None else "p.?"
        heading_str = f" | §{r.heading}" if r.heading else ""
        header = (
            f'[{pid}] "{r.document_title}" | {v_label} '
            f"(effective {r.effective_from}, {status_tag}) | {page_str}{heading_str}"
        )
        lines.append(f"{header}\n{r.content}")
    return "\n\n---\n\n".join(lines), passage_map


def _append_trace(
    state: AgentState,
    node: str,
    label: str,
    input_summary: str,
    output_summary: str,
    t0: float,
) -> list[dict]:
    trace = list(state.get("trace", []))
    trace.append(
        {
            "node": node,
            "label": label,
            "input_summary": input_summary,
            "output_summary": output_summary,
            "ms": int((time.monotonic() - t0) * 1000),
        }
    )
    return trace


def make_nodes(db: Session, user: User, llm: LLMClient):
    """Create LangGraph node callables bound to request DB session, user, and LLMClient."""

    def route_and_rewrite(state: AgentState) -> dict:
        t0 = time.monotonic()
        history_lines = [
            f"{m.get('role', 'user')}: {m.get('content', '')[:200]}"
            for m in state.get("history", [])[-3:]
        ]
        history_str = "\n".join(history_lines) if history_lines else "(none)"
        template = (PROMPTS_DIR / "route.md").read_text(encoding="utf-8")
        prompt = template.format(history=history_str, question=state["question"])

        out, provider, tokens = llm.generate_json(prompt, RouteOut, temperature=0.1)
        queries = [q for q in [out.standalone_query.strip(), out.alt_query.strip()] if q]
        if not queries and out.intent == "lookup":
            queries = [state["question"].strip()]

        return {
            "intent": out.intent,
            "standalone_query": out.standalone_query.strip() or state["question"].strip(),
            "alt_query": out.alt_query.strip(),
            "queries": queries,
            "document_hint": out.document_hint,
            "from_version": out.from_version,
            "to_version": out.to_version,
            "attempts": 0,
            "gen_retries": 0,
            "llm_calls": state.get("llm_calls", 0) + 1,
            "total_tokens": state.get("total_tokens", 0) + tokens,
            "provider": provider,
            "trace": _append_trace(
                state,
                "route_and_rewrite",
                "Understanding question",
                "Question + recent history",
                f"intent={out.intent}, queries={len(queries)}",
                t0,
            ),
        }

    def tool_list_docs(state: AgentState) -> dict:
        t0 = time.monotonic()
        docs = list_my_documents(db, user)
        if not docs:
            ans = "You do not have any documents in your library yet."
        else:
            lines = ["Here are the documents you have access to:"]
            for d in docs:
                v = d["version_label"] or (f"v{d['current_version']}" if d["current_version"] else "—")
                lines.append(f"- {d['title']} ({d['kind'] or 'other'}, {v}, {d['status'] or 'unknown'})")
            ans = "\n".join(lines)

        return {
            "answer": ans,
            "not_found": False,
            "verified_citations": [],
            "trace": _append_trace(
                state,
                "tool_list_docs",
                "Listing your documents",
                "User library",
                f"Found {len(docs)} document(s)",
                t0,
            ),
        }

    def tool_compare(state: AgentState) -> dict:
        t0 = time.monotonic()
        ans, citations = compare_versions_tool(
            db,
            user,
            document_hint=state.get("document_hint"),
            from_version=state.get("from_version"),
            to_version=state.get("to_version"),
        )
        return {
            "answer": ans,
            "not_found": False,
            "verified_citations": citations,
            "trace": _append_trace(
                state,
                "tool_compare",
                "Comparing versions",
                state.get("document_hint") or "latest document",
                f"{len(citations)} citation(s)",
                t0,
            ),
        }

    def retrieve(state: AgentState) -> dict:
        t0 = time.monotonic()
        mode: Literal["current", "as_of", "all"] = state.get("version_mode", "current")  # type: ignore[assignment]
        as_of = state.get("as_of")
        scope = state.get("scope")
        queries = state.get("queries") or [state["question"]]

        merged: dict[int, SearchResult] = {}
        for q in queries[:2]:
            hits = search_documents(
                db=db,
                user=user,
                query=q,
                mode=mode,
                as_of=as_of,
                document_ids=scope,
                limit=8,
            )
            for h in hits:
                existing = merged.get(h.chunk_id)
                if existing is None or h.score > existing.score:
                    merged[h.chunk_id] = h

        candidates = sorted(merged.values(), key=lambda x: x.score, reverse=True)[:8]
        attempts = state.get("attempts", 0) + 1
        return {
            "candidates": candidates,
            "attempts": attempts,
            "trace": _append_trace(
                state,
                "retrieve",
                "Searching documents",
                f"{len(queries)} query(s), attempt {attempts}",
                f"Retrieved {len(candidates)} candidate(s)",
                t0,
            ),
        }

    def grade_evidence(state: AgentState) -> dict:
        t0 = time.monotonic()
        candidates = state.get("candidates", [])
        if not candidates:
            return {
                "graded": [],
                "trace": _append_trace(
                    state,
                    "grade_evidence",
                    "Checking evidence",
                    "0 candidates",
                    "0 relevant",
                    t0,
                ),
            }

        passages_text, passage_map = format_passages(candidates)
        template = (PROMPTS_DIR / "grade.md").read_text(encoding="utf-8")
        prompt = template.format(question=state["question"], passages=passages_text)
        out, provider, tokens = llm.generate_json(prompt, GradeOut, temperature=0.0)

        relevant_ids = {
            g.passage_id.strip().upper() for g in out.grades if g.relevant
        }
        graded = [
            p for pid, p in passage_map.items() if pid in relevant_ids
        ]
        return {
            "graded": graded,
            "llm_calls": state.get("llm_calls", 0) + 1,
            "total_tokens": state.get("total_tokens", 0) + tokens,
            "provider": provider,
            "trace": _append_trace(
                state,
                "grade_evidence",
                "Checking evidence",
                f"{len(candidates)} candidate(s)",
                f"{len(graded)} relevant",
                t0,
            ),
        }

    def rewrite_with_feedback(state: AgentState) -> dict:
        t0 = time.monotonic()
        prev = state.get("queries", [])
        template = (PROMPTS_DIR / "rewrite.md").read_text(encoding="utf-8")
        prompt = template.format(
            question=state["question"],
            previous_queries=", ".join(prev) if prev else state["question"],
        )
        out, provider, tokens = llm.generate_json(prompt, RewriteOut, temperature=0.2)
        new_queries = [q for q in [out.standalone_query.strip(), out.alt_query.strip()] if q]
        return {
            "queries": new_queries or [state["question"]],
            "llm_calls": state.get("llm_calls", 0) + 1,
            "total_tokens": state.get("total_tokens", 0) + tokens,
            "provider": provider,
            "trace": _append_trace(
                state,
                "rewrite_with_feedback",
                "Refining search query",
                f"Low evidence on attempt {state.get('attempts', 1)}",
                f"Rewrote into {len(new_queries)} query(s)",
                t0,
            ),
        }

    def generate_answer(state: AgentState) -> dict:
        t0 = time.monotonic()
        passages = state.get("graded") or state.get("candidates") or []
        passages_text, _ = format_passages(passages)
        template = (PROMPTS_DIR / "answer.md").read_text(encoding="utf-8")
        prompt = template.format(question=state["question"], passages=passages_text)

        is_retry = state.get("gen_retries", 0) > 0 or bool(state.get("claims"))
        temp = 0.0 if is_retry else 0.1
        out, provider, tokens = llm.generate_json(prompt, AnswerOut, temperature=temp)

        return {
            "answer": out.answer.strip(),
            "not_found": out.not_found,
            "claims": out.claims,
            "gen_retries": state.get("gen_retries", 0) + (1 if is_retry else 0),
            "llm_calls": state.get("llm_calls", 0) + 1,
            "total_tokens": state.get("total_tokens", 0) + tokens,
            "provider": provider,
            "trace": _append_trace(
                state,
                "generate_answer",
                "Writing answer",
                f"{len(passages)} passage(s)",
                f"{len(out.claims)} claim(s), not_found={out.not_found}",
                t0,
            ),
        }

    def verify_citations(state: AgentState) -> dict:
        t0 = time.monotonic()
        passages = state.get("graded") or state.get("candidates") or []
        _, passage_map = format_passages(passages)
        claims = state.get("claims", [])
        verified, dropped = verify_claims(claims, passage_map)

        return {
            "verified_citations": verified,
            "trace": _append_trace(
                state,
                "verify_citations",
                "Verifying citations",
                f"{len(claims)} claim(s)",
                f"{len(verified)} verified, {dropped} dropped",
                t0,
            ),
        }

    def respond(state: AgentState) -> dict:
        t0 = time.monotonic()
        intent = state.get("intent", "lookup")

        if intent == "chat":
            ans = (
                "Hello! I'm Redmark. Ask me a question about your uploaded documents, "
                "ask which documents you have, or ask to compare two versions."
            )
            return {
                "answer": ans,
                "not_found": False,
                "verified_citations": [],
                "trace": _append_trace(state, "respond", "Finalizing response", "chat", "ok", t0),
            }

        if intent in ("list_docs", "compare"):
            return {
                "trace": _append_trace(
                    state, "respond", "Finalizing response", intent, "ok", t0
                ),
            }

        # Lookup path
        verified = state.get("verified_citations", [])
        not_found = state.get("not_found", False) or (len(verified) == 0)
        ans = "Not found in your documents." if not_found else state.get("answer", "")
        return {
            "answer": ans,
            "not_found": not_found,
            "verified_citations": [] if not_found else verified,
            "trace": _append_trace(
                state,
                "respond",
                "Finalizing response",
                f"not_found={not_found}",
                f"{len(verified) if not not_found else 0} citation(s)",
                t0,
            ),
        }

    return {
        "route_and_rewrite": route_and_rewrite,
        "tool_list_docs": tool_list_docs,
        "tool_compare": tool_compare,
        "retrieve": retrieve,
        "grade_evidence": grade_evidence,
        "rewrite_with_feedback": rewrite_with_feedback,
        "generate_answer": generate_answer,
        "verify_citations": verify_citations,
        "respond": respond,
    }
