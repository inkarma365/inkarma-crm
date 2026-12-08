import { LifeBuoy, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PublicContacts, PublicHeader, PublicShell } from "@/components/public/shell";
import { TicketsFooter } from "@/components/tickets/public/footer";
import { TicketForm } from "@/components/tickets/public/ticket-form";
import { getDb } from "@/db/client";
import { getSettings } from "@/server/settings";
import { issueChallenge } from "@/server/tickets/antibot";
import { ticketConfig } from "@/server/tickets/core";

export const metadata: Metadata = { title: "Richiesta di assistenza" };

/** Public form to open a support request (no account): double opt-in by email, antispam proof-of-work. */
export default async function NewTicketPage() {
  await connection(); // the challenge and the settings are per request: never prerendered
  const db = getDb();
  const company = getSettings(db).company;
  const cfg = ticketConfig(db);

  return (
    <PublicShell>
      <PublicHeader company={company} />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-6 sm:py-10">
        {cfg.ready ? (
          <>
            {cfg.settings.intro.trim() && (
              <section aria-label="Informazioni" className="rounded-xl border bg-card p-5 text-sm leading-relaxed whitespace-pre-line shadow-xs sm:p-6">
                {cfg.settings.intro}
              </section>
            )}
            <TicketForm
              challenge={issueChallenge(db, new Date())}
              privacyUrl={cfg.settings.privacyUrl || company.website || ""}
              supportEmail={company.email}
            />
            <p className="flex items-center gap-2 px-1 text-sm text-muted-foreground">
              <Search className="size-4 shrink-0" aria-hidden />
              <span>
                Ha già una richiesta?{" "}
                <Link href="/tickets/recupera" className="underline underline-offset-4">
                  Ritrovi i link
                </Link>
                .
              </span>
            </p>
          </>
        ) : (
          <section className="rounded-xl border bg-card p-6 text-center shadow-xs sm:p-8" data-testid="tickets-unavailable">
            <LifeBuoy className="mx-auto size-8 text-muted-foreground" aria-hidden />
            <h1 className="mt-3 text-lg font-semibold">Assistenza online non disponibile</h1>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground text-pretty">
              Il servizio di assistenza online non è al momento disponibile. Ci contatti ai recapiti qui sotto.
            </p>
          </section>
        )}
        {(!cfg.ready || company.phone || company.email) && <PublicContacts company={company} />}
      </main>
      <TicketsFooter company={company} />
    </PublicShell>
  );
}
