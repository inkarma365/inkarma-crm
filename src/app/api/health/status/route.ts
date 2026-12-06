import { getDb } from "@/db/client";
import { getPublicHealthCached } from "@/server/health";

export const dynamic = "force-dynamic";

/**
 * Public JSON with the same data as the /health page (no login, by the owner's decision). Only the
 * public fields: never the raw error text or resolved addresses. Not the liveness route (/api/healthz).
 */
export function GET() {
  return Response.json(getPublicHealthCached(getDb(), new Date()), {
    headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}
