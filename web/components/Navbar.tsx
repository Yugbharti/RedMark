"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";

export function Navbar() {
  const { user, logout, loading } = useAuth();
  const router = useRouter();

  function handleLogout() {
    logout();
    router.push("/login");
  }

  return (
    <nav className="border-b border-zinc-200 bg-white">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2 font-semibold text-zinc-900">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-600" />
            Redmark
          </Link>
          {user && (
            <div className="flex items-center gap-4 text-sm text-zinc-600">
              <Link href="/library" className="hover:text-zinc-900">
                Library
              </Link>
              <Link href="/search" className="hover:text-zinc-900">
                Search
              </Link>
              <Link href="/ask" className="hover:text-zinc-900">
                Ask
              </Link>
              {user.role === "admin" && (
                <Link href="/admin" className="hover:text-zinc-900">
                  Admin
                </Link>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 text-sm">
          {loading ? (
            <span className="text-zinc-400">...</span>
          ) : user ? (
            <>
              <span className="text-zinc-700 font-medium">
                {user.name || user.email}
              </span>
              <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium uppercase tracking-wide text-zinc-700">
                {user.role}
              </span>
              <button
                onClick={handleLogout}
                className="rounded-lg border border-zinc-300 px-3 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
              >
                Logout
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-lg px-3 py-1.5 font-medium text-zinc-700 hover:bg-zinc-100"
              >
                Login
              </Link>
              <Link
                href="/register"
                className="rounded-lg bg-zinc-900 px-3 py-1.5 font-medium text-white hover:bg-zinc-800"
              >
                Register
              </Link>
            </>
          )}
        </div>
      </div>
    </nav>
  );
}
