import { getSessionCookie } from "better-auth/cookies";
import { clientIp, TRUSTED_IP_HEADER } from "@/lib/client-ip";
import { answersUnauthorizedJson, apiBodyProblem, isPublicPath, publicPostTooLarge } from "@/lib/public-paths";
import { loginUrl, NEXT_PATH_HEADER } from "@/lib/safe-next";
import { type NextRequest, NextResponse } from "next/server";

// Optimistic check only: real authorisation is requireUser()/requireAdmin().
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // static files (public/, icons) skip the checks below; any other method still goes through them.
  // forward(): even here the client-IP header is overwritten or dropped (/api/auth/x.png reaches Better Auth)
  if ((request.method === "GET" || request.method === "HEAD") && STATIC_FILE.test(pathname)) {
    return forward(request);
  }
  // external API: size and framing of the body are checked here, the key by the route's own wrapper
  const bodyProblem = apiBodyProblem(request.method, pathname, request.headers);
  if (bodyProblem) {
    return NextResponse.json(
      { error: { code: bodyProblem.code, message: bodyProblem.message }, requestId: crypto.randomUUID() },
      { status: bodyProblem.status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
    );
  }
  // unauthenticated public actions: refuse oversized bodies before they are read
  if (publicPostTooLarge(request.method, pathname, request.headers.get("content-length"))) {
    return new NextResponse("Richiesta troppo grande", { status: 413 });
  }
  if (isPublicPath(pathname)) {
    return forward(request);
  }
  // a QR label or a deep link while logged out comes back here after login
  if (!getSessionCookie(request)) {
    if (answersUnauthorizedJson(request.method, pathname)) {
      return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
    }
    return NextResponse.redirect(new URL(loginUrl(pathname + search), request.url));
  }
  // lets requireUser() build the same `next` when the cookie exists but the session is gone
  return forward(request);
}

/**
 * Passes the request on with TRUSTED_IP_HEADER set from `clientIp` (the one trusted source chosen by
 * TRUSTED_PROXY_HOPS), or removed when unknown: a client cannot send its own value to Better Auth.
 * Also stamps NEXT_PATH_HEADER (see below).
 */
function forward(request: NextRequest) {
  const headers = new Headers(request.headers);
  // The path is set on EVERY request, public ones included, always overwriting a client-sent value:
  // requireUser() builds the login `next` from it and the language layer reads it to keep customer
  // pages Italian (isCustomerPath).
  headers.set(NEXT_PATH_HEADER, request.nextUrl.pathname + request.nextUrl.search);
  const ip = clientIp(request.headers);
  if (ip) headers.set(TRUSTED_IP_HEADER, ip);
  else headers.delete(TRUSTED_IP_HEADER);
  return NextResponse.next({ request: { headers } });
}

/** A path ending in a file extension (public/ assets). */
const STATIC_FILE = /\.[a-zA-Z0-9]+$/;

export const config = {
  // Skip only Next internals. Paths with a file extension are matched too, so a POST to
  // `/firma/x.png` (which reaches the /firma/[token] action) cannot bypass the body cap or the
  // session check; GET/HEAD for static files return early above.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
