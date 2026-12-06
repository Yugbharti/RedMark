"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { AuthGuard } from "@/components/AuthGuard";
import LatticeLoader from "@/components/LatticeLoader";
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
      <main className="min-h-[calc(100vh-57px)] bg-zinc-950 text-zinc-100">
        <div className="mx-auto max-w-6xl px-6 py-8 space-y-6">
          <div className="flex items-center justify-between">
            <Link href="/library" className="text-sm text-zinc-400 hover:text-zinc-100">
              ← Back to Library
            </Link>
            {doc && (
              <div className="flex gap-2">
                {doc.versions.length >= 2 && (
                  <button
                    onClick={() => runCompare(fromVer, toVer)}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm font-medium text-zinc-200 hover:bg-zinc-800"
                  >
                    Compare versions
                  </button>
                )}
                {canEdit && (
                  <>
                    <button
                      onClick={() => setShowShareModal(true)}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm font-medium text-zinc-200 hover:bg-zinc-800"
                    >
                      Share
                    </button>
                    <button
                      onClick={() => setShowVersionModal(true)}
                      className="rounded-lg bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-900 hover:bg-white"
                    >
                      New version
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {error && (
            <p className="rounded-lg border border-rose-800 bg-rose-950/60 px-4 py-3 text-sm text-rose-300">
              {error}
            </p>
          )}

          {doc && (
            <>
              <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-2">
                <h1 className="text-2xl font-semibold text-zinc-100">{doc.title}</h1>
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                  {doc.kind && (
                    <span className="rounded bg-zinc-800 px-2 py-0.5 font-medium text-zinc-200">
                      {doc.kind}
                    </span>
                  )}
                  {doc.tags.map((t) => (
                    <span key={t} className="rounded-full bg-zinc-800 px-2 py-0.5 text-zinc-300">
                      #{t}
                    </span>
                  ))}
                  <span>Owner: {doc.owner_name || doc.owner_email}</span>
                </div>
              </div>

              {/* Horizontal Version Timeline */}
              <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-4">
                <h2 className="text-base font-semibold text-zinc-100">
                  Version Timeline
                </h2>
                <div className="flex gap-4 overflow-x-auto pb-2">
                  {versionsAsc.map((v) => (
                    <div
                      key={v.id}
                      className={`min-w-[250px] rounded-xl border p-4 space-y-2 shrink-0 ${
                        v.is_current
                          ? "border-emerald-700/70 bg-emerald-950/20"
                          : "border-zinc-800 bg-zinc-950/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-zinc-100">
                          {v.label || `v${v.version_number}`}
                        </span>
                        <div className="flex items-center gap-1">
                          {v.is_current && (
                            <span className="rounded-full bg-emerald-950/80 border border-emerald-800/60 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                              Current
                            </span>
                          )}
                          <span className="rounded bg-zinc-800 px-2 py-0.5 text-[11px] capitalize text-zinc-300">
                            {v.status}
                          </span>
                        </div>
                      </div>

                      <p className="text-xs text-zinc-400">
                        {v.effective_from} → {v.effective_to ?? "present"}
                      </p>
                      <p className="text-xs text-zinc-500">
                        {formatBytes(v.size_bytes)}
                        {v.page_count !== null ? ` · ${v.page_count}p` : ""}
                        {v.chunk_count !== null ? ` · ${v.chunk_count}c` : ""}
                      </p>
                      {v.change_note && (
                        <p className="text-xs text-zinc-300 italic line-clamp-2">
                          {v.change_note}
                        </p>
                      )}
                      {v.error && <p className="text-xs text-rose-400">{v.error}</p>}

                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <button
                          onClick={() => handleDownload(v.version_number, v.filename)}
                          className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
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
                            className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
                          >
                            Compare
                          </button>
                        )}
                        {canEdit && !v.is_current && (
                          <button
                            onClick={() => handleMakeCurrent(v.version_number)}
                            className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
                          >
                            Make current
                          </button>
                        )}
                        {canEdit && (v.status === "failed" || v.status === "ready") && (
                          <button
                            onClick={() => handleRetry(v.version_number)}
                            className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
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
                <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-zinc-100">
                        Compare Versions
                      </h2>
                      <select
                        value={fromVer}
                        onChange={(e) => setFromVer(Number(e.target.value))}
                        className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-200"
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
                        className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-200"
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
                        className="rounded-lg bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-900 hover:bg-white disabled:opacity-50"
                      >
                        {comparing ? "Comparing..." : "Run diff"}
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={handleSummarize}
                        disabled={summarizing || !compareRes?.changes.length}
                        className="rounded-lg border border-zinc-600 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                      >
                        {summarizing ? "Summarizing..." : "Summarize changes"}
                      </button>
                      <button
                        onClick={() => setShowCompare(false)}
                        className="text-xs text-zinc-400 hover:text-zinc-100"
                      >
                        Close
                      </button>
                    </div>
                  </div>

                  {(comparing || summarizing) && (
                    <div className="py-1">
                      <LatticeLoader
                        status="working"
                        label={summarizing ? "Summarizing changes" : "Comparing versions"}
                        pattern="orbit"
                        grid={3}
                        shape="round"
                        glow
                        showTimer
                        fontSize={13}
                      />
                    </div>
                  )}

                  {summaryItems && (
                    <div className="rounded-xl border border-blue-800/60 bg-blue-950/30 p-4 space-y-3">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-blue-300">
                        Verified Change Summary
                      </h3>
                      {summaryItems.length === 0 ? (
                        <p className="text-xs text-zinc-400">No verified change items returned.</p>
                      ) : (
                        summaryItems.map((item, i) => (
                          <div key={i} className="rounded-lg bg-zinc-900 p-3 border border-zinc-800 space-y-1.5 text-xs">
                            <div className="font-semibold text-zinc-100">{item.what_changed}</div>
                            {item.old_quote && (
                              <div className="text-rose-300 bg-rose-950/50 px-2 py-1 rounded">
                                Old: &ldquo;{item.old_quote}&rdquo;
                              </div>
                            )}
                            {item.new_quote && (
                              <div className="text-emerald-300 bg-emerald-950/50 px-2 py-1 rounded">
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
                      <p className="text-sm text-zinc-400">
                        No substantive text differences found between these versions.
                      </p>
                    ) : (
                      <div className="space-y-4">
                        <div className="flex flex-wrap gap-2">
                          {compareRes.changes.map((c) => (
                            <a
                              key={c.id}
                              href={`#${c.id}`}
                              className="rounded-full border border-zinc-700 bg-zinc-950 px-2.5 py-0.5 text-xs text-zinc-300 hover:bg-zinc-800"
                            >
                              {c.heading || c.id} (p.{c.page_from ?? "?"} → p.{c.page_to ?? "?"})
                              {c.numeric_changes.length > 0 ? " · numeric" : ""}
                            </a>
                          ))}
                        </div>

                        {compareRes.changes.map((c) => (
                          <div
                            id={c.id}
                            key={c.id}
                            className="rounded-xl border border-zinc-800 overflow-hidden"
                          >
                            <div className="bg-zinc-950 px-4 py-2 border-b border-zinc-800 flex items-center justify-between text-xs">
                              <span className="font-medium text-zinc-200">
                                § {c.heading || "Section"} (p.{c.page_from ?? "?"} → p.{c.page_to ?? "?"})
                              </span>
                              {c.numeric_changes.length > 0 && (
                                <span className="rounded bg-amber-950/80 border border-amber-800/60 px-2 py-0.5 font-medium text-amber-300">
                                  {c.numeric_changes.join(" | ")}
                                </span>
                              )}
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-zinc-800 text-xs leading-relaxed bg-zinc-900">
                              <div className="p-4 space-x-1">
                                {c.old_segments.map((seg, i) => (
                                  <span
                                    key={i}
                                    className={
                                      seg.kind === "delete"
                                        ? seg.is_numeric
                                          ? "bg-rose-900/70 text-rose-100 font-semibold px-1 rounded underline decoration-rose-400"
                                          : "bg-rose-950/80 text-rose-300 px-0.5 rounded line-through"
                                        : "text-zinc-300"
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
                                          ? "bg-emerald-900/70 text-emerald-100 font-semibold px-1 rounded underline decoration-emerald-400"
                                          : "bg-emerald-950/80 text-emerald-300 px-0.5 rounded"
                                        : "text-zinc-300"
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
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-zinc-100">
                      Extracted Text — v{pageData.version_number}, Page {pageData.page}
                    </h2>
                    <Link
                      href={`/documents/${doc.id}`}
                      className="text-xs text-zinc-400 hover:text-zinc-100"
                    >
                      Close viewer
                    </Link>
                  </div>
                  {pageData.chunks.length === 0 ? (
                    <p className="text-sm text-zinc-400">No text extracted for this page.</p>
                  ) : (
                    <div className="space-y-2">
                      {pageData.chunks.map((c) => {
                        const isHighlighted = highlightChunkId === String(c.id);
                        return (
                          <div
                            key={c.id}
                            className={`rounded-lg border p-3 text-sm leading-relaxed whitespace-pre-wrap ${
                              isHighlighted
                                ? "border-amber-600/70 bg-amber-950/30 text-amber-100"
                                : "border-zinc-800 bg-zinc-950/60 text-zinc-300"
                            }`}
                          >
                            {c.heading && (
                              <div className="text-xs font-semibold text-zinc-400 mb-1">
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
        </div>
      </main>
    </AuthGuard>
  );
}

export default function DocumentDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[60vh] flex items-center justify-center text-sm text-zinc-400">
          Loading document...
        </div>
      }
    >
      <DocumentDetailContent />
    </Suspense>
  );
}
