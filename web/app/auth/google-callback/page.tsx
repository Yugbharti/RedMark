"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import LatticeLoader from "@/components/LatticeLoader";
import { useAuth, type AuthUser } from "@/lib/auth-context";

export default function GoogleCallbackPage() {
  const router = useRouter();
  const { setSession } = useAuth();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function completeSignIn() {
      try {
        const res = await fetch("/api/auth/redmark-bridge", { method: "POST" });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.detail || "Unable to complete Google sign-in");
        }
        if (cancelled) return;
        setSession(data.access_token as string, data.user as AuthUser);
        router.replace("/library");
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Google sign-in failed");
        }
      }
    }
    completeSignIn();
    return () => {
      cancelled = true;
    };
  }, [router, setSession]);

  return (
    <main className="min-h-[calc(100vh-57px)] bg-zinc-950 flex items-center justify-center px-6 py-12">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-8 shadow-xl text-center space-y-4">
        {error ? (
          <>
            <h1 className="text-lg font-semibold text-zinc-100">Google Sign-In Failed</h1>
            <p className="rounded-lg border border-rose-800 bg-rose-950/60 px-3 py-2 text-sm text-rose-300">
              {error}
            </p>
            <Link
              href="/login"
              className="inline-block rounded-lg bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-900 hover:bg-white"
            >
              Back to Sign in
            </Link>
          </>
        ) : (
          <div className="flex flex-col items-center gap-3 py-2">
            <LatticeLoader
              status="working"
              label="Completing Google sign-in"
              pattern="orbit"
              grid={3}
              shape="round"
              glow
              showTimer
              fontSize={14}
            />
            <p className="text-xs text-zinc-400">
              Verifying your session and opening your document library...
            </p>
          </div>
        )}
      </div>
    </main>
  );
}
