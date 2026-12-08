import { desc, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ResendReminderButton } from "@/components/settings/renewals-resend-button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db/client";
import { customer, renewalReminder, type ReminderStatus } from "@/db/schema";
import { addDaysKey, romeDateKey } from "@/domain/rome-time";
import { formatDate, formatDateTime } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { UserError, userMessage } from "@/server/errors";
import { nextPlannedReminder, overdueWindowDays, resendReminder } from "@/server/renewal-reminders";
import { listRenewals } from "@/server/renewals";
import { getSettings } from "@/server/settings";

const STATUS_LABELS: Record<ReminderStatus, string> = {
  in_invio: "In invio",
  inviata: "Inviata",
  errore: "Errore",
  non_inviata_no_email: "Senza email del cliente",
};

async function resend(customerId: string, reminderId: string) {
  "use server";

  const user = await requireUser();
  const valid = z.uuid("Promemoria non valido").safeParse(reminderId);
  if (!valid.success) return { ok: false, error: valid.error.issues[0].message } as const;

  const db = getDb();
  try {
    const row = db.select({ customerId: renewalReminder.customerId }).from(renewalReminder)
      .where(eq(renewalReminder.id, valid.data)).get();
    if (row?.customerId !== customerId) throw new UserError("Promemoria non trovato");
    await resendReminder(db, valid.data, getDeps(), user.id);
    return { ok: true } as const;
  } catch (e) {
    return { ok: false, error: userMessage(e, "renewal-reminders:resend") } as const;
  } finally {
    revalidatePath(`/clienti/${customerId}`);
  }
}

export async function CustomerRemindersCard({ customerId }: { customerId: string }) {
  const db = getDb();
  const record = db.select({ email: customer.email }).from(customer).where(eq(customer.id, customerId)).get();
  const hasEmail = Boolean(record?.email?.trim());
  const rows = db.select().from(renewalReminder).where(eq(renewalReminder.customerId, customerId))
    .orderBy(
      desc(sql`coalesce(${renewalReminder.sentAt}, ${renewalReminder.createdAt})`),
      desc(renewalReminder.createdAt),
      desc(renewalReminder.id),
    ).all();
  const now = new Date();
  const today = romeDateKey(now);
  const { renewals } = getSettings(db);
  // expired services can still get a sollecito; the next 120 days of reminders can concern an item
  // due up to a year later (own notice days)
  const items = listRenewals(db, {
    customerId,
    fromKey: addDaysKey(today, -overdueWindowDays(renewals)),
    toKey: hasEmail ? addDaysKey(today, 120 + 365) : undefined,
  });
  const upcoming = hasEmail ? nextPlannedReminder(items, rows, renewals, now) : null;
  const nextIsOverdue = upcoming?.items.every((item) => item.dueDate < upcoming.date);
  const warnNoEmail = !hasEmail && items.some((item) => item.reminderEnabled);
  if (!rows.length && !upcoming && !warnNoEmail) return null;

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle><h2>Promemoria</h2></CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {warnNoEmail && (
          <p className="rounded-lg border bg-muted/40 p-3 text-sm">Aggiungi l&apos;email del cliente per inviargli i promemoria</p>
        )}
        {upcoming && (
          <p className="text-sm">
            <span className="font-medium">{nextIsOverdue ? "Prossimo sollecito:" : "Prossimo promemoria:"}</span>{" "}
            {formatDate(upcoming.date)} ({upcoming.items.map((item) => item.label).join(", ")})
          </p>
        )}
        {rows.length > 0 && (
          <ul className="divide-y">
            {rows.slice(0, 10).map((row) => {
              const retry = hasEmail && (row.status === "errore" || row.status === "non_inviata_no_email");
              return (
                <li key={row.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <Badge variant={row.status === "errore" ? "destructive" : row.status === "inviata" ? "default" : "secondary"}>
                        {STATUS_LABELS[row.status]}
                      </Badge>
                      {row.leadDays < 0 && <Badge variant="outline">Sollecito</Badge>}
                      <span>Scadenza {formatDate(row.dueDate)}</span>
                      {row.status === "inviata" && row.sentAt && (
                        <span className="text-muted-foreground">Invio {formatDateTime(row.sentAt)}</span>
                      )}
                    </div>
                    <ul className="text-sm text-muted-foreground">
                      {row.items.map((item) => <li key={`${item.kind}:${item.id}`}>{item.label}</li>)}
                    </ul>
                    {row.error && <p className="text-sm text-destructive">{row.error}</p>}
                  </div>
                  {retry && <ResendReminderButton resendAction={resend.bind(null, customerId, row.id)} />}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
