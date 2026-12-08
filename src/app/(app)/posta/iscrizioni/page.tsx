import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { SubscriptionsView } from "@/components/mail/subscriptions/subscriptions-view";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/session";
import { listAccounts } from "@/server/mail/accounts";
import { listSubscriptions } from "@/server/mail/subscriptions";

export const metadata: Metadata = { title: "Iscrizioni · Posta · inKarma CRM" };

export default async function IscrizioniPage() {
  const user = await requireUser();
  const db = getDb();
  const now = new Date();
  const accounts = listAccounts(db, user);
  const { items } = listSubscriptions(db, user, {}, { now });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Iscrizioni"
        description="Newsletter e liste che scrivono alle tue caselle."
        actions={
          <Button asChild variant="outline" className="h-11 md:h-8">
            <Link href="/posta">
              <ChevronLeft aria-hidden />
              Torna alla posta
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
          refusal: v.refusal,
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
