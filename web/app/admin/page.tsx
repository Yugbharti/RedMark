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
      <main className="min-h-[calc(100vh-57px)] bg-zinc-50 px-6 py-8">
        <div className="mx-auto max-w-6xl space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-semibold text-zinc-900">Admin Dashboard</h1>
              <p className="text-sm text-zinc-600 mt-0.5">
                Manage users, monitor free-tier quotas, and inspect ingestions.
              </p>
            </div>
            <button
              onClick={loadAll}
              className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
            >
              Refresh
            </button>
          </div>

          {error && (
            <p className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {error}
            </p>
          )}

          {/* Usage Cards */}
          {usage && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
                <div className="text-xs text-zinc-500">Questions today</div>
                <div className="text-2xl font-semibold text-zinc-900 mt-1">
                  {usage.questions_today}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
                <div className="text-xs text-zinc-500">Searches today</div>
                <div className="text-2xl font-semibold text-zinc-900 mt-1">
                  {usage.searches_today}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
                <div className="text-xs text-zinc-500">Embedding jobs today</div>
                <div className="text-2xl font-semibold text-zinc-900 mt-1">
                  {usage.embeddings_today}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm space-y-2">
                <div className="text-xs text-zinc-500">
                  DB Storage ({storagePct}% of 1 GB)
                </div>
                <div className="text-lg font-semibold text-zinc-900">
                  {formatBytes(usage.db_size_bytes)}
                </div>
                <div className="w-full h-1.5 rounded-full bg-zinc-200 overflow-hidden">
                  <div
                    className={`h-1.5 ${
                      storagePct >= 85 ? "bg-rose-600" : "bg-zinc-900"
                    }`}
                    style={{ width: `${storagePct}%` }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Failed Ingestions */}
          {failedDocs.length > 0 && (
            <section className="rounded-2xl border border-rose-200 bg-rose-50/50 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-rose-900">
                Failed Ingestions ({failedDocs.length})
              </h2>
              <div className="divide-y divide-rose-200">
                {failedDocs.map((d) => (
                  <div
                    key={d.id}
                    className="py-2 flex items-center justify-between gap-4 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-zinc-900">{d.title}</span>{" "}
                      <span className="text-zinc-500">({d.owner_email})</span>
                      {d.error && <p className="text-rose-700 mt-0.5">{d.error}</p>}
                    </div>
                    {d.current_version && (
                      <button
                        onClick={() => retryIngestion(d.id, d.current_version!)}
                        className="rounded-lg bg-zinc-900 px-3 py-1 text-xs font-medium text-white hover:bg-zinc-800"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Users Table */}
          <section className="rounded-2xl border border-zinc-200 bg-white overflow-hidden shadow-sm">
            <div className="px-5 py-3 border-b border-zinc-200 font-semibold text-sm text-zinc-900">
              Users ({users.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-zinc-50 text-xs uppercase text-zinc-500 border-b border-zinc-200">
                  <tr>
                    <th className="px-4 py-2.5">Email</th>
                    <th className="px-4 py-2.5">Name</th>
                    <th className="px-4 py-2.5">Role</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 text-xs">
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="px-4 py-2.5 font-medium text-zinc-900">
                        {u.email}
                      </td>
                      <td className="px-4 py-2.5 text-zinc-600">{u.name || "—"}</td>
                      <td className="px-4 py-2.5">
                        <select
                          value={u.role}
                          onChange={(e) =>
                            updateUser(u.id, {
                              role: e.target.value as "admin" | "editor" | "viewer",
                            })
                          }
                          className="rounded border border-zinc-300 bg-white px-2 py-1 text-xs"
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
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-zinc-200 text-zinc-700"
                          }`}
                        >
                          {u.active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          onClick={() => updateUser(u.id, { active: !u.active })}
                          className="rounded border border-zinc-300 px-2.5 py-1 text-xs hover:bg-zinc-100"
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

          {/* All Documents Table */}
          <section className="rounded-2xl border border-zinc-200 bg-white overflow-hidden shadow-sm">
            <div className="px-5 py-3 border-b border-zinc-200 font-semibold text-sm text-zinc-900">
              All Documents ({docs.length})
            </div>
            {loading ? (
              <p className="p-5 text-sm text-zinc-500">Loading...</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-zinc-50 text-xs uppercase text-zinc-500 border-b border-zinc-200">
                    <tr>
                      <th className="px-4 py-2.5">Title</th>
                      <th className="px-4 py-2.5">Owner</th>
                      <th className="px-4 py-2.5">Version</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Size</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 text-xs">
                    {docs.map((d) => (
                      <tr key={d.id}>
                        <td className="px-4 py-2.5 font-medium text-zinc-900">
                          <Link href={`/documents/${d.id}`} className="hover:underline">
                            {d.title}
                          </Link>
                        </td>
                        <td className="px-4 py-2.5 text-zinc-600">
                          {d.owner_email || "—"}
                        </td>
                        <td className="px-4 py-2.5 text-zinc-600">
                          {d.current_version ? `v${d.current_version}` : "—"}
                        </td>
                        <td className="px-4 py-2.5 capitalize">{d.status || "—"}</td>
                        <td className="px-4 py-2.5 text-zinc-600">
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
