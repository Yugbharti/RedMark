"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AuthGuard } from "@/components/AuthGuard";
import LatticeLoader from "@/components/LatticeLoader";
import PromptBar from "@/components/PromptBar";
import SpecularButton from "@/components/SpecularButton";
import Strands from "@/components/Strands";
import { API_URL, apiFetch, type DocumentItem } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

interface CitationItem {
  index: number;
  passage_id: string;
  chunk_id: number;
  document_id: string;
  document_title: string;
  version_number: number;
  version_label: string | null;
  effective_from: string;
  is_current: boolean;
  page: number | null;
  heading: string | null;
  quote: string;
  claim_text: string;
}

interface AgentStep {
  node: string;
  label?: string;
  input_summary: string;
  output_summary: string;
  ms: number;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant" | string;
  content: string;
  citations?: CitationItem[] | null;
  agent_trace?: AgentStep[] | null;
  not_found?: boolean;
}

interface ConversationSummary {
  id: string;
  title: string | null;
  created_at: string;
}

interface ConversationDetail extends ConversationSummary {
  messages: ChatMessage[];
}

export default function AskPage() {
  const { token } = useAuth();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [asking, setAsking] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const [liveSteps, setLiveSteps] = useState<AgentStep[]>([]);
  const [expandedTraceId, setExpandedTraceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [scopeAll, setScopeAll] = useState(true);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [mode, setMode] = useState<"current" | "as_of" | "all">("current");
  const [asOf, setAsOf] = useState("");
  const [activeCitation, setActiveCitation] = useState<CitationItem | null>(null);

  useEffect(() => {
    setAsOf(new Date().toISOString().slice(0, 10));
  }, []);

  const loadSidebar = useCallback(async () => {
    if (!token) return;
    try {
      const [convList, docList] = await Promise.all([
        apiFetch<ConversationSummary[]>("/conversations", token),
        apiFetch<DocumentItem[]>("/documents", token),
      ]);
      setConversations(convList);
      setDocs(docList);
    } catch {
      // ignore initial sidebar errors
    }
  }, [token]);

  useEffect(() => {
    loadSidebar();
  }, [loadSidebar]);

  async function selectConversation(id: string) {
    if (!token) return;
    setError(null);
    setActiveCitation(null);
    try {
      const detail = await apiFetch<ConversationDetail>(`/conversations/${id}`, token);
      setActiveConvId(detail.id);
      setMessages(detail.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load conversation");
    }
  }

  function startNewChat() {
    setActiveConvId(null);
    setMessages([]);
    setLiveSteps([]);
    setActiveCitation(null);
    setError(null);
  }

  function toggleDoc(id: string) {
    setSelectedDocIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function handleAsk(text: string) {
    if (!token || !text.trim() || asking) return;
    const q = text.trim();
    setError(null);
    setAsking(true);
    setLiveSteps([]);

    controllerRef.current?.abort();
    const ctrl = new AbortController();
    controllerRef.current = ctrl;

    const optimisticUser: ChatMessage = {
      id: `temp-${Date.now()}`,
      role: "user",
      content: q,
    };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      const res = await fetch(`${API_URL}/chat/stream`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        signal: ctrl.signal,
        body: JSON.stringify({
          question: q,
          conversation_id: activeConvId,
          mode,
          as_of: mode === "as_of" ? asOf : null,
          document_ids: scopeAll ? null : selectedDocIds,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail ?? `Request failed (${res.status})`);
      }

      const reader = res.body?.getReader();
      if (!reader) throw new Error("Streaming not supported");

      const decoder = new TextDecoder();
      let buffer = "";
      const collectedSteps: AgentStep[] = [];
      let answerPayload: {
        conversation_id: string;
        message_id: string;
        answer: string;
        not_found: boolean;
      } | null = null;
      let citationsPayload: CitationItem[] = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() ?? "";
        for (const block of blocks) {
          let eventName = "message";
          let dataStr = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataStr += line.slice(5).trim();
            }
          }
          if (!dataStr) continue;
          const parsed = JSON.parse(dataStr);
          if (eventName === "step") {
            collectedSteps.push(parsed as AgentStep);
            setLiveSteps([...collectedSteps]);
          } else if (eventName === "answer") {
            answerPayload = parsed;
          } else if (eventName === "citations") {
            citationsPayload = parsed as CitationItem[];
          }
        }
      }

      if (answerPayload) {
        setActiveConvId(answerPayload.conversation_id);
        setMessages((prev) => [
          ...prev,
          {
            id: answerPayload!.message_id,
            role: "assistant",
            content: answerPayload!.answer,
            citations: citationsPayload,
            agent_trace: collectedSteps,
            not_found: answerPayload!.not_found,
          },
        ]);
        if (citationsPayload.length > 0) {
          setActiveCitation(citationsPayload[0]);
        }
        await loadSidebar();
      }
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        setError(err instanceof Error ? err.message : "Request failed");
      }
    } finally {
      setAsking(false);
      setLiveSteps([]);
    }
  }

  return (
    <AuthGuard>
      <div className="h-[calc(100vh-57px)] bg-zinc-950 text-zinc-100 flex flex-col lg:flex-row">
        {/* Conversation History Sidebar */}
        <aside className="w-full lg:w-64 border-b lg:border-b-0 lg:border-r border-zinc-800 bg-zinc-900 p-4 space-y-4 shrink-0 overflow-y-auto">
          <button
            onClick={startNewChat}
            className="w-full rounded-lg bg-zinc-100 px-3 py-2 text-sm font-medium text-zinc-900 hover:bg-white"
          >
            + New conversation
          </button>

          <div className="space-y-1">
            <div className="px-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
              History
            </div>
            {conversations.length === 0 ? (
              <p className="px-2 text-xs text-zinc-500">No conversations yet.</p>
            ) : (
              conversations.map((c) => (
                <button
                  key={c.id}
                  onClick={() => selectConversation(c.id)}
                  className={`w-full text-left rounded-lg px-2.5 py-2 text-xs truncate ${
                    activeConvId === c.id
                      ? "bg-zinc-800 font-semibold text-zinc-100"
                      : "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200"
                  }`}
                >
                  {c.title || "Untitled chat"}
                </button>
              ))
            )}
          </div>
        </aside>

        {/* Main Chat Area */}
        <main className="flex-1 flex flex-col max-w-4xl mx-auto w-full px-6 py-4 gap-4 overflow-hidden">
          {/* Controls bar */}
          <div className="shrink-0 rounded-xl border border-zinc-800 bg-zinc-900 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="font-medium text-zinc-400">Versions:</span>
              <div className="inline-flex rounded-lg border border-zinc-800 p-0.5 bg-zinc-950">
                {(
                  [
                    ["current", "Current"],
                    ["as_of", "As of date"],
                    ["all", "All versions"],
                  ] as const
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={`rounded-md px-2.5 py-1 font-medium ${
                      mode === m
                        ? "bg-zinc-100 text-zinc-900"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {mode === "as_of" && (
                <input
                  type="date"
                  value={asOf}
                  onChange={(e) => setAsOf(e.target.value)}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
                />
              )}

              <span className="font-medium text-zinc-400 ml-auto">Scope:</span>
              <button
                type="button"
                onClick={() => setScopeAll(true)}
                className={`rounded-lg px-2.5 py-1 border ${
                  scopeAll
                    ? "border-zinc-100 bg-zinc-100 text-zinc-900 font-medium"
                    : "border-zinc-700 text-zinc-300 hover:bg-zinc-800"
                }`}
              >
                All documents
              </button>
              <button
                type="button"
                onClick={() => setScopeAll(false)}
                className={`rounded-lg px-2.5 py-1 border ${
                  !scopeAll
                    ? "border-zinc-100 bg-zinc-100 text-zinc-900 font-medium"
                    : "border-zinc-700 text-zinc-300 hover:bg-zinc-800"
                }`}
              >
                Selected ({selectedDocIds.length})
              </button>
            </div>

            {!scopeAll && (
              <div className="flex flex-wrap gap-2 pt-2 border-t border-zinc-800">
                {docs.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => toggleDoc(d.id)}
                    className={`rounded-full px-2.5 py-1 text-xs border ${
                      selectedDocIds.includes(d.id)
                        ? "border-zinc-100 bg-zinc-100 text-zinc-900"
                        : "border-zinc-700 bg-zinc-950 text-zinc-300"
                    }`}
                  >
                    {d.title}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Messages */}
          <div className="flex-1 space-y-4 overflow-y-auto pr-1">
            {messages.length === 0 && !asking ? (
              <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/50 px-6 pb-8 pt-4 text-center space-y-3">
                <div className="mx-auto h-52 w-full max-w-md">
                  <Strands glass={true} energy={0.6} />
                </div>
                <p className="text-base font-medium text-zinc-100">
                  Grounded answers backed by exact citations
                </p>
                <p className="mx-auto max-w-xl text-sm text-zinc-400">
                  Ask a question about your indexed documents, compare revisions,
                  or verify policy terms—every claim is linked to its source page.
                </p>
              </div>
            ) : (
              messages.map((m) => {
                const isNotFound =
                  m.role === "assistant" &&
                  (m.not_found ||
                    m.content.toLowerCase().startsWith("not found in your documents"));
                const hasTrace = m.agent_trace && m.agent_trace.length > 0;
                const isTraceOpen = expandedTraceId === m.id;
                return (
                  <div
                    key={m.id}
                    className={`rounded-2xl p-4 ${
                      m.role === "user"
                        ? "bg-zinc-800 text-zinc-100 ml-auto max-w-xl border border-zinc-700"
                        : isNotFound
                        ? "border border-amber-800/70 bg-amber-950/30 text-amber-200"
                        : "border border-zinc-800 bg-zinc-900 text-zinc-100"
                    }`}
                  >
                    <p className="text-sm leading-relaxed whitespace-pre-wrap">
                      {m.content}
                    </p>

                    {m.citations && m.citations.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5 pt-2 border-t border-zinc-800">
                        {m.citations.map((c) => (
                          <button
                            key={c.index}
                            type="button"
                            onClick={() => setActiveCitation(c)}
                            className={`rounded-full px-2.5 py-0.5 text-xs font-medium border transition-colors ${
                              activeCitation?.index === c.index &&
                              activeCitation?.chunk_id === c.chunk_id
                                ? "border-zinc-100 bg-zinc-100 text-zinc-900"
                                : "border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                            }`}
                          >
                            [{c.index}] {c.document_title} (p.{c.page ?? "?"})
                          </button>
                        ))}
                      </div>
                    )}

                    {hasTrace && (
                      <div className="mt-2 pt-2 border-t border-zinc-800">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTraceId(isTraceOpen ? null : m.id)
                          }
                          className="text-xs font-medium text-zinc-400 hover:text-zinc-100"
                        >
                          {isTraceOpen
                            ? "▾ Hide agent steps"
                            : `▸ Agent steps (${m.agent_trace!.length})`}
                        </button>
                        {isTraceOpen && (
                          <ol className="mt-2 space-y-1 text-xs text-zinc-400">
                            {m.agent_trace!.map((s, idx) => (
                              <li key={idx} className="flex items-center justify-between gap-2">
                                <span>
                                  <span className="font-medium text-zinc-200">
                                    {s.label || s.node}
                                  </span>
                                  {" — "}
                                  {s.output_summary}
                                </span>
                                <span className="font-mono text-zinc-500">{s.ms} ms</span>
                              </li>
                            ))}
                          </ol>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {/* Live Agent Steps Panel */}
            {asking && (
              <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 space-y-2.5">
                <LatticeLoader
                  status="working"
                  label="Thinking"
                  pattern="orbit"
                  grid={3}
                  shape="round"
                  glow
                  showTimer
                  fontSize={13}
                />
                {liveSteps.length > 0 && (
                  <ol className="space-y-1 text-xs text-zinc-400">
                    {liveSteps.map((s, idx) => (
                      <li key={idx} className="flex items-center justify-between gap-2">
                        <span>
                          ✓{" "}
                          <span className="font-medium text-zinc-200">
                            {s.label || s.node}
                          </span>
                          {" — "}
                          {s.output_summary}
                        </span>
                        <span className="font-mono text-zinc-500">{s.ms} ms</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )}
          </div>

          {error && (
            <p className="shrink-0 rounded-lg border border-rose-800 bg-rose-950/60 px-4 py-2.5 text-sm text-rose-300">
              {error}
            </p>
          )}

          {/* PromptBar Input */}
          <div className="shrink-0 flex justify-center pt-1">
            <SpecularButton
              as="div"
              radius={16}
              tint="#ffffff"
              tintOpacity={0.03}
              lineColor="#ffffff"
              baseColor="#525252"
              intensity={1.35}
              idleIntensity={0.55}
              shineSize={12}
              shineFade={36}
              thickness={1.4}
              glow={1.25}
              followMouse
              proximity={260}
              style={{ width: "min(860px, 100%)" }}
            >
              <PromptBar
                placeholder="Ask a question about your documents..."
                busy={asking}
                onSend={(text) => handleAsk(text)}
                onStop={() => {
                  controllerRef.current?.abort();
                  setAsking(false);
                }}
                width={860}
                radius={16}
                maxRows={5}
              />
            </SpecularButton>
          </div>
        </main>

        {/* Citation Side Panel */}
        {activeCitation && (
          <aside className="w-full lg:w-80 border-t lg:border-t-0 lg:border-l border-zinc-800 bg-zinc-900 p-5 space-y-4 shrink-0 overflow-y-auto">
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Citation [{activeCitation.index}]
                </span>
                <h2 className="text-base font-semibold text-zinc-100 mt-0.5">
                  {activeCitation.document_title}
                </h2>
              </div>
              <button
                onClick={() => setActiveCitation(null)}
                className="text-sm text-zinc-400 hover:text-zinc-100"
              >
                ✕
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5 text-xs">
              <span className="rounded bg-blue-950/70 border border-blue-800/60 px-2 py-0.5 font-medium text-blue-300">
                {activeCitation.version_label || `v${activeCitation.version_number}`} ·{" "}
                {activeCitation.effective_from}
              </span>
              {!activeCitation.is_current && (
                <span className="rounded bg-amber-950/70 border border-amber-800/60 px-2 py-0.5 font-medium text-amber-300">
                  Superseded
                </span>
              )}
              {activeCitation.page !== null && (
                <span className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-300">
                  Page {activeCitation.page}
                </span>
              )}
            </div>

            <div className="space-y-1">
              <div className="text-xs font-medium text-zinc-400">Verified quote</div>
              <blockquote className="rounded-lg border border-amber-800/60 bg-amber-950/30 p-3 text-xs text-amber-100 leading-relaxed">
                &ldquo;{activeCitation.quote}&rdquo;
              </blockquote>
            </div>

            <Link
              href={`/documents/${activeCitation.document_id}?version=${activeCitation.version_number}&page=${activeCitation.page ?? 1}&chunk=${activeCitation.chunk_id}`}
              className="block w-full text-center rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-900 hover:bg-white"
            >
              Open in document
            </Link>
          </aside>
        )}
      </div>
    </AuthGuard>
  );
}
