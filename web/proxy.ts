import { auth } from "@/lib/auth/server";

export default auth.middleware({
  loginUrl: "/auth/sign-in",
  publicRoutes: [
    "/",
    "/login",
    "/register",
    "/library",
    "/documents",
    "/search",
    "/ask",
    "/admin",
    "/auth/sign-in",
    "/auth/sign-up",
    "/auth/google-callback",
    "/api/health",
  ],
});

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
