import { z } from "zod";
import { getDb } from "@/db/client";
import { clientIp } from "@/lib/client-ip";
import { getSessionUser } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { quoteOpenAllowed, recordQuoteOpen } from "@/server/quote-link";

const BODY_MAX = 1024;
const bodySchema = z.object({ source: z.enum(["preventivo", "progetto"]) });
const done = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

/**
 * Open beacon of `/preventivo-<token>` (and of `/s/` while a quote awaits an answer): public, always
 * 204 so it reveals nothing about the token. Staff sessions, bots and repeats are filtered by recordQuoteOpen.
 */
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (Number(req.headers.get("content-length")) > BODY_MAX) return done();
  const ip = clientIp(req.headers);
  if (!quoteOpenAllowed(token, ip)) return done();
  const text = await req.text().catch(() => "");
  if (text.length > BODY_MAX) return done();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  const body = bodySchema.safeParse(json);
  if (!body.success) return done();
  const staff = !!(await getSessionUser().catch(() => null));
  recordQuoteOpen(
    getDb(),
    token,
    { ip, userAgent: req.headers.get("user-agent"), staff },
    { kind: "open", source: body.data.source },
    getDeps(),
  );
  return done();
}
