import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { SubscriptionsView } from "@/components/mail/subscriptions/subscriptions-view";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db/client";
import { getT } from "@/i18n/server";
import messages from "@/i18n/messages/mailset-navigation";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { requireUser } from "@/lib/session";
import { listAccounts } from "@/server/mail/accounts";
import { listSubscriptions } from "@/server/mail/subscriptions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(messages);
  return { title: t("subscriptionsTitle") };
}

export default async function IscrizioniPage() {
  const user = await requireUser();
  const t = await getT(messages);
  const te = await getT(mailErrors);
  const db = getDb();
  const now = new Date();
  const accounts = listAccounts(db, user);
  const { items } = listSubscriptions(db, user, {}, { now });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("subscriptions")}
        description={t("subscriptionsDescription")}
        actions={
          <Button asChild variant="outline" className="h-11 md:h-8">
            <Link href="/posta">
              <ChevronLeft aria-hidden />
              {t("back")}
            </Link>
          </Button>
        }
      />
      <SubscriptionsView
        now={now.getTime()}
        accounts={accounts.map((a) => ({ id: a.id, name: a.name, color: a.color, monogram: a.monogram }))}
        rows={items.map((v) => ({
          accountId: v.accountId,
          key: v.key,
          name: v.name,
          address: v.address,
          count30: v.count30,
          count90: v.count90,
          readRate: v.readRate,
          lastReceivedAt: v.lastReceivedAt?.getTime() ?? null,
          method: v.method,
          httpUrl: v.methods.httpUrl ?? null,
          mailto: v.mailto ? { to: v.mailto.to, subject: v.mailto.subject } : null,
          // the only refusal the server gives is the spam one
          refusal: v.refusal ? te("unsubscribe.spamRefusal") : null,
          status: v.status,
          actedAt: v.actedAt?.getTime() ?? null,
          error: v.error,
          seenAfterAt: v.seenAfterAt?.getTime() ?? null,
          suggested: v.suggested,
        }))}
      />
    </div>
  );
}
