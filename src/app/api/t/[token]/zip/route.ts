import { getDb } from "@/db/client";
import { clientIp } from "@/lib/client-ip";
import { getDeps } from "@/server/deps";
import { serveShareZip } from "@/server/files/shares-download";

// Everything the link shares as one streamed ZIP, or `?path=` (repeatable) for items inside it.
async function handle(req: Request, params: Promise<{ token: string }>): Promise<Response> {
  const { token } = await params;
  return serveShareZip(getDb(), getDeps(), token, new URL(req.url).searchParams.getAll("path"), {
    method: req.method,
    range: null, // a streamed zip has no length: Range is ignored
    cookie: req.headers.get("cookie"),
    ip: clientIp(req.headers),
    userAgent: req.headers.get("user-agent"),
    signal: req.signal,
  });
}

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  return handle(req, params);
}

export async function HEAD(req: Request, { params }: { params: Promise<{ token: string }> }) {
  return handle(req, params);
}
