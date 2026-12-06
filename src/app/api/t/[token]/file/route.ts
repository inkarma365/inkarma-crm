import { getDb } from "@/db/client";
import { clientIp } from "@/lib/client-ip";
import { getDeps } from "@/server/deps";
import { serveShareFile } from "@/server/files/shares-download";

// No session: the link token (and the unlock cookie of a protected share) is the access. Every rule
// lives in serveShareFile (shares-download.ts). HEAD is explicit so it never counts as a download.
async function handle(req: Request, params: Promise<{ token: string }>): Promise<Response> {
  const { token } = await params;
  return serveShareFile(getDb(), getDeps(), token, new URL(req.url).searchParams.get("path"), {
    method: req.method,
    range: req.headers.get("range"),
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
