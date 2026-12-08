const EXACT_OR_CHILD = [
  "/login",
  "/api/auth",
  // external API: the key is checked by its own wrapper, never a session cookie
  "/api/v1",
  "/api/mcp",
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

/** Largest JSON body of the external API (`/api/v1/*`, `/api/mcp`). */
export const API_JSON_MAX = 1024 * 1024;
/** Largest body of an upload route, aligned with nginx (10 MB) and the attachment service (8 MB photos). */
export const API_UPLOAD_MAX = 9 * 1024 * 1024;

const API_UPLOAD_PATH = /^\/api\/v1\/(files\/upload|jobs\/[^/]+\/attachments)\/?$/;

/** True for the paths of the external API (REST and MCP). */
export function isApiPath(pathname: string): boolean {
  return pathname === "/api/v1" || pathname.startsWith("/api/v1/") || pathname === "/api/mcp" || pathname.startsWith("/api/mcp/");
}

/** Body cap of an external API path. */
export function apiBodyMax(pathname: string): number {
  return API_UPLOAD_PATH.test(pathname) ? API_UPLOAD_MAX : API_JSON_MAX;
}

export type ApiBodyProblem = { status: 411 | 413; code: "length_required" | "payload_too_large"; message: string };

/**
 * Transport checks for an external API mutation, before the body is read (docs/api/DESIGN.md §5):
 * POST, PUT and PATCH need a `Content-Length` (411), a chunked body is refused on every mutation
 * (411), and the declared size must fit the cap of the route (413). A DELETE without a body sends
 * no length, so it passes. Returns null when the request may go on.
 */
export function apiBodyProblem(method: string, pathname: string, headers: { get(name: string): string | null }): ApiBodyProblem | null {
  if (!isApiPath(pathname)) return null;
  if (method !== "POST" && method !== "PUT" && method !== "PATCH" && method !== "DELETE") return null;
  const length = headers.get("content-length");
  const lengthRequired: ApiBodyProblem = { status: 411, code: "length_required", message: "Content-Length is required: chunked bodies are not accepted" };
  if (headers.get("transfer-encoding") !== null) return lengthRequired;
  if (length === null) return method === "DELETE" ? null : lengthRequired;
  if (!/^\d+$/.test(length)) return lengthRequired;
  if (Number(length) > apiBodyMax(pathname)) return { status: 413, code: "payload_too_large", message: "Request body too large" };
  return null;
}
