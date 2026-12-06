"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AuthGuard } from "@/components/AuthGuard";
import { apiFetch, formatBytes } from "@/lib/api";
import { useAuth, type AuthUser } from "@/lib/auth-context";

interface AdminDocument {
  id: string;
  title: string;
  kind: string | null;
  owner_email: string | null;
  current_version: number | null;
  status: string | null;
  error: string | null;
  size_bytes: number | null;
  created_at: string;
}

interface AdminUsage {
  questions_today: number;
  searches_today: number;
  embeddings_today: number;
  total_documents: number;
  total_users: number;
  db_size_bytes: number;
  db_limit_bytes: number;
}

export default function AdminPage() {
  const { token } = useAuth();
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [docs, setDocs] = useState<AdminDocument[]>([]);
  const [usage, setUsage] = useState<AdminUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const [u, d, us] = await Promise.all([
        apiFetch<AuthUser[]>("/admin/users", token),
        apiFetch<AdminDocument[]>("/admin/documents", token),
        apiFetch<AdminUsage>("/admin/usage", token),
      ]);
      setUsers(u);
      setDocs(d);
      setUsage(us);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin data");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function updateUser(
    userId: string,
    patch: { role?: "admin" | "editor" | "viewer"; active?: boolean }
  ) {
    if (!token) return;
    setError(null);
    try {
      const updated = await apiFetch<AuthUser>(`/admin/users/${userId}`, token, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      setUsers((prev) => prev.map((u) => (u.id === userId ? updated : u)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user");
    }
  }

  async function retryIngestion(docId: string, versionNumber: number) {
    if (!token) return;
    setError(null);
    try {
      await apiFetch(
        `/documents/${docId}/versions/${versionNumber}/reprocess`,
        token,
        { method: "POST" }
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to retry ingestion");
    }
  }

  const failedDocs = docs.filter((d) => d.status === "failed");
  const storagePct = usage
    ? Math.min(100, Math.round((usage.db_size_bytes / usage.db_limit_bytes) * 100))
    : 0;

  return (
    <AuthGuard roles={["admin"]}>
      <main className="min-h-[calc(100vh-57px)] bg-zinc-950 text-zinc-100 px-6 py-8">
        <div className="mx-auto max-w-6xl space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-semibold text-zinc-100">Admin Dashboard</h1>
              <p className="text-sm text-zinc-400 mt-0.5">
                Manage users, monitor free-tier quotas, and inspect ingestions.
              </p>
            </div>
            <button
              onClick={loadAll}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              Refresh
            </button>
          </div>

          {error && (
            <p className="rounded-lg border border-rose-800 bg-rose-950/60 px-4 py-3 text-sm text-rose-300">
              {error}
            </p>
          )}

          {usage && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
                <div className="text-xs text-zinc-400">Questions today</div>
                <div className="text-2xl font-semibold text-zinc-100 mt-1">
                  {usage.questions_today}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
                <div className="text-xs text-zinc-400">Searches today</div>
                <div className="text-2xl font-semibold text-zinc-100 mt-1">
                  {usage.searches_today}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
                <div className="text-xs text-zinc-400">Embedding jobs today</div>
                <div className="text-2xl font-semibold text-zinc-100 mt-1">
                  {usage.embeddings_today}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 space-y-2">
                <div className="text-xs text-zinc-400">
                  DB Storage ({storagePct}% of 1 GB)
                </div>
                <div className="text-lg font-semibold text-zinc-100">
                  {formatBytes(usage.db_size_bytes)}
                </div>
                <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-1.5 ${
                      storagePct >= 85 ? "bg-rose-500" : "bg-zinc-100"
                    }`}
                    style={{ width: `${storagePct}%` }}
                  />
                </div>
              </div>
            </div>
          )}

          {failedDocs.length > 0 && (
            <section className="rounded-2xl border border-rose-800/70 bg-rose-950/30 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-rose-200">
                Failed Ingestions ({failedDocs.length})
              </h2>
              <div className="divide-y divide-rose-900/60">
                {failedDocs.map((d) => (
                  <div
                    key={d.id}
                    className="py-2 flex items-center justify-between gap-4 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-zinc-100">{d.title}</span>{" "}
                      <span className="text-zinc-400">({d.owner_email})</span>
                      {d.error && <p className="text-rose-300 mt-0.5">{d.error}</p>}
                    </div>
                    {d.current_version && (
                      <button
                        onClick={() => retryIngestion(d.id, d.current_version!)}
                        className="rounded-lg bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-900 hover:bg-white"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="rounded-2xl border border-zinc-800 bg-zinc-900 overflow-hidden">
            <div className="px-5 py-3 border-b border-zinc-800 font-semibold text-sm text-zinc-100">
              Users ({users.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-zinc-950/60 text-xs uppercase text-zinc-400 border-b border-zinc-800">
                  <tr>
                    <th className="px-4 py-2.5">Email</th>
                    <th className="px-4 py-2.5">Name</th>
                    <th className="px-4 py-2.5">Role</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800 text-xs">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-zinc-800/40">
                      <td className="px-4 py-2.5 font-medium text-zinc-100">
                        {u.email}
                      </td>
                      <td className="px-4 py-2.5 text-zinc-400">{u.name || "—"}</td>
                      <td className="px-4 py-2.5">
                        <select
                          value={u.role}
                          onChange={(e) =>
                            updateUser(u.id, {
                              role: e.target.value as "admin" | "editor" | "viewer",
                            })
                          }
                          className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
                        >
                          <option value="admin">admin</option>
                          <option value="editor">editor</option>
                          <option value="viewer">viewer</option>
                        </select>
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`rounded-full px-2 py-0.5 font-medium ${
                            u.active
                              ? "bg-emerald-950/80 border border-emerald-800/60 text-emerald-300"
                              : "bg-zinc-800 text-zinc-400"
                          }`}
                        >
                          {u.active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          onClick={() => updateUser(u.id, { active: !u.active })}
                          className="rounded border border-zinc-700 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-800"
                        >
                          {u.active ? "Deactivate" : "Activate"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-2xl border border-zinc-800 bg-zinc-900 overflow-hidden">
            <div className="px-5 py-3 border-b border-zinc-800 font-semibold text-sm text-zinc-100">
              All Documents ({docs.length})
            </div>
            {loading ? (
              <p className="p-5 text-sm text-zinc-400">Loading...</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-zinc-950/60 text-xs uppercase text-zinc-400 border-b border-zinc-800">
                    <tr>
                      <th className="px-4 py-2.5">Title</th>
                      <th className="px-4 py-2.5">Owner</th>
                      <th className="px-4 py-2.5">Version</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Size</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800 text-xs">
                    {docs.map((d) => (
                      <tr key={d.id} className="hover:bg-zinc-800/40">
                        <td className="px-4 py-2.5 font-medium text-zinc-100">
                          <Link href={`/documents/${d.id}`} className="hover:underline">
                            {d.title}
                          </Link>
                        </td>
                        <td className="px-4 py-2.5 text-zinc-400">
                          {d.owner_email || "—"}
                        </td>
                        <td className="px-4 py-2.5 text-zinc-300">
                          {d.current_version ? `v${d.current_version}` : "—"}
                        </td>
                        <td className="px-4 py-2.5 capitalize text-zinc-300">{d.status || "—"}</td>
                        <td className="px-4 py-2.5 text-zinc-400">
                          {formatBytes(d.size_bytes)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </main>
    </AuthGuard>
  );
}
