import { mailApiT } from "@/app/api/posta/locale";
import { isMailView } from "@/domain/mail/types";
import { json } from "@/server/files/http";
import { listMessages } from "@/server/mail/queries";
import { withMailUser } from "./http";

/** `?vista=&casella=&cartella=&q=&cursor=&ordine=data|importanza&limite=` → `{ items, nextCursor }`. */
export async function GET(req: Request) {
  const t = await mailApiT();
  return withMailUser((db, user) => {
    const q = new URL(req.url).searchParams;
    const view = q.get("vista");
    if (view && !isMailView(view)) return json(400, { error: t("invalidView") });
    return json(
      200,
      listMessages(db, user, {
        view: view && isMailView(view) ? view : undefined,
        accountId: q.get("casella") || undefined,
        folderId: q.get("cartella") || undefined,
        query: q.get("q") || undefined,
        cursor: q.get("cursor"),
        limit: Number(q.get("limite")) || undefined,
        sort: q.get("ordine") === "importanza" ? "importanza" : "data",
      }),
    );
  });
}
