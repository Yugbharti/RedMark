"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { checkHealth, type HealthResponse } from "@/lib/api";

export default function HomePage() {
  const [apiHealth, setApiHealth] = useState<HealthResponse | null>(null);
  const [webHealth, setWebHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then(setWebHealth)
      .catch(() => null);

    checkHealth()
      .then(setApiHealth)
      .catch((err) => setError(err instanceof Error ? err.message : "Unavailable"));
  }, []);

  return (
    <main className="min-h-screen bg-zinc-50 text-zinc-900 flex flex-col items-center justify-center px-6 py-16">
      <div className="max-w-2xl w-full space-y-8 text-center">
        <div className="inline-flex items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs font-medium text-zinc-600 shadow-sm">
          <span className="h-2 w-2 rounded-full bg-rose-600" />
          Redmark — Version-Aware Document Q&amp;A
        </div>

        <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight text-zinc-900">
          Ask questions across every version of your documents.
        </h1>

        <p className="text-base sm:text-lg text-zinc-600 leading-relaxed">
          Upload contracts, policies, and handbooks with full version history.
          Redmark runs hybrid retrieval and an agentic RAG pipeline that cites
          the exact document, version, page, and quote.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Link
            href="/auth/sign-in"
            className="rounded-lg bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-zinc-800"
          >
            Sign in
          </Link>
          <Link
            href="/auth/sign-up"
            className="rounded-lg border border-zinc-300 bg-white px-5 py-2.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100"
          >
            Create account
          </Link>
          <Link
            href="/dashboard"
            className="rounded-lg border border-zinc-300 bg-white px-5 py-2.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100"
          >
            Dashboard
          </Link>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <span className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-4 py-2 text-xs text-zinc-700 shadow-sm">
            Web Postgres:{" "}
            {webHealth ? (
              <span className="font-medium text-emerald-700">
                {webHealth.db ? "ok" : "down"}
              </span>
            ) : (
              <span className="text-zinc-400">checking...</span>
            )}
          </span>
          <span className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-4 py-2 text-xs text-zinc-700 shadow-sm">
            FastAPI:{" "}
            {apiHealth ? (
              <span className="font-medium text-emerald-700">
                Connected (DB: {apiHealth.db ? "ok" : "down"})
              </span>
            ) : error ? (
              <span className="font-medium text-amber-700">
                Not connected ({error})
              </span>
            ) : (
              <span className="text-zinc-400">checking...</span>
            )}
          </span>
        </div>
      </div>
    </main>
  );
}
