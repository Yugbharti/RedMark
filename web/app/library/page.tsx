"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AuthGuard } from "@/components/AuthGuard";
import { NewVersionModal } from "@/components/NewVersionModal";
import { ShareModal } from "@/components/ShareModal";
import {
  API_URL,
  apiFetch,
  formatBytes,
  uploadWithProgress,
  type DocumentItem,
} from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

const STATUS_STYLES: Record<string, string> = {
  queued: "bg-zinc-100 text-zinc-700",
  processing: "bg-amber-100 text-amber-800",
  ready: "bg-emerald-100 text-emerald-800",
  failed: "bg-rose-100 text-rose-800",
};

export default function LibraryPage() {
  const { user, token } = useAuth();
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters & view state
  const [scope, setScope] = useState<"all" | "mine" | "shared">("all");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");

  // Upload state
  const [dragActive, setDragActive] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("contract");
  const [tags, setTags] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");

  useEffect(() => {
    setEffectiveFrom(new Date().toISOString().slice(0, 10));
  }, []);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  // Menus & modals
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [shareDoc, setShareDoc] = useState<DocumentItem | null>(null);
  const [versionDoc, setVersionDoc] = useState<DocumentItem | null>(null);

  const canUpload = user?.role === "editor" || user?.role === "admin";

  const loadDocs = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set("scope", scope);
      if (selectedTag) params.set("tag", selectedTag);
      if (searchQuery.trim()) params.set("q", searchQuery.trim());
      const data = await apiFetch<DocumentItem[]>(
        `/documents?${params.toString()}`,
        token
      );
      setDocs(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load documents");
    } finally {
      setLoading(false);
    }
  }, [token, scope, selectedTag, searchQuery]);

  useEffect(() => {
    loadDocs();
  }, [loadDocs]);

  // Poll every 3s while any visible document is queued or processing
  useEffect(() => {
    const hasActive = docs.some(
      (d) =>
        d.current_version?.status === "queued" ||
        d.current_version?.status === "processing"
    );
    if (!hasActive) return;
    const timer = setInterval(() => {
      loadDocs();
    }, 3000);
    return () => clearInterval(timer);
  }, [docs, loadDocs]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    docs.forEach((d) => d.tags.forEach((t) => set.add(t)));
    return Array.from(set).sort();
  }, [docs]);

  function selectFile(file: File | null) {
    if (!file) return;
    setUploadFile(file);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^.]+$/, ""));
    }
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !uploadFile) return;
    setError(null);
    setUploadProgress(0);
    const form = new FormData();
    form.append("file", uploadFile);
    form.append("title", title.trim() || uploadFile.name);
    form.append("kind", kind);
    form.append("tags", tags);
    form.append("effective_from", effectiveFrom);

    try {
      await uploadWithProgress("/documents", token, form, setUploadProgress);
      setUploadFile(null);
      setTitle("");
      setTags("");
      setUploadProgress(null);
      await loadDocs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
      setUploadProgress(null);
    }
  }

  async function handleDownload(doc: DocumentItem) {
    if (!token || !doc.current_version) return;
    const res = await fetch(
      `${API_URL}/documents/${doc.id}/versions/${doc.current_version.version_number}/download`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = doc.current_version.filename ?? `${doc.title}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleDelete(doc: DocumentItem) {
    if (!token) return;
    if (!confirm(`Delete "${doc.title}"?`)) return;
    try {
      await apiFetch(`/documents/${doc.id}`, token, { method: "DELETE" });
      await loadDocs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  }

  return (
    <AuthGuard>
      <div className="min-h-[calc(100vh-57px)] bg-zinc-50">
        <div className="mx-auto max-w-6xl px-6 py-6 space-y-6">
          {/* Free AI service warning banner */}
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            Demo uses a free AI service. Do not upload confidential files.
          </div>

          <div className="flex flex-col md:flex-row gap-6">
            {/* Left Sidebar */}
            <aside className="w-full md:w-56 shrink-0 space-y-6">
              <div className="space-y-1">
                <div className="px-3 text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Library
                </div>
                {(
                  [
                    ["all", "All"],
                    ["mine", "My documents"],
                    ["shared", "Shared with me"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => {
                      setScope(key);
                      setSelectedTag(null);
                    }}
                    className={`w-full text-left rounded-lg px-3 py-2 text-sm font-medium ${
                      scope === key && !selectedTag
                        ? "bg-zinc-900 text-white"
                        : "text-zinc-700 hover:bg-zinc-200/70"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {allTags.length > 0 && (
                <div className="space-y-1">
                  <div className="px-3 text-xs font-semibold uppercase tracking-wider text-zinc-500">
                    Tags
                  </div>
                  <div className="flex flex-wrap gap-1.5 px-2 pt-1">
                    {allTags.map((t) => (
                      <button
                        key={t}
                        onClick={() => setSelectedTag(selectedTag === t ? null : t)}
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          selectedTag === t
                            ? "bg-zinc-900 text-white"
                            : "bg-zinc-200 text-zinc-700 hover:bg-zinc-300"
                        }`}
                      >
                        #{t}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </aside>

            {/* Main Content */}
            <div className="flex-1 space-y-6">
              {/* Drag-and-drop Upload Tile (editors & admins only) */}
              {canUpload && (
                <form
                  onSubmit={handleUpload}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    selectFile(e.dataTransfer.files?.[0] ?? null);
                  }}
                  className={`rounded-2xl border-2 border-dashed p-5 transition-colors ${
                    dragActive
                      ? "border-zinc-900 bg-zinc-100"
                      : "border-zinc-300 bg-white"
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h2 className="text-sm font-semibold text-zinc-900">
                        Upload document
                      </h2>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        Drag &amp; drop a PDF, DOCX, TXT, or MD file (max 5 MB), or browse.
                      </p>
                    </div>
                    <label className="cursor-pointer rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-100">
                      {uploadFile ? uploadFile.name : "Choose file"}
                      <input
                        type="file"
                        accept=".pdf,.docx,.txt,.md"
                        className="hidden"
                        onChange={(e) => selectFile(e.target.files?.[0] ?? null)}
                      />
                    </label>
                  </div>

                  {uploadFile && (
                    <div className="mt-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 mb-1">
                          Title
                        </label>
                        <input
                          type="text"
                          required
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          className="w-full rounded-lg border border-zinc-300 px-2.5 py-1.5 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 mb-1">
                          Kind
                        </label>
                        <select
                          value={kind}
                          onChange={(e) => setKind(e.target.value)}
                          className="w-full rounded-lg border border-zinc-300 px-2.5 py-1.5 text-sm bg-white"
                        >
                          <option value="contract">Contract</option>
                          <option value="policy">Policy</option>
                          <option value="terms">Terms</option>
                          <option value="handbook">Handbook</option>
                          <option value="report">Report</option>
                          <option value="other">Other</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 mb-1">
                          Tags (comma-separated)
                        </label>
                        <input
                          type="text"
                          value={tags}
                          onChange={(e) => setTags(e.target.value)}
                          placeholder="nda, vendor"
                          className="w-full rounded-lg border border-zinc-300 px-2.5 py-1.5 text-sm"
                        />
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="date"
                          value={effectiveFrom}
                          onChange={(e) => setEffectiveFrom(e.target.value)}
                          className="w-full rounded-lg border border-zinc-300 px-2 py-1.5 text-xs"
                        />
                        <button
                          type="submit"
                          disabled={uploadProgress !== null}
                          className="shrink-0 rounded-lg bg-zinc-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
                        >
                          {uploadProgress !== null ? `${uploadProgress}%` : "Upload"}
                        </button>
                      </div>
                    </div>
                  )}

                  {uploadProgress !== null && (
                    <div className="mt-3 w-full rounded-full bg-zinc-200 h-1.5 overflow-hidden">
                      <div
                        className="bg-zinc-900 h-1.5 transition-all"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  )}
                </form>
              )}

              {/* Search & View Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter by title..."
                  className="w-full sm:w-72 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm focus:border-zinc-900 focus:outline-none"
                />
                <div className="inline-flex rounded-lg border border-zinc-300 bg-white p-0.5 text-xs font-medium">
                  <button
                    onClick={() => setViewMode("grid")}
                    className={`rounded-md px-3 py-1 ${
                      viewMode === "grid"
                        ? "bg-zinc-900 text-white"
                        : "text-zinc-600"
                    }`}
                  >
                    Grid
                  </button>
                  <button
                    onClick={() => setViewMode("table")}
                    className={`rounded-md px-3 py-1 ${
                      viewMode === "table"
                        ? "bg-zinc-900 text-white"
                        : "text-zinc-600"
                    }`}
                  >
                    Table
                  </button>
                </div>
              </div>

              {error && (
                <p className="rounded-lg bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
                  {error}
                </p>
              )}

              {loading ? (
                <p className="text-sm text-zinc-500">Loading documents...</p>
              ) : docs.length === 0 ? (
                <div className="rounded-2xl border border-zinc-200 bg-white p-10 text-center text-sm text-zinc-500">
                  No documents found.
                </div>
              ) : viewMode === "grid" ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {docs.map((doc) => {
                    const cv = doc.current_version;
                    const isOwnerOrAdmin =
                      user?.role === "admin" || doc.owner_id === user?.id;
                    return (
                      <div
                        key={doc.id}
                        className="relative rounded-xl border border-zinc-200 bg-white p-4 shadow-sm flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <Link
                              href={`/documents/${doc.id}`}
                              className="font-semibold text-zinc-900 hover:underline line-clamp-2"
                            >
                              {doc.title}
                            </Link>
                            <div className="relative">
                              <button
                                onClick={() =>
                                  setOpenMenuId(openMenuId === doc.id ? null : doc.id)
                                }
                                className="rounded px-1.5 py-0.5 text-zinc-500 hover:bg-zinc-100"
                                aria-label="Document actions"
                              >
                                ⋮
                              </button>
                              {openMenuId === doc.id && (
                                <div
                                  onMouseLeave={() => setOpenMenuId(null)}
                                  className="absolute right-0 mt-1 w-36 rounded-lg border border-zinc-200 bg-white py-1 shadow-lg z-20 text-xs"
                                >
                                  <Link
                                    href={`/documents/${doc.id}`}
                                    className="block px-3 py-1.5 text-zinc-700 hover:bg-zinc-100"
                                  >
                                    Open
                                  </Link>
                                  {canUpload && isOwnerOrAdmin && (
                                    <>
                                      <button
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          setVersionDoc(doc);
                                        }}
                                        className="w-full text-left px-3 py-1.5 text-zinc-700 hover:bg-zinc-100"
                                      >
                                        New version
                                      </button>
                                      <button
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          setShareDoc(doc);
                                        }}
                                        className="w-full text-left px-3 py-1.5 text-zinc-700 hover:bg-zinc-100"
                                      >
                                        Share
                                      </button>
                                    </>
                                  )}
                                  <button
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      handleDownload(doc);
                                    }}
                                    className="w-full text-left px-3 py-1.5 text-zinc-700 hover:bg-zinc-100"
                                  >
                                    Download
                                  </button>
                                  {canUpload && isOwnerOrAdmin && (
                                    <button
                                      onClick={() => {
                                        setOpenMenuId(null);
                                        handleDelete(doc);
                                      }}
                                      className="w-full text-left px-3 py-1.5 text-rose-600 hover:bg-rose-50"
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            {doc.kind && (
                              <span className="rounded bg-zinc-100 px-2 py-0.5 font-medium text-zinc-700">
                                {doc.kind}
                              </span>
                            )}
                            {cv && (
                              <span className="rounded bg-blue-50 px-2 py-0.5 font-medium text-blue-700">
                                {cv.label || `v${cv.version_number}`} · {cv.effective_from}
                              </span>
                            )}
                            {cv && (
                              <span
                                className={`rounded px-2 py-0.5 font-medium capitalize ${
                                  STATUS_STYLES[cv.status] ?? "bg-zinc-100 text-zinc-700"
                                }`}
                              >
                                {cv.status}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-xs text-zinc-500 pt-2 border-t border-zinc-100">
                          <span>{formatBytes(cv?.size_bytes)}</span>
                          <span className="truncate max-w-[140px]">
                            {doc.owner_name || doc.owner_email || "Unknown"}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-zinc-200 bg-white">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-zinc-200 bg-zinc-50 text-xs uppercase text-zinc-500">
                      <tr>
                        <th className="px-4 py-3">Title</th>
                        <th className="px-4 py-3">Kind</th>
                        <th className="px-4 py-3">Version</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Size</th>
                        <th className="px-4 py-3">Owner</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {docs.map((doc) => {
                        const cv = doc.current_version;
                        const isOwnerOrAdmin =
                          user?.role === "admin" || doc.owner_id === user?.id;
                        return (
                          <tr key={doc.id} className="hover:bg-zinc-50">
                            <td className="px-4 py-3 font-medium text-zinc-900">
                              <Link
                                href={`/documents/${doc.id}`}
                                className="hover:underline"
                              >
                                {doc.title}
                              </Link>
                            </td>
                            <td className="px-4 py-3 text-xs text-zinc-600">
                              {doc.kind}
                            </td>
                            <td className="px-4 py-3 text-xs text-zinc-700">
                              {cv
                                ? `${cv.label || `v${cv.version_number}`} (${cv.effective_from})`
                                : "—"}
                            </td>
                            <td className="px-4 py-3">
                              {cv && (
                                <span
                                  className={`rounded px-2 py-0.5 text-xs font-medium capitalize ${
                                    STATUS_STYLES[cv.status] ??
                                    "bg-zinc-100 text-zinc-700"
                                  }`}
                                >
                                  {cv.status}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-xs text-zinc-600">
                              {formatBytes(cv?.size_bytes)}
                            </td>
                            <td className="px-4 py-3 text-xs text-zinc-600">
                              {doc.owner_name || doc.owner_email}
                            </td>
                            <td className="px-4 py-3 text-right text-xs space-x-2">
                              <button
                                onClick={() => handleDownload(doc)}
                                className="text-zinc-700 hover:underline"
                              >
                                Download
                              </button>
                              {canUpload && isOwnerOrAdmin && (
                                <>
                                  <button
                                    onClick={() => setVersionDoc(doc)}
                                    className="text-zinc-700 hover:underline"
                                  >
                                    New version
                                  </button>
                                  <button
                                    onClick={() => setShareDoc(doc)}
                                    className="text-zinc-700 hover:underline"
                                  >
                                    Share
                                  </button>
                                  <button
                                    onClick={() => handleDelete(doc)}
                                    className="text-rose-600 hover:underline"
                                  >
                                    Delete
                                  </button>
                                </>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>

        {shareDoc && token && (
          <ShareModal
            docId={shareDoc.id}
            docTitle={shareDoc.title}
            token={token}
            onClose={() => setShareDoc(null)}
          />
        )}

        {versionDoc && token && (
          <NewVersionModal
            docId={versionDoc.id}
            docTitle={versionDoc.title}
            token={token}
            onUploaded={loadDocs}
            onClose={() => setVersionDoc(null)}
          />
        )}
      </div>
    </AuthGuard>
  );
}
