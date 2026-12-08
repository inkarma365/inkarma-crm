import { getDb } from "@/db/client";
import { getBrandLogo, LOGO_HASH_LENGTH } from "@/server/brand-logo";

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/**
 * The current logo, public (emails and customer pages load it). The URL carries the first
 * characters of the sha256: it is immutable, so an old URL stays 404 after a replacement
 * instead of redirecting to the new logo.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ hash: string }> }) {
  const { hash } = await params;
  const logo = getBrandLogo(getDb());
  if (!logo || hash.length !== LOGO_HASH_LENGTH || hash !== logo.sha256.slice(0, LOGO_HASH_LENGTH)) return notFound();
  return new Response(new Uint8Array(logo.bytes), {
    headers: {
      "Content-Type": logo.mime,
      "Content-Length": String(logo.bytes.length),
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
