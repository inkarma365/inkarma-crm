import { eq } from "drizzle-orm";
import { Globe } from "lucide-react";
import Link from "next/link";
import { customerOption } from "@/components/domain/editable";
import { DomainFormDialog } from "@/components/domain/domain-form-dialog";
import { ExpiryBadge, SiteStatusDot } from "@/components/domain/site-status";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db/client";
import { customer } from "@/db/schema";
import { displayDomainName } from "@/domain/domain-name";
import { romeDateKey } from "@/domain/rome-time";
import { listDomains } from "@/server/domains";

/** "Domini" box of the customer page: compact list and "Aggiungi dominio" with the customer already chosen. */
export async function CustomerDomainsCard({ customerId }: { customerId: string }) {
  const db = getDb();
  const c = db.select().from(customer).where(eq(customer.id, customerId)).get();
  if (!c) return null;
  const rows = listDomains(db, { customerId }, romeDateKey(new Date()));

  return (
    <Card className="mb-6">
      <CardHeader className="flex-row items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2">
          <Globe className="size-4 text-muted-foreground" aria-hidden />
          Domini
          {rows.length > 0 && <span className="font-normal text-muted-foreground">· {rows.length}</span>}
        </CardTitle>
        <DomainFormDialog fixedCustomer={customerOption(c)} />
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessun dominio registrato per questo cliente.</p>
        ) : (
          <ul className="divide-y">
            {rows.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <SiteStatusDot domain={d} compact />
                <Link href={`/domini/${d.id}`} className="min-h-11 min-w-0 flex-1 truncate py-2.5 font-medium underline-offset-4 hover:underline md:min-h-0 md:py-0">
                  {displayDomainName(d.name)}
                </Link>
                <ExpiryBadge expiryKey={d.expiryKey} daysLeft={d.daysLeft} />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
