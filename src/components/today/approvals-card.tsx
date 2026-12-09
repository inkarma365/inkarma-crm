import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import type { Db } from "@/db/client";
import messages from "@/i18n/messages/approvals";
import { getLocale } from "@/i18n/server";
import { tFor } from "@/i18n/translate";
import type { SessionUser } from "@/lib/session";
import { listActionsFor } from "@/server/api/approvals";
import { describeActions } from "@/server/api/approvals-view";

const SHOWN = 3;

const link =
  "inline-flex min-h-11 items-center gap-1.5 rounded-md outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring md:min-h-7";

/** «Approvazioni» on Oggi: what an agent asked to send and waits for a decision. Absent when nothing waits for this person. */
export async function ApprovalsCard({ db, user }: { db: Db; user: SessionUser }) {
  const now = new Date();
  const { pending } = listActionsFor(db, user.id, now);
  if (pending.length === 0) return null;
  const locale = await getLocale();
  const t = tFor(messages, locale);
  const views = describeActions(db, pending.slice(0, SHOWN), now, locale);
  return (
    <section aria-labelledby="oggi-approvazioni" className="mb-6 rounded-xl border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h2 id="oggi-approvazioni" className="flex items-center gap-2 font-semibold">
          <ShieldCheck aria-hidden className="size-4 text-brand" />
          {t("title")}
        </h2>
        <Link href="/approvazioni" className={`${link} text-muted-foreground`}>
          {pending.length > SHOWN ? t("today.seeAll", { total: pending.length }) : t("today.open")}
        </Link>
      </div>
      <p className="font-medium text-brand">
        {t.plural("today.waiting", pending.length)}
      </p>
      <ul aria-label={t("today.listLabel")} className="mt-2 divide-y border-t">
        {views.map((v) => (
          <li key={v.id}>
            <Link href={`/approvazioni/${v.id}`} className="flex min-h-11 items-center gap-2.5 rounded-md py-1.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">{v.kindLabel}</span>
                <span className="text-muted-foreground">
                  {v.job ? ` · ${v.job.code}` : ""}
                  {v.customer ? ` · ${v.customer.name}` : ""}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
