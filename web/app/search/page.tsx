"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { File02Icon, SparklesIcon } from "@hugeicons/core-free-icons";
import { AuthGuard } from "@/components/AuthGuard";
import LatticeLoader from "@/components/LatticeLoader";
import PromptBar, { type PromptBarSendMeta } from "@/components/PromptBar";
import SpecularButton from "@/components/SpecularButton";
import Strands from "@/components/Strands";
import { API_URL, apiFetch, type DocumentItem } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

interface SearchResultItem {
  chunk_id: number;
  document_id: string;
  version_id: string;
  version_number: number;
  document_title: string;
  kind: string | null;
  version_label: string | null;
  effective_from: string;
  effective_to: string | null;
  is_current: boolean;
  page: number | null;
  heading: string | null;
  content: string;
  snippet: string;
  score: number;
}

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

export default function SearchPage() {
  const { token } = useAuth();
  const [lastQuery, setLastQuery] = useState("");
  const [mode, setMode] = useState<"current" | "as_of" | "all">("current");
  const [asOf, setAsOf] = useState("");
  const [selectedDocId, setSelectedDocId] = useState("");
  const [kind, setKind] = useState("");
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [aiNotFound, setAiNotFound] = useState(false);
  const [aiCitations, setAiCitations] = useState<CitationItem[]>([]);
  const [aiSteps, setAiSteps] = useState<AgentStep[]>([]);
  const [showSteps, setShowSteps] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setAsOf(new Date().toISOString().slice(0, 10));
  }, []);

  useEffect(() => {
    if (!token) return;
    apiFetch<DocumentItem[]>("/documents", token)
      .then(setDocs)
      .catch(() => null);
  }, [token]);

  async function handlePromptSend(text: string, _meta: PromptBarSendMeta) {
    if (!token || !text.trim()) return;
    const q = text.trim();
    setLastQuery(q);
    setBusy(true);
    setError(null);
    setSearched(true);
    setAiAnswer(null);
    setAiNotFound(false);
    setAiCitations([]);
    setAiSteps([]);

    controllerRef.current?.abort();
    const ctrl = new AbortController();
    controllerRef.current = ctrl;

    const searchReq = apiFetch<SearchResultItem[]>("/search", token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: ctrl.signal,
      body: JSON.stringify({
        query: q,
        mode,
        as_of: mode === "as_of" ? asOf : null,
        document_ids: selectedDocId ? [selectedDocId] : null,
        kind: kind || null,
      }),
    })
      .then((data) => setResults(data))
      .catch((err) => {
        if ((err as Error)?.name !== "AbortError") {
          setError(err instanceof Error ? err.message : "Search failed");
        }
      });

    const chatReq = (async () => {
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
            mode,
            as_of: mode === "as_of" ? asOf : null,
            document_ids: selectedDocId ? [selectedDocId] : null,
          }),
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.detail ?? `LLM request failed (${res.status})`);
        }
        const reader = res.body?.getReader();
        if (!reader) return;

        const decoder = new TextDecoder();
        let buffer = "";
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
              if (line.startsWith("event:")) eventName = line.slice(6).trim();
              else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
            }
            if (!dataStr) continue;
            const parsed = JSON.parse(dataStr);
            if (eventName === "step") {
              setAiSteps((prev) => [...prev, parsed as AgentStep]);
            } else if (eventName === "answer") {
              setAiAnswer(parsed.answer);
              setAiNotFound(Boolean(parsed.not_found));
            } else if (eventName === "citations") {
              setAiCitations(parsed as CitationItem[]);
            }
          }
        }
      } catch (err) {
        if ((err as Error)?.name !== "AbortError") {
          setError((prev) => prev ?? (err instanceof Error ? err.message : "AI answer failed"));
        }
      }
    })();

    await Promise.allSettled([searchReq, chatReq]);
    setBusy(false);
  }

  return (
    <AuthGuard>
      <div className="h-[calc(100vh-57px)] flex flex-col bg-zinc-950 text-zinc-100">
        {/* Scrollable Results Area Above */}
        <main className="flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-4xl space-y-6">
            {/* Compact Header + Version / Document Filters */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="text-xl font-semibold text-zinc-100">
                  Search &amp; Ask
                </h1>
                <p className="text-xs text-zinc-400">
                  Vector + full-text similarity search with LLM-refined, verified answers.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="inline-flex rounded-lg border border-zinc-800 p-0.5 bg-zinc-900">
                  {(
                    [
                      ["current", "Current"],
                      ["as_of", "As of"],
                      ["all", "All"],
                    ] as const
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMode(m)}
                      className={`rounded-md px-2.5 py-1 font-medium ${
                        mode === m
                          ? "bg-zinc-100 text-zinc-900"
                          : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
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
                    className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
                  />
                )}

                <select
                  value={selectedDocId}
                  onChange={(e) => setSelectedDocId(e.target.value)}
                  className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
                >
                  <option value="">All docs</option>
                  {docs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </select>

                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                  className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
                >
                  <option value="">All kinds</option>
                  <option value="contract">Contract</option>
                  <option value="policy">Policy</option>
                  <option value="terms">Terms</option>
                  <option value="handbook">Handbook</option>
                  <option value="report">Report</option>
                  <option value="other">Other</option>
                </select>
              </div>
            </div>

            {error && (
              <p className="rounded-lg border border-rose-800 bg-rose-950/60 px-4 py-3 text-sm text-rose-300">
                {error}
              </p>
            )}

            {!searched && !busy && (
              <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/50 px-6 pb-8 pt-4 text-center space-y-3">
                <div className="mx-auto h-52 w-full max-w-md">
                  <Strands glass={true} energy={0.6} />
                </div>
                <p className="text-base font-medium text-zinc-100">
                  Hybrid retrieval across every active or historical version
                </p>
                <p className="mx-auto max-w-xl text-sm text-zinc-400">
                  Search clauses, defined terms, or concepts below. Redmark ranks
                  matching passages and synthesizes a cited answer from verified text.
                </p>
              </div>
            )}

            {/* LLM Refined Answer Card */}
            {(busy || aiAnswer !== null) && (
              <section
                className={`rounded-2xl border p-5 space-y-3 ${
                  aiNotFound
                    ? "border-amber-800/70 bg-amber-950/30 text-amber-200"
                    : "border-zinc-800 bg-zinc-900 text-zinc-100"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <LatticeLoader
                      status={busy ? "working" : error && aiAnswer === null ? "error" : "done"}
                      label="Thinking"
                      doneLabel="Answered in"
                      errorLabel="Failed after"
                      pattern="orbit"
                      grid={3}
                      shape="round"
                      glow
                      showTimer
                      fontSize={13}
                    />
                    {lastQuery && (
                      <span className="text-xs text-zinc-400 truncate max-w-md">
                        for &ldquo;{lastQuery}&rdquo;
                      </span>
                    )}
                  </div>
                  {aiSteps.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowSteps((s) => !s)}
                      className="text-xs font-medium text-zinc-400 hover:text-zinc-100"
                    >
                      {showSteps
                        ? "▾ Hide agent steps"
                        : `▸ Agent steps (${aiSteps.length})`}
                    </button>
                  )}
                </div>

                {aiAnswer !== null ? (
                  <p className="text-sm leading-relaxed whitespace-pre-wrap">
                    {aiAnswer}
                  </p>
                ) : (
                  <p className="text-sm text-zinc-400">
                    Searching vector database and synthesizing grounded answer...
                  </p>
                )}

                {aiCitations.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-zinc-800">
                    {aiCitations.map((c) => (
                      <Link
                        key={c.index}
                        href={`/documents/${c.document_id}?version=${c.version_number}&page=${c.page ?? 1}&chunk=${c.chunk_id}`}
                        className="rounded-full border border-zinc-700 bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
                        title={c.quote}
                      >
                        [{c.index}] {c.document_title} ({c.version_label || `v${c.version_number}`}, p.{c.page ?? "?"})
                      </Link>
                    ))}
                  </div>
                )}

                {(busy || showSteps) && aiSteps.length > 0 && (
                  <ol className="pt-2 border-t border-zinc-800 space-y-1 text-xs text-zinc-400">
                    {aiSteps.map((s, idx) => (
                      <li key={idx} className="flex items-center justify-between gap-2">
                        <span>
                          ✓ <span className="font-medium text-zinc-200">{s.label || s.node}</span>
                          {" — "}
                          {s.output_summary}
                        </span>
                        <span className="font-mono text-zinc-500">{s.ms} ms</span>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            )}

            {/* Vector + Keyword Similarity Passages */}
            {searched && !busy && results.length === 0 ? (
              <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-10 text-center text-sm text-zinc-400">
                No matching passages found for this version filter.
              </div>
            ) : results.length > 0 ? (
              <section className="space-y-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Top Similarity Passages ({results.length})
                </h2>
                {results.map((r) => (
                  <Link
                    key={r.chunk_id}
                    href={`/documents/${r.document_id}?version=${r.version_number}&page=${r.page ?? 1}&chunk=${r.chunk_id}`}
                    className="block rounded-xl border border-zinc-800 bg-zinc-900 p-4 hover:border-zinc-600 transition-colors space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-sm text-zinc-100">
                          {r.document_title}
                        </span>
                        <span className="rounded bg-blue-950/70 border border-blue-800/60 px-2 py-0.5 font-medium text-blue-300">
                          {r.version_label || `v${r.version_number}`} · {r.effective_from}
                        </span>
                        {!r.is_current && (
                          <span className="rounded bg-amber-950/70 border border-amber-800/60 px-2 py-0.5 font-medium text-amber-300">
                            Superseded
                          </span>
                        )}
                        {r.page !== null && (
                          <span className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-300">
                            p.{r.page}
                          </span>
                        )}
                        {r.heading && (
                          <span className="text-zinc-400">§ {r.heading}</span>
                        )}
                      </div>
                      <span className="text-xs font-mono text-zinc-500">
                        score {r.score.toFixed(4)}
                      </span>
                    </div>

                    <p
                      className="text-sm text-zinc-300 leading-relaxed [&_mark]:bg-amber-500/30 [&_mark]:text-amber-200 [&_mark]:px-0.5 [&_mark]:rounded"
                      dangerouslySetInnerHTML={{ __html: r.snippet }}
                    />
                  </Link>
                ))}
              </section>
            ) : null}
          </div>
        </main>

        {/* Bottom Docked PromptBar (Antigravity-style) */}
        <footer className="shrink-0 border-t border-zinc-800 bg-zinc-950/95 backdrop-blur px-6 py-4">
          <div className="mx-auto max-w-4xl flex justify-center">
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
              style={{ width: "min(896px, 100%)" }}
            >
              <PromptBar
                placeholder='Ask a question or search (e.g. "What is the termination notice period?", "Section 4.2")...'
                sources={[
                  {
                    key: "docs",
                    name: "Documents",
                    description: "Search across your library",
                    icon: File02Icon,
                  },
                  {
                    key: "vector",
                    name: "Vector similarity",
                    description: "pgvector + full-text hybrid",
                    icon: SparklesIcon,
                  },
                ]}
                commands={[
                  {
                    key: "summarize",
                    name: "/summarize",
                    description: "Summarize matching passages",
                  },
                  {
                    key: "compare",
                    name: "/compare",
                    description: "Compare across document versions",
                  },
                ]}
                models={[
                  { key: "gemini-2.5-flash", name: "Gemini 2.5 Flash", tag: "Primary" },
                  { key: "groq-fallback", name: "Groq Fallback", tag: "Fast" },
                ]}
                efforts={["Low", "Medium", "High", "Max"]}
                defaultEffort="Medium"
                busy={busy}
                onSend={handlePromptSend}
                onStop={() => {
                  controllerRef.current?.abort();
                  setBusy(false);
                }}
                width={896}
                radius={16}
                maxRows={5}
              />
            </SpecularButton>
          </div>
        </footer>
      </div>
    </AuthGuard>
  );
}
