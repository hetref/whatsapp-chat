import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

// Public paths that do not require authentication
const publicPaths = [
  "/api/campaigns/client-report",
  "/",
  "/sign-in",
  "/sign-up",
  "/forgot-password",
  "/reset-password",
  "/pricing",
  "/open-source",
  "/privacy",
  "/terms",
  "/test",
  "/contact",
];

const publicPrefixes = [
  "/api/auth",
  "/api/webhook",
  "/api/flow-endpoint",
  "/api/wc",
  "/api/razorpay/webhook",
  "/api/users/avatar",
];

function isPublic(pathname: string): boolean {
  if (publicPaths.includes(pathname)) return true;
  return publicPrefixes.some((prefix) => pathname.startsWith(prefix));
}

// In-memory cache for session token to user ID lookup to prevent excessive roundtrips
const sessionCache = new Map<string, { userId: string; expires: number }>();

function isAllowedMobileDevOrigin(origin: string | null): origin is string {
  if (!origin || process.env.NODE_ENV === "production") return false;
  return (
    origin === "http://localhost:8081" ||
    origin === "http://127.0.0.1:8081" ||
    /^http:\/\/(192\.168\.|10\.|172\.)[\d.]+(?::\d+)?$/.test(origin)
  );
}

function applyCorsHeaders(res: NextResponse, origin: string) {
  res.headers.set("Access-Control-Allow-Origin", origin);
  res.headers.set("Access-Control-Allow-Credentials", "true");
  res.headers.set("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  res.headers.set(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, x-user-id, expo-origin, Cookie"
  );
  res.headers.set("Access-Control-Expose-Headers", "set-auth-token");
  res.headers.set("Vary", "Origin");
  return res;
}

export async function proxy(req: NextRequest) {
  // Prevent any internal recursion from sub-fetches
  if (req.headers.has("x-internal-proxy")) {
    return NextResponse.next();
  }

  const { pathname } = req.nextUrl;
  const origin = req.headers.get("origin");
  const corsOrigin = pathname.startsWith("/api/") && isAllowedMobileDevOrigin(origin) ? origin : null;

  if (corsOrigin && req.method === "OPTIONS") {
    return applyCorsHeaders(new NextResponse(null, { status: 204 }), corsOrigin);
  }

  // Never intercept or inspect /api/auth endpoints or public webhook endpoints
  if (pathname.startsWith("/api/auth") || isPublic(pathname)) {
    const res = NextResponse.next();
    return corsOrigin ? applyCorsHeaders(res, corsOrigin) : res;
  }

  const sessionCookie = getSessionCookie(req);
  const authHeader = req.headers.get("authorization") || "";
  const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const authCacheKey = sessionCookie || (bearerToken ? `bearer:${bearerToken}` : "");

  // If neither session cookie nor Bearer token is present, user is unauthenticated
  if (!authCacheKey) {
    if (pathname.startsWith("/api/")) {
      const res = NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      return corsOrigin ? applyCorsHeaders(res, corsOrigin) : res;
    }
    const redirectUrl = new URL("/sign-in", req.url);
    redirectUrl.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(redirectUrl);
  }

  // User is authenticated by session cookie or Better Auth bearer token.
  // For page routes (/protected, etc.), no need to fetch /api/auth/get-session!
  // Only API routes forwarded to external/rewritten services need x-user-id header.
  if (pathname.startsWith("/api/")) {
    let userId = req.headers.get("x-user-id");

    if (!userId) {
      const cached = sessionCache.get(authCacheKey);
      const now = Date.now();

      if (cached && cached.expires > now) {
        userId = cached.userId;
      } else {
        try {
          const sessionUrl = new URL("/api/auth/get-session", req.url);
          const sessionHeaders: Record<string, string> = {
            "x-internal-proxy": "1",
          };
          const cookieHeader = req.headers.get("cookie");
          if (cookieHeader) sessionHeaders.cookie = cookieHeader;
          if (authHeader) sessionHeaders.authorization = authHeader;

          const res = await fetch(sessionUrl.toString(), {
            headers: sessionHeaders,
          });
          if (res.ok) {
            const sessionData = await res.json();
            userId = sessionData?.user?.id || null;
            if (userId) {
              sessionCache.set(authCacheKey, {
                userId,
                expires: now + 5 * 60 * 1000, // 5 min TTL
              });
            }
          }
        } catch {
          // If session check fails, fall through
        }
      }
    }

    if (userId) {
      const requestHeaders = new Headers(req.headers);
      requestHeaders.set("x-user-id", userId);
      const res = NextResponse.next({ request: { headers: requestHeaders } });
      return corsOrigin ? applyCorsHeaders(res, corsOrigin) : res;
    }
  }

  const res = NextResponse.next();
  return corsOrigin ? applyCorsHeaders(res, corsOrigin) : res;
}

export default proxy;

export const config = {
  matcher: [
    // Skip static files, favicon, etc.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes
    "/(api|trpc)(.*)",
  ],
};
