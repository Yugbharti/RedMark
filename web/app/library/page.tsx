"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AuthGuard } from "@/components/AuthGuard";
import FolderFloat from "@/components/FolderFloat";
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
  queued: "bg-zinc-800 text-zinc-300 border border-zinc-700",
  processing: "bg-amber-950/70 text-amber-300 border border-amber-800/60",
  ready: "bg-emerald-950/70 text-emerald-300 border border-emerald-800/60",
  failed: "bg-rose-950/70 text-rose-300 border border-rose-800/60",
};

const FOLDER_PREFIX = "folder:";
const FOLDERS_STORAGE_KEY = "redmark_folders";

function toFolderTag(name: string): string {
  return `${FOLDER_PREFIX}${name.trim().toLowerCase().replace(/\s+/g, "-")}`;
}

function formatFolderName(tag: string): string {
  const raw = tag.slice(FOLDER_PREFIX.length).replace(/-/g, " ");
  return raw.replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function LibraryPage() {
  const router = useRouter();
  const { user, token } = useAuth();
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [scope, setScope] = useState<"all" | "mine" | "shared">("all");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");

  // Folders state
  const [customFolders, setCustomFolders] = useState<string[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState("");
  const [creatingFolder, setCreatingFolder] = useState(false);

  // Upload state
  const [dragActive, setDragActive] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("contract");
  const [tags, setTags] = useState("");
  const [uploadFolder, setUploadFolder] = useState<string>("");
  const [effectiveFrom, setEffectiveFrom] = useState("");

  const foldersStorageKey = user?.id ? `${FOLDERS_STORAGE_KEY}_${user.id}` : null;

  useEffect(() => {
    setEffectiveFrom(new Date().toISOString().slice(0, 10));
  }, []);

  useEffect(() => {
    setSelectedFolder(null);
    if (!foldersStorageKey) {
      setCustomFolders([]);
      return;
    }
    try {
      const saved = localStorage.getItem(foldersStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        setCustomFolders(Array.isArray(parsed) ? parsed : []);
      } else {
        setCustomFolders([]);
      }
    } catch {
      setCustomFolders([]);
    }
  }, [foldersStorageKey]);

  useEffect(() => {
    setUploadFolder(selectedFolder ?? "");
  }, [selectedFolder]);

  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [shareDoc, setShareDoc] = useState<DocumentItem | null>(null);
  const [versionDoc, setVersionDoc] = useState<DocumentItem | null>(null);

  const canUpload = user?.role === "editor" || user?.role === "admin";

  const loadDocs = useCallback(async (silent = false) => {
    if (!token) return;
    if (!silent) setLoading(true);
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
      if (!silent) {
        setError(err instanceof Error ? err.message : "Failed to load documents");
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [token, scope, selectedTag, searchQuery]);

  useEffect(() => {
    loadDocs(false);
  }, [loadDocs]);

  useEffect(() => {
    const hasActive = docs.some(
      (d) =>
        d.current_version?.status === "queued" ||
        d.current_version?.status === "processing"
    );
    if (!hasActive) return;
    const timer = setInterval(() => {
      loadDocs(true);
    }, 3000);
    return () => clearInterval(timer);
  }, [docs, loadDocs]);

  const allFolders = useMemo(() => {
    const map = new Map<string, string>(); // folderTag -> displayName
    customFolders.forEach((name) => {
      map.set(toFolderTag(name), name);
    });
    docs.forEach((d) => {
      d.tags.forEach((t) => {
        if (t.startsWith(FOLDER_PREFIX) && !map.has(t)) {
          map.set(t, formatFolderName(t));
        }
      });
    });
    return Array.from(map.entries()).map(([tag, name]) => ({
      tag,
      name,
      docs: docs.filter((d) => d.tags.includes(tag)),
    }));
  }, [customFolders, docs]);

  const visibleDocs = useMemo(() => {
    if (!selectedFolder) return docs;
    const fTag = toFolderTag(selectedFolder);
    return docs.filter((d) => d.tags.includes(fTag));
  }, [docs, selectedFolder]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    docs.forEach((d) =>
      d.tags.forEach((t) => {
        if (!t.startsWith(FOLDER_PREFIX)) set.add(t);
      })
    );
    return Array.from(set).sort();
  }, [docs]);

  function handleCreateFolder(e: React.FormEvent) {
    e.preventDefault();
    const clean = newFolderName.trim();
    if (!clean) return;
    const next = customFolders.some(
      (f) => toFolderTag(f) === toFolderTag(clean)
    )
      ? customFolders
      : [...customFolders, clean];
    setCustomFolders(next);
    if (foldersStorageKey) {
      try {
        localStorage.setItem(foldersStorageKey, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
    }
    setNewFolderName("");
    setCreatingFolder(false);
    setSelectedFolder(clean);
  }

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

    const tagParts = tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const targetFolder = selectedFolder ?? (uploadFolder || null);
    if (targetFolder) {
      const fTag = toFolderTag(targetFolder);
      if (!tagParts.includes(fTag)) tagParts.push(fTag);
    }

    const form = new FormData();
    form.append("file", uploadFile);
    form.append("title", title.trim() || uploadFile.name);
    form.append("kind", kind);
    form.append("tags", tagParts.join(", "));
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
      <div className="min-h-[calc(100vh-57px)] bg-zinc-950 text-zinc-100">
        <div className="mx-auto max-w-6xl px-6 py-6 space-y-6">
          <div className="rounded-xl border border-amber-800/60 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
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
                        ? "bg-zinc-100 text-zinc-900"
                        : "text-zinc-300 hover:bg-zinc-900"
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
                            ? "bg-zinc-100 text-zinc-900"
                            : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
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
              {/* Folders Section with FolderFloat */}
              <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <h2 className="text-sm font-semibold text-zinc-100">
                      {selectedFolder ? (
                        <span className="flex items-center gap-2">
                          <button
                            onClick={() => setSelectedFolder(null)}
                            className="text-zinc-400 hover:text-zinc-100 font-normal"
                          >
                            Folders
                          </button>
                          <span className="text-zinc-600">/</span>
                          <span>{selectedFolder}</span>
                        </span>
                      ) : (
                        `Folders (${allFolders.length})`
                      )}
                    </h2>
                    {selectedFolder && (
                      <button
                        onClick={() => setSelectedFolder(null)}
                        className="rounded-lg border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
                      >
                        ← All folders
                      </button>
                    )}
                  </div>

                  {canUpload && (
                    <button
                      type="button"
                      onClick={() => setCreatingFolder((v) => !v)}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                    >
                      + New folder
                    </button>
                  )}
                </div>

                {creatingFolder && (
                  <form onSubmit={handleCreateFolder} className="flex gap-2 max-w-sm">
                    <input
                      type="text"
                      required
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      placeholder="Folder name (e.g. Contracts)"
                      className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-900 hover:bg-white"
                    >
                      Create
                    </button>
                  </form>
                )}

                {!selectedFolder && (
                  allFolders.length === 0 ? (
                    <p className="text-xs text-zinc-400">
                      No folders yet. Create a folder to organize documents and upload directly into it.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-8 pt-10 pb-2">
                      {allFolders.map((f) => (
                        <div key={f.tag} className="flex flex-col items-center gap-2.5">
                          <FolderFloat
                            items={f.docs.slice(0, 6).map((d) => ({
                              label: d.title,
                              value: d.id,
                            }))}
                            label={f.name}
                            sublabel={`${f.docs.length} ${f.docs.length === 1 ? "file" : "files"}`}
                            trigger="hover"
                            closeOnSelect
                            physics
                            drift={0.5}
                            onSelect={(docId) => router.push(`/documents/${docId}`)}
                            folderColor="#3f3f46"
                            frontColor="#52525b"
                            paperColor="#f5f5f5"
                            itemColor="#f5f5f5"
                            itemTextColor="#18181b"
                            labelColor="#f5f5f5"
                            width={180}
                            height={134}
                          />
                          <button
                            type="button"
                            onClick={() => setSelectedFolder(f.name)}
                            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1 text-xs font-medium text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
                          >
                            Open folder
                          </button>
                        </div>
                      ))}
                    </div>
                  )
                )}
              </section>

              {/* Upload Document Dropzone */}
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
                  className={`overflow-hidden rounded-2xl border-2 border-dashed p-5 transition-colors ${
                    dragActive
                      ? "border-zinc-400 bg-zinc-900"
                      : "border-zinc-800 bg-zinc-900/60"
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h2 className="text-sm font-semibold text-zinc-100">
                        {selectedFolder
                          ? `Upload into "${selectedFolder}"`
                          : "Upload document"}
                      </h2>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        Drag &amp; drop a PDF, DOCX, TXT, or MD file (max 5 MB), or browse.
                      </p>
                    </div>
                    <label className="max-w-xs truncate cursor-pointer rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800">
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
                    <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
                      <div className="min-w-0 lg:col-span-3">
                        <label className="block text-xs font-medium text-zinc-300 mb-1">
                          Title
                        </label>
                        <input
                          type="text"
                          required
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          className="w-full min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm text-zinc-100"
                        />
                      </div>
                      <div className="min-w-0 lg:col-span-2">
                        <label className="block text-xs font-medium text-zinc-300 mb-1">
                          Kind
                        </label>
                        <select
                          value={kind}
                          onChange={(e) => setKind(e.target.value)}
                          className="w-full min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm text-zinc-100"
                        >
                          <option value="contract">Contract</option>
                          <option value="policy">Policy</option>
                          <option value="terms">Terms</option>
                          <option value="handbook">Handbook</option>
                          <option value="report">Report</option>
                          <option value="other">Other</option>
                        </select>
                      </div>
                      <div className="min-w-0 lg:col-span-2">
                        <label className="block text-xs font-medium text-zinc-300 mb-1">
                          Folder
                        </label>
                        <select
                          value={selectedFolder ?? uploadFolder}
                          disabled={Boolean(selectedFolder)}
                          onChange={(e) => setUploadFolder(e.target.value)}
                          className="w-full min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm text-zinc-100 disabled:opacity-60"
                        >
                          <option value="">No folder</option>
                          {allFolders.map((f) => (
                            <option key={f.tag} value={f.name}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="min-w-0 lg:col-span-2">
                        <label className="block text-xs font-medium text-zinc-300 mb-1">
                          Tags
                        </label>
                        <input
                          type="text"
                          value={tags}
                          onChange={(e) => setTags(e.target.value)}
                          placeholder="nda, vendor"
                          className="w-full min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm text-zinc-100"
                        />
                      </div>
                      <div className="min-w-0 sm:col-span-2 lg:col-span-3 flex items-end gap-2">
                        <div className="min-w-0 flex-1">
                          <label className="block text-xs font-medium text-zinc-300 mb-1">
                            Effective
                          </label>
                          <input
                            type="date"
                            value={effectiveFrom}
                            onChange={(e) => setEffectiveFrom(e.target.value)}
                            className="w-full min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={uploadProgress !== null}
                          className="shrink-0 rounded-lg bg-zinc-100 px-4 py-1.5 text-sm font-medium text-zinc-900 hover:bg-white disabled:opacity-50"
                        >
                          {uploadProgress !== null ? `${uploadProgress}%` : "Upload"}
                        </button>
                      </div>
                    </div>
                  )}

                  {uploadProgress !== null && (
                    <div className="mt-3 w-full rounded-full bg-zinc-800 h-1.5 overflow-hidden">
                      <div
                        className="bg-zinc-100 h-1.5 transition-all"
                        style={{ width: `${Math.min(100, Math.max(0, uploadProgress))}%` }}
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
                  className="w-full sm:w-72 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-600 focus:outline-none"
                />
                <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-xs font-medium">
                  <button
                    onClick={() => setViewMode("grid")}
                    className={`rounded-md px-3 py-1 ${
                      viewMode === "grid"
                        ? "bg-zinc-100 text-zinc-900"
                        : "text-zinc-400"
                    }`}
                  >
                    Grid
                  </button>
                  <button
                    onClick={() => setViewMode("table")}
                    className={`rounded-md px-3 py-1 ${
                      viewMode === "table"
                        ? "bg-zinc-100 text-zinc-900"
                        : "text-zinc-400"
                    }`}
                  >
                    Table
                  </button>
                </div>
              </div>

              {error && (
                <p className="rounded-lg border border-rose-800 bg-rose-950/60 px-4 py-2.5 text-sm text-rose-300">
                  {error}
                </p>
              )}

              {loading ? (
                <p className="text-sm text-zinc-400">Loading documents...</p>
              ) : visibleDocs.length === 0 ? (
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-10 text-center text-sm text-zinc-400">
                  {selectedFolder
                    ? `No documents inside "${selectedFolder}" yet. Upload one above!`
                    : "No documents found."}
                </div>
              ) : viewMode === "grid" ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {visibleDocs.map((doc) => {
                    const cv = doc.current_version;
                    const isOwnerOrAdmin =
                      user?.role === "admin" || doc.owner_id === user?.id;
                    return (
                      <div
                        key={doc.id}
                        className="relative rounded-xl border border-zinc-800 bg-zinc-900 p-4 flex flex-col justify-between gap-3 hover:border-zinc-700 transition-colors"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <Link
                              href={`/documents/${doc.id}`}
                              className="font-semibold text-zinc-100 hover:underline line-clamp-2"
                            >
                              {doc.title}
                            </Link>
                            <div className="relative">
                              <button
                                onClick={() =>
                                  setOpenMenuId(openMenuId === doc.id ? null : doc.id)
                                }
                                className="rounded px-1.5 py-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                                aria-label="Document actions"
                              >
                                ⋮
                              </button>
                              {openMenuId === doc.id && (
                                <div
                                  onMouseLeave={() => setOpenMenuId(null)}
                                  className="absolute right-0 mt-1 w-36 rounded-lg border border-zinc-700 bg-zinc-900 py-1 shadow-xl z-20 text-xs"
                                >
                                  <Link
                                    href={`/documents/${doc.id}`}
                                    className="block px-3 py-1.5 text-zinc-200 hover:bg-zinc-800"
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
                                        className="w-full text-left px-3 py-1.5 text-zinc-200 hover:bg-zinc-800"
                                      >
                                        New version
                                      </button>
                                      <button
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          setShareDoc(doc);
                                        }}
                                        className="w-full text-left px-3 py-1.5 text-zinc-200 hover:bg-zinc-800"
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
                                    className="w-full text-left px-3 py-1.5 text-zinc-200 hover:bg-zinc-800"
                                  >
                                    Download
                                  </button>
                                  {canUpload && isOwnerOrAdmin && (
                                    <button
                                      onClick={() => {
                                        setOpenMenuId(null);
                                        handleDelete(doc);
                                      }}
                                      className="w-full text-left px-3 py-1.5 text-rose-400 hover:bg-rose-950/60"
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
                              <span className="rounded bg-zinc-800 px-2 py-0.5 font-medium text-zinc-300">
                                {doc.kind}
                              </span>
                            )}
                            {cv && (
                              <span className="rounded bg-blue-950/70 border border-blue-800/60 px-2 py-0.5 font-medium text-blue-300">
                                {cv.label || `v${cv.version_number}`} · {cv.effective_from}
                              </span>
                            )}
                            {cv && (
                              <span
                                className={`rounded px-2 py-0.5 font-medium capitalize ${
                                  STATUS_STYLES[cv.status] ?? "bg-zinc-800 text-zinc-300"
                                }`}
                              >
                                {cv.status}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-xs text-zinc-500 pt-2 border-t border-zinc-800">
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
                <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-900">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-zinc-800 bg-zinc-950/60 text-xs uppercase text-zinc-400">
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
                    <tbody className="divide-y divide-zinc-800">
                      {visibleDocs.map((doc) => {
                        const cv = doc.current_version;
                        const isOwnerOrAdmin =
                          user?.role === "admin" || doc.owner_id === user?.id;
                        return (
                          <tr key={doc.id} className="hover:bg-zinc-800/40">
                            <td className="px-4 py-3 font-medium text-zinc-100">
                              <Link
                                href={`/documents/${doc.id}`}
                                className="hover:underline"
                              >
                                {doc.title}
                              </Link>
                            </td>
                            <td className="px-4 py-3 text-xs text-zinc-400">
                              {doc.kind}
                            </td>
                            <td className="px-4 py-3 text-xs text-zinc-300">
                              {cv
                                ? `${cv.label || `v${cv.version_number}`} (${cv.effective_from})`
                                : "—"}
                            </td>
                            <td className="px-4 py-3">
                              {cv && (
                                <span
                                  className={`rounded px-2 py-0.5 text-xs font-medium capitalize ${
                                    STATUS_STYLES[cv.status] ??
                                    "bg-zinc-800 text-zinc-300"
                                  }`}
                                >
                                  {cv.status}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-xs text-zinc-400">
                              {formatBytes(cv?.size_bytes)}
                            </td>
                            <td className="px-4 py-3 text-xs text-zinc-400">
                              {doc.owner_name || doc.owner_email}
                            </td>
                            <td className="px-4 py-3 text-right text-xs space-x-2">
                              <button
                                onClick={() => handleDownload(doc)}
                                className="text-zinc-300 hover:underline"
                              >
                                Download
                              </button>
                              {canUpload && isOwnerOrAdmin && (
                                <>
                                  <button
                                    onClick={() => setVersionDoc(doc)}
                                    className="text-zinc-300 hover:underline"
                                  >
                                    New version
                                  </button>
                                  <button
                                    onClick={() => setShareDoc(doc)}
                                    className="text-zinc-300 hover:underline"
                                  >
                                    Share
                                  </button>
                                  <button
                                    onClick={() => handleDelete(doc)}
                                    className="text-rose-400 hover:underline"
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
