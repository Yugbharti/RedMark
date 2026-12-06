"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AuthGuard } from "@/components/AuthGuard";
import { apiFetch, type DocumentItem } from "@/lib/api";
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

export default function SearchPage() {
  const { token } = useAuth();
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"current" | "as_of" | "all">("current");
  const [asOf, setAsOf] = useState("");
  const [selectedDocId, setSelectedDocId] = useState("");
  const [kind, setKind] = useState("");
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAsOf(new Date().toISOString().slice(0, 10));
  }, []);

  useEffect(() => {
    if (!token) return;
    apiFetch<DocumentItem[]>("/documents", token)
      .then(setDocs)
      .catch(() => null);
  }, [token]);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !query.trim()) return;
    setLoading(true);
    setError(null);
    setSearched(true);
    try {
      const data = await apiFetch<SearchResultItem[]>("/search", token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: query.trim(),
          mode,
          as_of: mode === "as_of" ? asOf : null,
          document_ids: selectedDocId ? [selectedDocId] : null,
          kind: kind || null,
        }),
      });
      setResults(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthGuard>
      <main className="min-h-[calc(100vh-57px)] bg-zinc-50 px-6 py-8">
        <div className="mx-auto max-w-5xl space-y-6">
          <div>
            <h1 className="text-2xl font-semibold text-zinc-900">Hybrid Search</h1>
            <p className="text-sm text-zinc-600 mt-1">
              Combines semantic vector search and Postgres full-text search with version filtering.
            </p>
          </div>

          <form
            onSubmit={handleSearch}
            className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm space-y-4"
          >
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                required
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder='Search terms or concepts (e.g. "30 days", "Section 4.2", "termination notice")...'
                className="flex-1 rounded-lg border border-zinc-300 px-3.5 py-2 text-sm focus:border-zinc-900 focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading}
                className="rounded-lg bg-zinc-900 px-5 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
              >
                {loading ? "Searching..." : "Search"}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="inline-flex rounded-lg border border-zinc-300 p-0.5 bg-zinc-50">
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
                    className={`rounded-md px-3 py-1 font-medium ${
                      mode === m
                        ? "bg-zinc-900 text-white"
                        : "text-zinc-700 hover:bg-zinc-200/70"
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
                  className="rounded-lg border border-zinc-300 px-2.5 py-1 text-xs"
                />
              )}

              <select
                value={selectedDocId}
                onChange={(e) => setSelectedDocId(e.target.value)}
                className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1 text-xs"
              >
                <option value="">All documents</option>
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>

              <select
                value={kind}
                onChange={(e) => setKind(e.target.value)}
                className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1 text-xs"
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
          </form>

          {error && (
            <p className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {error}
            </p>
          )}

          {searched && !loading && results.length === 0 ? (
            <div className="rounded-2xl border border-zinc-200 bg-white p-10 text-center text-sm text-zinc-500">
              No matching passages found for this version filter.
            </div>
          ) : (
            <div className="space-y-3">
              {results.map((r) => (
                <Link
                  key={r.chunk_id}
                  href={`/documents/${r.document_id}?version=${r.version_number}&page=${r.page ?? 1}&chunk=${r.chunk_id}`}
                  className="block rounded-xl border border-zinc-200 bg-white p-4 shadow-sm hover:border-zinc-400 transition-colors space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-sm text-zinc-900">
                        {r.document_title}
                      </span>
                      <span className="rounded bg-blue-50 px-2 py-0.5 font-medium text-blue-700">
                        {r.version_label || `v${r.version_number}`} · {r.effective_from}
                      </span>
                      {!r.is_current && (
                        <span className="rounded bg-amber-100 px-2 py-0.5 font-medium text-amber-800">
                          Superseded
                        </span>
                      )}
                      {r.page !== null && (
                        <span className="rounded bg-zinc-100 px-2 py-0.5 text-zinc-700">
                          p.{r.page}
                        </span>
                      )}
                      {r.heading && (
                        <span className="text-zinc-500">§ {r.heading}</span>
                      )}
                    </div>
                    <span className="text-xs font-mono text-zinc-400">
                      score {r.score.toFixed(4)}
                    </span>
                  </div>

                  <p
                    className="text-sm text-zinc-700 leading-relaxed [&_mark]:bg-amber-200 [&_mark]:px-0.5 [&_mark]:rounded"
                    dangerouslySetInnerHTML={{ __html: r.snippet }}
                  />
                </Link>
              ))}
            </div>
          )}
        </div>
      </main>
    </AuthGuard>
  );
}
