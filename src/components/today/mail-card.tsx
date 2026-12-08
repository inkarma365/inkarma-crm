import { Mail } from "lucide-react";
import Link from "next/link";
import { Stamp } from "@/components/mail/primitives";
import type { Db } from "@/db/client";
import { mailViewHref } from "@/domain/mail/types";
import type { SessionUser } from "@/lib/session";
import { accessibleAccountIds } from "@/server/mail/access";
import { listDrafts } from "@/server/mail/drafts";
import { getCounts } from "@/server/mail/queries";

const SHOWN = 3;

const link =
  "inline-flex min-h-11 items-center gap-1.5 rounded-md outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring md:min-h-7";

/** «Posta» on Oggi: what waits for an approval and what is urgent. Absent for who has no mailbox. */
export function MailCard({ db, user }: { db: Db; user: SessionUser }) {
  if (!accessibleAccountIds(db, user).length) return null;
  const { views, urgentUnread, importantUnread } = getCounts(db, user);
  const drafts = views.approvare ? listDrafts(db, user, { status: "da_approvare" }).slice(0, SHOWN) : [];
  const unread = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  return (
    <section aria-labelledby="oggi-posta" className="mb-6 rounded-xl border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h2 id="oggi-posta" className="flex items-center gap-2 font-semibold">
          <Mail aria-hidden className="size-4 text-brand" />
          Posta
        </h2>
        <Link href="/posta" className={`${link} text-muted-foreground`}>
          Apri la posta
        </Link>
      </div>
      {views.approvare + urgentUnread + importantUnread === 0 ? (
        <p className="text-muted-foreground">Nessuna bozza da approvare e niente di urgente.</p>
      ) : (
        <ul className="flex flex-wrap gap-x-5">
          {views.approvare > 0 && (
            <li>
              <Link href={mailViewHref("approvare")} className={`${link} font-medium text-brand`}>
                {unread(views.approvare, "bozza da approvare", "bozze da approvare")}
              </Link>
            </li>
          )}
          {urgentUnread > 0 && (
            <li>
              <Link href={mailViewHref("importanti")} className={`${link} font-medium`}>
                <span aria-hidden className="size-2 rounded-[2px] bg-destructive" />
                {unread(urgentUnread, "urgente da leggere", "urgenti da leggere")}
              </Link>
            </li>
          )}
          {importantUnread > 0 && (
            <li>
              <Link href={mailViewHref("importanti")} className={link}>
                {unread(importantUnread, "importante da leggere", "importanti da leggere")}
              </Link>
            </li>
          )}
        </ul>
      )}
      {drafts.length > 0 && (
        <ul aria-label="Bozze da approvare" className="mt-2 divide-y border-t">
          {drafts.map((d) => (
            <li key={d.id}>
              <Link
                href={`${mailViewHref("approvare")}?bozza=${encodeURIComponent(d.id)}`}
                className="flex min-h-11 items-center gap-2.5 rounded-md py-1.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Stamp color={d.account.color} monogram={d.account.monogram} name={d.account.name} size="sm" />
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">
                    {d.original ? d.original.fromName || d.original.fromAddress : d.to[0]?.name || d.to[0]?.address}
                  </span>
                  <span className="text-muted-foreground"> · {d.subject || "(senza oggetto)"}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
