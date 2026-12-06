"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import TechText from "@/components/TechText";
import { useAuth } from "@/lib/auth-context";

export function Navbar() {
  const { user, logout, loading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (pathname === "/") {
    return null;
  }

  function handleLogout() {
    logout();
    router.push("/login");
  }

  return (
    <nav className="border-b border-zinc-800 bg-zinc-900/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center" aria-label="redmark">
            <div style={{ width: 144, height: 40, position: "relative" }}>
              <TechText
                text="redmark"
                fontWeight={800}
                fontSize={150}
                align="left"
                reveal="letter"
                dashLength={4}
                dashGap={2}
                specks={15}
                labels={false}
                intro="none"
                introDuration={2}
                clickKick
                guides={false}
                color="#e92424"
                accentColor="#fb7185"
              />
            </div>
          </Link>
          {mounted && user && (
            <div className="flex items-center gap-4 text-sm text-zinc-400">
              <Link href="/library" className="hover:text-zinc-100 transition-colors">
                Library
              </Link>
              <Link href="/search" className="hover:text-zinc-100 transition-colors">
                Search
              </Link>
              <Link href="/ask" className="hover:text-zinc-100 transition-colors">
                Ask
              </Link>
              {user.role === "admin" && (
                <Link href="/admin" className="hover:text-zinc-100 transition-colors">
                  Admin
                </Link>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 text-sm">
          {!mounted || loading ? (
            <span className="text-zinc-500">...</span>
          ) : user ? (
            <>
              <span className="text-zinc-200 font-medium">
                Hi, {user.name || user.email}
              </span>
              <span className="rounded-full bg-zinc-800 border border-zinc-700 px-2.5 py-0.5 text-xs font-medium uppercase tracking-wide text-zinc-300">
                {user.role}
              </span>
              <button
                onClick={handleLogout}
                className="rounded-lg border border-zinc-700 px-3 py-1 text-xs font-medium text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
              >
                Logout
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-lg px-3 py-1.5 font-medium text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
              >
                Login
              </Link>
              <Link
                href="/register"
                className="rounded-lg bg-zinc-100 px-3 py-1.5 font-medium text-zinc-900 hover:bg-white"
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
