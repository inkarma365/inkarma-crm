import { LifeBuoy } from "lucide-react";
import Link from "next/link";
import { slaShort, slaTone } from "@/components/tickets/staff/format";
import type { Db } from "@/db/client";
import { cn } from "@/lib/utils";
import type { SessionUser } from "@/lib/session";
import { canUseTickets } from "@/server/tickets/core";
import { todayTickets, type TicketListRow } from "@/server/tickets/staff";

const link =
  "inline-flex min-h-11 items-center gap-1.5 rounded-md outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring md:min-h-7";

function Group({ title, rows, total, href }: { title: string; rows: TicketListRow[]; total: number; href: string }) {
  if (rows.length === 0) return null;
  return (
    <div className="mt-2 border-t pt-1">
      <p className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{title}</span>
        <Link href={href} className={cn(link, "text-xs")}>
          {total > rows.length ? `Vedi tutte (${total})` : "Apri"}
        </Link>
      </p>
      <ul className="divide-y">
        {rows.map((t) => {
          const sla = slaShort(t.sla);
          return (
            <li key={t.id}>
              <Link href={`/assistenza/${t.code}`} className="flex min-h-11 items-center gap-2.5 rounded-md py-1.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-mono text-xs text-muted-foreground">{t.code}</span> <span className="font-medium">{t.subject}</span>
                  <span className="text-muted-foreground"> · {t.customer?.name ?? t.requesterName}</span>
                </span>
                {sla && <span className={cn("shrink-0 text-xs tabular-nums", slaTone(t.sla.state))}>{sla}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** «Assistenza» on Oggi: my requests waiting for an answer, the ones near or past their deadline, the new unassigned ones. Absent without access. */
export function TicketsCard({ db, user }: { db: Db; user: SessionUser }) {
  if (!canUseTickets(db, user)) return null;
  const { mine, atRisk, unassigned, counts } = todayTickets(db, user);
  const nothing = counts.mine + counts.atRisk + counts.unassigned === 0;
  return (
    <section aria-labelledby="oggi-assistenza" className="mb-6 rounded-xl border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h2 id="oggi-assistenza" className="flex items-center gap-2 font-semibold">
          <LifeBuoy aria-hidden className="size-4 text-brand" />
          Assistenza
        </h2>
        <Link href="/assistenza" className={`${link} text-muted-foreground`}>
          Apri l&apos;assistenza
        </Link>
      </div>
      {nothing ? (
        <p className="text-muted-foreground">Nessuna richiesta che aspetta te.</p>
      ) : (
        <>
          <Group title="Aspettano la tua risposta" rows={mine} total={counts.mine} href="/assistenza?vista=miei" />
          <Group title="Scadenza vicina o superata" rows={atRisk} total={counts.atRisk} href="/assistenza?sla=rischio" />
          <Group title="Nuove, senza responsabile" rows={unassigned} total={counts.unassigned} href="/assistenza?vista=non_assegnati" />
        </>
      )}
    </section>
  );
}
