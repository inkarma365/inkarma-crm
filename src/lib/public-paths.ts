const EXACT_OR_CHILD = [
  "/login",
  "/api/auth",
  "/api/healthz",
  "/health",
  "/manifest.webmanifest",
  "/~offline",
  "/tickets",
];
const PREFIXES = [
  "/s/",
  "/firma/",
  "/t/",
  "/preventivo-",
  "/preventivo/",
  "/api/t/",
  "/api/preventivo/",
  "/api/calendar/",
  "/api/health/",
  "/serwist/",
  "/icons/",
  "/brand/",
  "/_next/",
];

/** Paths the proxy lets through without a session cookie. */
export function isPublicPath(pathname: string): boolean {
  if (pathname === "/favicon.ico") return true;
  if (EXACT_OR_CHILD.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return true;
  }
  return PREFIXES.some((p) => pathname.startsWith(p));
}

/**
 * True for API mutations (fetch POST/PUT/PATCH/DELETE under /api/) without a session cookie: the
 * proxy answers 401 JSON, since a redirect to the login page means nothing to a fetch call.
 * GETs (file links, PDFs opened in a tab) keep the redirect to /login, except under /api/places/,
 * which only the address field fetches.
 */
export function answersUnauthorizedJson(method: string, pathname: string): boolean {
  if (!pathname.startsWith("/api/")) return false;
  return (method !== "GET" && method !== "HEAD") || pathname.startsWith("/api/places/");
}

/**
 * Largest POST accepted on an unauthenticated page: the sign action (a PNG data URL of at most
 * ~410 KB plus token and name), the quote answer, the share password form and the login page. Next has no per-action body
 * limit (the global serverActions.bodySizeLimit is 9 MB for scan uploads), so the proxy refuses
 * bigger or unsized bodies before Next buffers them.
 */
export const PUBLIC_POST_MAX = 512 * 1024;
/** @deprecated name kept for the T12 tests: same value as PUBLIC_POST_MAX. */
export const PUBLIC_SIGN_POST_MAX = PUBLIC_POST_MAX;
/** Largest POST to `/tickets/*`: the public form takes up to 8 MB of attachments plus multipart overhead. */
export const TICKET_POST_MAX = 9 * 1024 * 1024;

/** Public pages whose POSTs (server actions) are capped. Server actions read the token from the form, not the URL. */
const CAPPED_PUBLIC_POST = ["/firma/", "/s/", "/t/", "/api/t/", "/preventivo-", "/preventivo/", "/api/preventivo/"];

/**
 * True when a POST to a public page (/firma/*, /s/*, /t/*, /login, /tickets/* up to TICKET_POST_MAX) must be refused with 413: no
 * Content-Length (chunked), a malformed one, or more than PUBLIC_POST_MAX. Whatever the path
 * looks like (`/firma/x.png` reaches the same page worker). The declared length is the received
 * length: Node's HTTP parser frames the body by Content-Length, and a chunked body is refused here.
 */
export function publicPostTooLarge(method: string, pathname: string, contentLength: string | null): boolean {
  if (method !== "POST") return false;
  if (pathname === "/tickets" || pathname.startsWith("/tickets/")) {
    if (contentLength === null || !/^\d+$/.test(contentLength)) return true;
    return Number(contentLength) > TICKET_POST_MAX;
  }
  const capped = pathname === "/login" || pathname.startsWith("/login/") || CAPPED_PUBLIC_POST.some((p) => pathname.startsWith(p));
  if (!capped) return false;
  if (contentLength === null || !/^\d+$/.test(contentLength)) return true;
  return Number(contentLength) > PUBLIC_POST_MAX;
}
