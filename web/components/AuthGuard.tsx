"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth-context";

export function AuthGuard({
  children,
  roles,
}: {
  children: React.ReactNode;
  roles?: Array<"admin" | "editor" | "viewer">;
}) {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login");
    } else if (!loading && user && roles && !roles.includes(user.role)) {
      router.replace("/library");
    }
  }, [loading, user, roles, router]);

  if (loading || !user) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-sm text-zinc-500">
        Checking authentication...
      </div>
    );
  }

  if (roles && !roles.includes(user.role)) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-sm text-rose-600">
        Insufficient permissions.
      </div>
    );
  }

  return <>{children}</>;
}
