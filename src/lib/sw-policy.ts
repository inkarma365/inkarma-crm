/**
 * Service worker caching policy (pure, unit tested; used by src/app/sw.ts).
 *
 * The CRM holds customer data and may run on shared bench devices, so the runtime caches only
 * ever hold static, user-independent files. Authenticated HTML, RSC payloads, /api/*, the
 * customer pages (/s/*, /firma/*) and uploaded files are always NetworkOnly; navigations that
 * fail fall back to the precached /~offline page.
 */

export type CacheRule = "static-immutable" | "static-revalidate" | "network-only";

/** Runtime cache names (the precache is managed by Serwist under "serwist-precache-*"). */
export const RUNTIME_CACHE = {
  immutable: "inkarma-static-immutable",
  assets: "inkarma-static-assets",
} as const;

const REVALIDATED_FILES = new Set(["/manifest.webmanifest", "/favicon.ico"]);

export function cacheRuleFor(url: URL, origin: string): CacheRule {
  if (url.origin !== origin) return "network-only";
  const path = url.pathname;
  // content-hashed build output (JS, CSS, self-hosted fonts): never changes under the same URL
  if (path.startsWith("/_next/static/")) return "static-immutable";
  if (path.startsWith("/icons/") || REVALIDATED_FILES.has(path)) return "static-revalidate";
  return "network-only";
}

/** Absolute URL a notification click opens: only same-origin app paths, otherwise the home page. */
export function notificationTarget(raw: unknown, origin: string): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) {
    return `${origin}/`;
  }
  try {
    const u = new URL(raw, origin);
    return u.origin === origin ? u.href : `${origin}/`;
  } catch {
    return `${origin}/`;
  }
}
