import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export async function POST() {
  const { data: session } = await auth.getSession();
  if (!session?.user) {
    return NextResponse.json({ detail: "No active Neon Auth session" }, { status: 401 });
  }

  const tokenFn = (
    auth as unknown as {
      token?: () => Promise<{ data?: { token?: string }; error?: { message?: string } }>;
    }
  ).token;
  if (!tokenFn) {
    return NextResponse.json({ detail: "Neon Auth token helper unavailable" }, { status: 500 });
  }
  const { data: tokenData, error: tokenError } = await tokenFn();
  if (tokenError || !tokenData?.token) {
    return NextResponse.json(
      { detail: tokenError?.message || "Failed to retrieve Neon Auth JWT" },
      { status: 401 }
    );
  }

  const upstream = await fetch(`${API_URL}/auth/neon-exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ neon_token: tokenData.token }),
  });

  const payload = await upstream.json().catch(() => ({ detail: "Invalid response from API" }));
  return NextResponse.json(payload, { status: upstream.status });
}
