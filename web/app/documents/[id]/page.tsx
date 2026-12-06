"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { AuthGuard } from "@/components/AuthGuard";
import { NewVersionModal } from "@/components/NewVersionModal";
import { ShareModal } from "@/components/ShareModal";
import { API_URL, apiFetch, formatBytes, type DocumentDetail } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

interface PageChunk {
  id: number;
  ordinal: number | null;
  heading: string | null;
  content: string;
}

interface PageTextResponse {
  document_id: string;
  version_number: number;
  page: number;
  chunks: PageChunk[];
}

interface DiffSegment {
  kind: "equal" | "delete" | "insert" | string;
  text: string;
  is_numeric: boolean;
}

interface CompareChange {
  id: string;
  page_from: number | null;
  page_to: number | null;
  heading: string | null;
  old_text: string;
  new_text: string;
  old_segments: DiffSegment[];
  new_segments: DiffSegment[];
  numeric_changes: string[];
}

interface CompareResult {
  document_id: string;
  document_title: string;
  from_version: number;
  to_version: number;
  from_label: string | null;
  to_label: string | null;
  changes: CompareChange[];
}

interface SummaryItem {
  what_changed: string;
  old_quote: string;
  new_quote: string;
  page_from: number | null;
  page_to: number | null;
}

function DocumentDetailContent() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const viewVersion = searchParams.get("version");
  const viewPage = searchParams.get("page");
  const highlightChunkId = searchParams.get("chunk");
  const { user, token } = useAuth();
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [pageData, setPageData] = useState<PageTextResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showVersionModal, setShowVersionModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);

  // Compare state
  const [showCompare, setShowCompare] = useState(false);
  const [fromVer, setFromVer] = useState<number>(1);
  const [toVer, setToVer] = useState<number>(2);
  const [compareRes, setCompareRes] = useState<CompareResult | null>(null);
  const [comparing, setComparing] = useState(false);
  const [summaryItems, setSummaryItems] = useState<SummaryItem[] | null>(null);
  const [summarizing, setSummarizing] = useState(false);

  const loadDoc = useCallback(async () => {
    if (!token || !params?.id) return;
    try {
      const data = await apiFetch<DocumentDetail>(`/documents/${params.id}`, token);
      setDoc(data);
      if (data.versions.length >= 2) {
        const asc = [...data.versions].sort(
          (a, b) => a.version_number - b.version_number
        );
        setFromVer(asc[asc.length - 2].version_number);
        setToVer(asc[asc.length - 1].version_number);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load document");
    }
  }, [token, params?.id]);

  useEffect(() => {
    loadDoc();
  }, [loadDoc]);

  useEffect(() => {
    if (!token || !params?.id || !viewVersion || !viewPage) {
      setPageData(null);
      return;
    }
    apiFetch<PageTextResponse>(
      `/documents/${params.id}/versions/${viewVersion}/pages/${viewPage}`,
      token
    )
      .then(setPageData)
      .catch(() => setPageData(null));
  }, [token, params?.id, viewVersion, viewPage]);

  useEffect(() => {
    const hasActive = doc?.versions.some(
      (v) => v.status === "queued" || v.status === "processing"
    );
    if (!hasActive) return;
    const timer = setInterval(() => {
      loadDoc();
    }, 3000);
    return () => clearInterval(timer);
  }, [doc, loadDoc]);

  async function handleRetry(versionNumber: number) {
    if (!token || !doc) return;
    setError(null);
    try {
      await apiFetch(
        `/documents/${doc.id}/versions/${versionNumber}/reprocess`,
        token,
        { method: "POST" }
      );
      await loadDoc();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reprocess failed");
    }
  }

  async function handleMakeCurrent(versionNumber: number) {
    if (!token || !doc) return;
    setError(null);
    try {
      await apiFetch(
        `/documents/${doc.id}/versions/${versionNumber}/make-current`,
        token,
        { method: "POST" }
      );
      await loadDoc();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not set current version");
    }
  }

  async function runCompare(vFrom: number, vTo: number) {
    if (!token || !doc) return;
    setShowCompare(true);
    setComparing(true);
    setSummaryItems(null);
    setError(null);
    try {
      const res = await apiFetch<CompareResult>("/compare", token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          document_id: doc.id,
          from_version: vFrom,
          to_version: vTo,
        }),
      });
      setCompareRes(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Compare failed");
    } finally {
      setComparing(false);
    }
  }

  async function handleSummarize() {
    if (!token || !doc) return;
    setSummarizing(true);
    setError(null);
    try {
      const items = await apiFetch<SummaryItem[]>("/compare/summary", token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          document_id: doc.id,
          from_version: fromVer,
          to_version: toVer,
        }),
      });
      setSummaryItems(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Summary failed");
    } finally {
      setSummarizing(false);
    }
  }

  async function handleDownload(versionNumber: number, filename: string | null) {
    if (!token || !doc) return;
    const res = await fetch(
      `${API_URL}/documents/${doc.id}/versions/${versionNumber}/download`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename ?? `${doc.title}-v${versionNumber}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const canEdit =
    doc &&
    (user?.role === "admin" ||
      (user?.role === "editor" && doc.owner_id === user?.id));

  const versionsAsc = doc
    ? [...doc.versions].sort((a, b) => a.version_number - b.version_number)
    : [];

  return (
    <AuthGuard>
      <main className="mx-auto max-w-6xl px-6 py-8 space-y-6">
        <div className="flex items-center justify-between">
          <Link href="/library" className="text-sm text-zinc-600 hover:text-zinc-900">
            ← Back to Library
          </Link>
          {doc && (
            <div className="flex gap-2">
              {doc.versions.length >= 2 && (
                <button
                  onClick={() => runCompare(fromVer, toVer)}
                  className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100"
                >
                  Compare versions
                </button>
              )}
              {canEdit && (
                <>
                  <button
                    onClick={() => setShowShareModal(true)}
                    className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100"
                  >
                    Share
                  </button>
                  <button
                    onClick={() => setShowVersionModal(true)}
                    className="rounded-lg bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-800"
                  >
                    New version
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {error && (
          <p className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
          </p>
        )}

        {doc && (
          <>
            <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm space-y-2">
              <h1 className="text-2xl font-semibold text-zinc-900">{doc.title}</h1>
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-600">
                {doc.kind && (
                  <span className="rounded bg-zinc-100 px-2 py-0.5 font-medium">
                    {doc.kind}
                  </span>
                )}
                {doc.tags.map((t) => (
                  <span key={t} className="rounded-full bg-zinc-100 px-2 py-0.5">
                    #{t}
                  </span>
                ))}
                <span>Owner: {doc.owner_name || doc.owner_email}</span>
              </div>
            </div>

            {/* Horizontal Version Timeline */}
            <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm space-y-4">
              <h2 className="text-base font-semibold text-zinc-900">
                Version Timeline
              </h2>
              <div className="flex gap-4 overflow-x-auto pb-2">
                {versionsAsc.map((v) => (
                  <div
                    key={v.id}
                    className={`min-w-[250px] rounded-xl border p-4 space-y-2 shrink-0 ${
                      v.is_current
                        ? "border-emerald-300 bg-emerald-50/40"
                        : "border-zinc-200 bg-zinc-50/50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-zinc-900">
                        {v.label || `v${v.version_number}`}
                      </span>
                      <div className="flex items-center gap-1">
                        {v.is_current && (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                            Current
                          </span>
                        )}
                        <span className="rounded bg-zinc-100 px-2 py-0.5 text-[11px] capitalize text-zinc-700">
                          {v.status}
                        </span>
                      </div>
                    </div>

                    <p className="text-xs text-zinc-600">
                      {v.effective_from} → {v.effective_to ?? "present"}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {formatBytes(v.size_bytes)}
                      {v.page_count !== null ? ` · ${v.page_count}p` : ""}
                      {v.chunk_count !== null ? ` · ${v.chunk_count}c` : ""}
                    </p>
                    {v.change_note && (
                      <p className="text-xs text-zinc-700 italic line-clamp-2">
                        {v.change_note}
                      </p>
                    )}
                    {v.error && <p className="text-xs text-rose-600">{v.error}</p>}

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <button
                        onClick={() => handleDownload(v.version_number, v.filename)}
                        className="rounded border border-zinc-300 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100"
                      >
                        Download
                      </button>
                      {doc.versions.length >= 2 && !v.is_current && doc.current_version && (
                        <button
                          onClick={() => {
                            setFromVer(v.version_number);
                            setToVer(doc.current_version!.version_number);
                            runCompare(v.version_number, doc.current_version!.version_number);
                          }}
                          className="rounded border border-zinc-300 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100"
                        >
                          Compare
                        </button>
                      )}
                      {canEdit && !v.is_current && (
                        <button
                          onClick={() => handleMakeCurrent(v.version_number)}
                          className="rounded border border-zinc-300 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100"
                        >
                          Make current
                        </button>
                      )}
                      {canEdit && (v.status === "failed" || v.status === "ready") && (
                        <button
                          onClick={() => handleRetry(v.version_number)}
                          className="rounded border border-zinc-300 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100"
                        >
                          {v.status === "failed" ? "Retry" : "Reprocess"}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Compare View */}
            {showCompare && (
              <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-zinc-900">
                      Compare Versions
                    </h2>
                    <select
                      value={fromVer}
                      onChange={(e) => setFromVer(Number(e.target.value))}
                      className="rounded-lg border border-zinc-300 px-2.5 py-1 text-xs"
                    >
                      {versionsAsc.map((v) => (
                        <option key={v.id} value={v.version_number}>
                          {v.label || `v${v.version_number}`}
                        </option>
                      ))}
                    </select>
                    <span className="text-xs text-zinc-500">→</span>
                    <select
                      value={toVer}
                      onChange={(e) => setToVer(Number(e.target.value))}
                      className="rounded-lg border border-zinc-300 px-2.5 py-1 text-xs"
                    >
                      {versionsAsc.map((v) => (
                        <option key={v.id} value={v.version_number}>
                          {v.label || `v${v.version_number}`}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => runCompare(fromVer, toVer)}
                      disabled={comparing}
                      className="rounded-lg bg-zinc-900 px-3 py-1 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
                    >
                      {comparing ? "Comparing..." : "Run diff"}
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleSummarize}
                      disabled={summarizing || !compareRes?.changes.length}
                      className="rounded-lg border border-zinc-900 px-3 py-1 text-xs font-medium text-zinc-900 hover:bg-zinc-100 disabled:opacity-50"
                    >
                      {summarizing ? "Summarizing..." : "Summarize changes"}
                    </button>
                    <button
                      onClick={() => setShowCompare(false)}
                      className="text-xs text-zinc-500 hover:text-zinc-900"
                    >
                      Close
                    </button>
                  </div>
                </div>

                {summaryItems && (
                  <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-blue-900">
                      Verified Change Summary
                    </h3>
                    {summaryItems.length === 0 ? (
                      <p className="text-xs text-zinc-600">No verified change items returned.</p>
                    ) : (
                      summaryItems.map((item, i) => (
                        <div key={i} className="rounded-lg bg-white p-3 border border-blue-100 space-y-1.5 text-xs">
                          <div className="font-semibold text-zinc-900">{item.what_changed}</div>
                          {item.old_quote && (
                            <div className="text-rose-700 bg-rose-50 px-2 py-1 rounded">
                              Old: &ldquo;{item.old_quote}&rdquo;
                            </div>
                          )}
                          {item.new_quote && (
                            <div className="text-emerald-700 bg-emerald-50 px-2 py-1 rounded">
                              New: &ldquo;{item.new_quote}&rdquo;
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {compareRes && (
                  compareRes.changes.length === 0 ? (
                    <p className="text-sm text-zinc-500">
                      No substantive text differences found between these versions.
                    </p>
                  ) : (
                    <div className="space-y-4">
                      {/* Change jump list */}
                      <div className="flex flex-wrap gap-2">
                        {compareRes.changes.map((c) => (
                          <a
                            key={c.id}
                            href={`#${c.id}`}
                            className="rounded-full border border-zinc-300 bg-zinc-50 px-2.5 py-0.5 text-xs text-zinc-700 hover:bg-zinc-100"
                          >
                            {c.heading || c.id} (p.{c.page_from ?? "?"} → p.{c.page_to ?? "?"})
                            {c.numeric_changes.length > 0 ? " · numeric" : ""}
                          </a>
                        ))}
                      </div>

                      {/* Two-pane diff */}
                      {compareRes.changes.map((c) => (
                        <div
                          id={c.id}
                          key={c.id}
                          className="rounded-xl border border-zinc-200 overflow-hidden"
                        >
                          <div className="bg-zinc-50 px-4 py-2 border-b border-zinc-200 flex items-center justify-between text-xs">
                            <span className="font-medium text-zinc-800">
                              § {c.heading || "Section"} (p.{c.page_from ?? "?"} → p.{c.page_to ?? "?"})
                            </span>
                            {c.numeric_changes.length > 0 && (
                              <span className="rounded bg-amber-100 px-2 py-0.5 font-medium text-amber-900">
                                {c.numeric_changes.join(" | ")}
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-zinc-200 text-xs leading-relaxed">
                            <div className="p-4 space-x-1">
                              {c.old_segments.map((seg, i) => (
                                <span
                                  key={i}
                                  className={
                                    seg.kind === "delete"
                                      ? seg.is_numeric
                                        ? "bg-rose-200 text-rose-950 font-semibold px-1 rounded underline decoration-rose-600"
                                        : "bg-rose-100 text-rose-900 px-0.5 rounded line-through"
                                      : "text-zinc-700"
                                  }
                                >
                                  {seg.text}{" "}
                                </span>
                              ))}
                            </div>
                            <div className="p-4 space-x-1">
                              {c.new_segments.map((seg, i) => (
                                <span
                                  key={i}
                                  className={
                                    seg.kind === "insert"
                                      ? seg.is_numeric
                                        ? "bg-emerald-200 text-emerald-950 font-semibold px-1 rounded underline decoration-emerald-600"
                                        : "bg-emerald-100 text-emerald-900 px-0.5 rounded"
                                      : "text-zinc-700"
                                  }
                                >
                                  {seg.text}{" "}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                )}
              </section>
            )}

            {pageData && (
              <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-zinc-900">
                    Extracted Text — v{pageData.version_number}, Page {pageData.page}
                  </h2>
                  <Link
                    href={`/documents/${doc.id}`}
                    className="text-xs text-zinc-500 hover:text-zinc-900"
                  >
                    Close viewer
                  </Link>
                </div>
                {pageData.chunks.length === 0 ? (
                  <p className="text-sm text-zinc-500">No text extracted for this page.</p>
                ) : (
                  <div className="space-y-2">
                    {pageData.chunks.map((c) => {
                      const isHighlighted = highlightChunkId === String(c.id);
                      return (
                        <div
                          key={c.id}
                          className={`rounded-lg border p-3 text-sm leading-relaxed whitespace-pre-wrap ${
                            isHighlighted
                              ? "border-amber-400 bg-amber-50 text-zinc-900"
                              : "border-zinc-100 bg-zinc-50 text-zinc-700"
                          }`}
                        >
                          {c.heading && (
                            <div className="text-xs font-semibold text-zinc-500 mb-1">
                              § {c.heading}
                            </div>
                          )}
                          {c.content}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {showShareModal && doc && token && (
          <ShareModal
            docId={doc.id}
            docTitle={doc.title}
            token={token}
            onClose={() => setShowShareModal(false)}
          />
        )}

        {showVersionModal && doc && token && (
          <NewVersionModal
            docId={doc.id}
            docTitle={doc.title}
            token={token}
            onUploaded={loadDoc}
            onClose={() => setShowVersionModal(false)}
          />
        )}
      </main>
    </AuthGuard>
  );
}

export default function DocumentDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[60vh] flex items-center justify-center text-sm text-zinc-500">
          Loading document...
        </div>
      }
    >
      <DocumentDetailContent />
    </Suspense>
  );
}
