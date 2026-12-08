import { LifeBuoy } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PublicContacts, PublicHeader, PublicShell } from "@/components/public/shell";
import { TicketsFooter } from "@/components/tickets/public/footer";
import { RecoveryForm } from "@/components/tickets/public/recovery-form";
import { getDb } from "@/db/client";
import { getSettings } from "@/server/settings";
import { issueChallenge } from "@/server/tickets/antibot";
import { ticketConfig } from "@/server/tickets/core";

export const metadata: Metadata = { title: "Ritrovi le sue richieste" };

/** Asks the address and emails the links of its recent requests; the answer never tells whether any exist. */
export default async function RecoveryPage() {
  await connection();
  const db = getDb();
  const company = getSettings(db).company;
  const cfg = ticketConfig(db);
  return (
    <PublicShell>
      <PublicHeader company={company} />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-6 sm:py-10">
        {cfg.ready ? (
          <>
            <RecoveryForm challenge={issueChallenge(db, new Date())} supportEmail={company.email} />
            <p className="px-1 text-sm text-muted-foreground">
              <Link href="/tickets" className="underline underline-offset-4">
                Apra una nuova richiesta
              </Link>
            </p>
          </>
        ) : (
          <section className="rounded-xl border bg-card p-6 text-center shadow-xs sm:p-8">
            <LifeBuoy className="mx-auto size-8 text-muted-foreground" aria-hidden />
            <h1 className="mt-3 text-lg font-semibold">Assistenza online non disponibile</h1>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground text-pretty">
              Il servizio di assistenza online non è al momento disponibile. Ci contatti ai recapiti qui sotto.
            </p>
          </section>
        )}
        <PublicContacts company={company} />
      </main>
      <TicketsFooter company={company} />
    </PublicShell>
  );
}
