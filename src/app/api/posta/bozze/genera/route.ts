import { mailApiT, mailLocale } from "@/app/api/posta/locale";
/**
 * «Prepara bozza» / «Riscrivi» as a stream (server-sent events): `step`, `delta`, then `done` or
 * `error`. Each `data:` line is the whole `DraftEvent` as JSON (steps and errors in the user's language).
 * Closing the connection stops the model.
 */
import { getDb } from "@/db/client";
import { draftGenerateSchema } from "@/domain/mail/validation";
import { getSessionUser } from "@/lib/session";
import { checkGenerateAccess, generateDraft, type DraftEvent } from "@/server/ai/draft-generate";
import { getDeps } from "@/server/deps";
import { userMessage, UserError } from "@/server/errors";
import { json } from "@/server/files/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PING_MS = 15_000;

/** The cookie is SameSite=Lax already; this refuses a cross-origin request as well. */
function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  } catch {
    return false;
  }
}

export async function POST(req: Request): Promise<Response> {
  const t = await mailApiT();
  if (!sameOrigin(req)) return json(403, { error: t("forbiddenOrigin") });
  const user = await getSessionUser();
  if (!user) return json(401, { error: t("expired") });
  const parsed = draftGenerateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json(400, { error: t("reload") });

  const db = getDb();
  try {
    checkGenerateAccess(db, user, parsed.data);
  } catch (e) {
    if (e instanceof UserError) return json(404, { error: userMessage(e, "posta/genera", await mailLocale()) });
    console.error("[ai:bozza]", e instanceof Error ? e.message : "errore");
    return json(500, { error: t("draftFailed") });
  }

  const abort = new AbortController();
  const stop = () => abort.abort();
  req.signal.addEventListener("abort", stop, { once: true });
  if (req.signal.aborted) stop();

  const locale = await mailLocale();
  const encoder = new TextEncoder();
  let ping: ReturnType<typeof setInterval> | undefined;
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          closed = true;
        }
      };
      const send = (event: DraftEvent) => write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      write(": ok\n\n");
      ping = setInterval(() => write(": ping\n\n"), PING_MS);
      void generateDraft(db, user, parsed.data, getDeps(), send, { signal: abort.signal, locale }).finally(() => {
        clearInterval(ping);
        req.signal.removeEventListener("abort", stop);
        if (closed) return;
        closed = true;
        controller.close();
      });
    },
    cancel() {
      closed = true;
      clearInterval(ping);
      stop();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
