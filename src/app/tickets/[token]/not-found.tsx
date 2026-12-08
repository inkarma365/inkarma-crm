import { SearchX } from "lucide-react";
import Link from "next/link";
import { PublicContacts, PublicHeader, PublicShell } from "@/components/public/shell";
import { TicketsFooter } from "@/components/tickets/public/footer";
import { getDb } from "@/db/client";
import { getSettings } from "@/server/settings";

/** Unknown or malformed token on /tickets/<token>: 404 with the company contacts. */
export default function TicketNotFound() {
  const company = getSettings(getDb()).company;
  return (
    <PublicShell>
      <PublicHeader company={company} />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-6 sm:py-10">
        <section className="rounded-xl border bg-card p-6 text-center shadow-xs sm:p-8">
          <SearchX className="mx-auto size-8 text-muted-foreground" aria-hidden />
          <h1 className="mt-3 text-lg font-semibold">Richiesta non trovata</h1>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground text-pretty">
            Il link potrebbe essere incompleto o non più valido. Controlli di averlo copiato per intero.{" "}
            <Link href="/tickets/recupera" className="underline underline-offset-4">
              Ritrovi le sue richieste
            </Link>{" "}
            oppure ci contatti.
          </p>
        </section>
        <PublicContacts company={company} />
      </main>
      <TicketsFooter company={company} />
    </PublicShell>
  );
}
