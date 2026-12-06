"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { authClient } from "@/lib/auth/client";

interface StorageItem {
  key?: string;
  size?: number;
}

export default function DashboardPage() {
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  const [items, setItems] = useState<StorageItem[]>([]);
  const [status, setStatus] = useState<string | null>(null);

  async function loadFiles() {
    const res = await fetch("/api/storage");
    if (res.ok) {
      const data = await res.json();
      setItems(Array.isArray(data.items) ? data.items : data.items?.items ?? []);
    }
  }

  useEffect(() => {
    if (session?.user) {
      loadFiles();
    }
  }, [session]);

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatus("Uploading...");
    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/storage", { method: "POST", body: form });
    if (res.ok) {
      setStatus("Uploaded.");
      await loadFiles();
    } else {
      setStatus("Upload failed.");
    }
  }

  async function handleSignOut() {
    await authClient.signOut();
    router.push("/auth/sign-in");
    router.refresh();
  }

  if (isPending) {
    return (
      <main className="min-h-screen bg-zinc-50 flex items-center justify-center">
        <p className="text-sm text-zinc-500">Loading session...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-zinc-50 px-6 py-10">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="flex items-center justify-between rounded-xl border border-zinc-200 bg-white px-6 py-4 shadow-sm">
          <div>
            <h1 className="text-lg font-semibold text-zinc-900">Redmark Dashboard</h1>
            <p className="text-sm text-zinc-600">
              Hi, {session?.user?.name || session?.user?.email || "there"}
            </p>
          </div>
          <button
            onClick={handleSignOut}
            className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100"
          >
            Sign out
          </button>
        </header>

        <section className="rounded-xl border border-zinc-200 bg-white p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-medium text-zinc-900">
              Neon Object Storage (`uploads` bucket)
            </h2>
            <label className="cursor-pointer rounded-lg bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-800">
              Upload file
              <input type="file" className="hidden" onChange={handleUpload} />
            </label>
          </div>
          {status && <p className="text-sm text-zinc-600">{status}</p>}
          {items.length === 0 ? (
            <p className="text-sm text-zinc-500">No objects uploaded yet.</p>
          ) : (
            <ul className="divide-y divide-zinc-100 text-sm">
              {items.map((item, idx) => (
                <li key={item.key ?? idx} className="py-2 flex justify-between">
                  <span className="font-mono text-zinc-800">{item.key}</span>
                  <span className="text-zinc-500">{item.size ?? 0} B</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
