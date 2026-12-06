from langgraph.graph import END, START, StateGraph
from sqlalchemy.orm import Session

from app.agent.nodes import make_nodes
from app.agent.state import AgentState
from app.db.models import User
from app.llm.base import LLMClient


def build_agent_graph(db: Session, user: User, llm: LLMClient | None = None):
    """Build and compile the Redmark LangGraph state graph."""
    llm_client = llm or LLMClient()
    nodes = make_nodes(db, user, llm_client)

    builder = StateGraph(AgentState)
    for name, fn in nodes.items():
        builder.add_node(name, fn)

    builder.add_edge(START, "route_and_rewrite")

    def _route_edge(state: AgentState) -> str:
        intent = state.get("intent", "lookup")
        if intent == "chat":
            return "respond"
        if intent == "list_docs":
            return "tool_list_docs"
        if intent == "compare":
            return "tool_compare"
        return "retrieve"

    builder.add_conditional_edges(
        "route_and_rewrite",
        _route_edge,
        {
            "respond": "respond",
            "tool_list_docs": "tool_list_docs",
            "tool_compare": "tool_compare",
            "retrieve": "retrieve",
        },
    )

    builder.add_edge("tool_list_docs", "respond")
    builder.add_edge("tool_compare", "respond")
    builder.add_edge("retrieve", "grade_evidence")

    def _grade_edge(state: AgentState) -> str:
        graded = state.get("graded", [])
        attempts = state.get("attempts", 0)
        if len(graded) < 2 and attempts < 2:
            return "rewrite_with_feedback"
        if len(graded) == 0:
            return "respond"
        return "generate_answer"

    builder.add_conditional_edges(
        "grade_evidence",
        _grade_edge,
        {
            "rewrite_with_feedback": "rewrite_with_feedback",
            "respond": "respond",
            "generate_answer": "generate_answer",
        },
    )

    builder.add_edge("rewrite_with_feedback", "retrieve")
    builder.add_edge("generate_answer", "verify_citations")

    def _verify_edge(state: AgentState) -> str:
        not_found = state.get("not_found", False)
        claims = state.get("claims", [])
        verified = state.get("verified_citations", [])
        gen_retries = state.get("gen_retries", 0)
        if not not_found and claims and not verified and gen_retries < 1:
            return "generate_answer"
        return "respond"

    builder.add_conditional_edges(
        "verify_citations",
        _verify_edge,
        {
            "generate_answer": "generate_answer",
            "respond": "respond",
        },
    )

    builder.add_edge("respond", END)
    return builder.compile()
