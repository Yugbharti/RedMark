"use client";

import { useEffect, useState } from "react";
import { apiFetch, type ShareInfo } from "@/lib/api";

interface ShareModalProps {
  docId: string;
  docTitle: string;
  token: string;
  onClose: () => void;
}

export function ShareModal({ docId, docTitle, token, onClose }: ShareModalProps) {
  const [shares, setShares] = useState<ShareInfo[]>([]);
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<ShareInfo[]>(`/documents/${docId}/shares`, token)
      .then(setShares)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load shares"))
      .finally(() => setLoading(false));
  }, [docId, token]);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setError(null);
    setSaving(true);
    try {
      const added = await apiFetch<ShareInfo>(`/documents/${docId}/shares`, token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      setShares((prev) =>
        prev.some((s) => s.user_id === added.user_id) ? prev : [...prev, added]
      );
      setEmail("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not share document");
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove(userId: string) {
    setError(null);
    try {
      await apiFetch(`/documents/${docId}/shares/${userId}`, token, {
        method: "DELETE",
      });
      setShares((prev) => prev.filter((s) => s.user_id !== userId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove share");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold text-zinc-900">Share document</h2>
            <p className="text-xs text-zinc-500 mt-0.5">{docTitle} (view-only)</p>
          </div>
          <button
            onClick={onClose}
            className="text-sm text-zinc-400 hover:text-zinc-700"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleAdd} className="flex gap-2">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="colleague@example.com"
            className="flex-1 rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:border-zinc-900 focus:outline-none"
          />
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
          >
            {saving ? "Adding..." : "Add"}
          </button>
        </form>

        {error && (
          <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </p>
        )}

        <div className="space-y-2">
          <h3 className="text-xs font-medium uppercase tracking-wide text-zinc-500">
            Shared with
          </h3>
          {loading ? (
            <p className="text-sm text-zinc-400">Loading...</p>
          ) : shares.length === 0 ? (
            <p className="text-sm text-zinc-500">Not shared with anyone yet.</p>
          ) : (
            <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200">
              {shares.map((s) => (
                <li
                  key={s.user_id}
                  className="flex items-center justify-between px-3 py-2 text-sm"
                >
                  <div>
                    <div className="font-medium text-zinc-800">{s.email}</div>
                    {s.name && <div className="text-xs text-zinc-500">{s.name}</div>}
                  </div>
                  <button
                    onClick={() => handleRemove(s.user_id)}
                    className="text-xs font-medium text-rose-600 hover:text-rose-800"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex justify-end pt-2">
          <button
            onClick={onClose}
            className="rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-100"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
