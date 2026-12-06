"use client";

import { useEffect, useState } from "react";
import { uploadWithProgress } from "@/lib/api";

interface NewVersionModalProps {
  docId: string;
  docTitle: string;
  token: string;
  onUploaded: () => void;
  onClose: () => void;
}

export function NewVersionModal({
  docId,
  docTitle,
  token,
  onUploaded,
  onClose,
}: NewVersionModalProps) {
  const [file, setFile] = useState<File | null>(null);
  const [label, setLabel] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");

  useEffect(() => {
    setEffectiveFrom(new Date().toISOString().slice(0, 10));
  }, []);
  const [changeNote, setChangeNote] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    setError(null);
    setProgress(0);
    const form = new FormData();
    form.append("file", file);
    if (label.trim()) form.append("label", label.trim());
    if (effectiveFrom) form.append("effective_from", effectiveFrom);
    if (changeNote.trim()) form.append("change_note", changeNote.trim());

    try {
      await uploadWithProgress(
        `/documents/${docId}/versions`,
        token,
        form,
        setProgress
      );
      onUploaded();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
      setProgress(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold text-zinc-900">Upload new version</h2>
            <p className="text-xs text-zinc-500 mt-0.5">{docTitle}</p>
          </div>
          <button onClick={onClose} className="text-sm text-zinc-400 hover:text-zinc-700">
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">
              File (PDF, DOCX, TXT, MD — max 5 MB)
            </label>
            <input
              type="file"
              required
              accept=".pdf,.docx,.txt,.md"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="w-full text-sm text-zinc-700"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Version label
              </label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. v2 or 2025-Q2"
                className="w-full rounded-lg border border-zinc-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Effective date
              </label>
              <input
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 px-3 py-1.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">
              Change note
            </label>
            <input
              type="text"
              value={changeNote}
              onChange={(e) => setChangeNote(e.target.value)}
              placeholder="Updated notice period from 30 to 60 days"
              className="w-full rounded-lg border border-zinc-300 px-3 py-1.5 text-sm"
            />
          </div>

          {progress !== null && (
            <div className="w-full rounded-full bg-zinc-200 h-2 overflow-hidden">
              <div
                className="bg-zinc-900 h-2 transition-all"
                style={{ width: `${progress}%` }}
              />
            </div>
          )}

          {error && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!file || progress !== null}
              className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
            >
              {progress !== null ? `Uploading ${progress}%` : "Upload version"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
