import { mailApiT } from "@/app/api/posta/locale";
/**
 * Server-sent events with the changes of the user's mailboxes (`MailEvent` as JSON in `data`).
 * The client reconnects by itself and reloads the list when it does.
 */
import { getDb } from "@/db/client";
import { getSessionUser } from "@/lib/session";
import { json } from "@/server/files/http";
import { canAccessAccount } from "@/server/mail/access";
import { subscribeMailEvents } from "@/server/mail/events";

export const dynamic = "force-dynamic";

const PING_MS = 25_000;
/** Closed after this, so that the reconnection checks the session again. */
const MAX_LIFE_MS = 30 * 60_000;

export async function GET(req: Request) {
  const t = await mailApiT();
  const user = await getSessionUser();
  if (!user) return json(401, { error: t("unauthenticated") });
  const db = getDb();
  const encoder = new TextEncoder();
  let stop = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const send = (text: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          stop();
        }
      };
      const unsubscribe = subscribeMailEvents((event) => {
        // checked per event: access can be revoked while the page is open
        if (canAccessAccount(db, user, event.accountId)) send(`data: ${JSON.stringify(event)}\n\n`);
      });
      const ping = setInterval(() => send(": ping\n\n"), PING_MS);
      const life = setTimeout(() => stop(), MAX_LIFE_MS);
      stop = () => {
        if (!open) return;
        open = false;
        unsubscribe();
        clearInterval(ping);
        clearTimeout(life);
        req.signal.removeEventListener("abort", stop);
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      };
      req.signal.addEventListener("abort", stop);
      send("retry: 5000\n\n");
      if (req.signal.aborted) stop();
    },
    cancel() {
      stop();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
