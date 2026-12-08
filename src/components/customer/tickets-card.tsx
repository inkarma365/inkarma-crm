import { LifeBuoy } from "lucide-react";
import Link from "next/link";
import { StatusChip } from "@/components/tickets/staff/chips";
import { ago } from "@/components/tickets/staff/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db/client";
import { getT } from "@/i18n/server";
import customersCards from "@/i18n/messages/customers-cards";
import { requireUser } from "@/lib/session";
import { canUseTickets } from "@/server/tickets/core";
import { customerTickets } from "@/server/tickets/staff";

/** «Richieste di assistenza» of the customer page: the latest ten. Absent for who cannot use the support desk. */
export async function CustomerTicketsCard({ customerId }: { customerId: string }) {
  const t = await getT(customersCards);
  const user = await requireUser();
  const db = getDb();
  if (!canUseTickets(db, user)) return null;
  const rows = customerTickets(db, user, customerId);
  const now = new Date().getTime();

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <LifeBuoy className="size-4 text-muted-foreground" aria-hidden />
          {t("tickets.title")}
          {rows.length > 0 && <span className="font-normal text-muted-foreground">· {rows.length}</span>}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("tickets.empty")}</p>
        ) : (
          <ul className="divide-y">
            {rows.map((t) => (
              <li key={t.id}>
                <Link href={`/assistenza/${t.code}`} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-0.5 py-2 hover:bg-muted/40">
                  <span className="font-mono text-xs text-muted-foreground">{t.code}</span>
                  <span className="min-w-0 flex-1 truncate font-medium">{t.subject}</span>
                  <StatusChip status={t.status} />
                  <span className="text-xs text-muted-foreground">{ago(t.updatedAt, now)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
