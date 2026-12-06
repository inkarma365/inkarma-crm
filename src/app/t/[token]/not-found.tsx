import { SearchX } from "lucide-react";
import { PublicContacts, PublicFooter, PublicHeader, PublicShell } from "@/components/public/shell";
import { getDb } from "@/db/client";
import { publicCompany } from "@/server/files/shares-public";

/** Unknown or malformed token on /t/<token>: 404 (Next adds noindex) with the company contacts. */
export default function ShareNotFound() {
  const company = publicCompany(getDb());
  return (
    <PublicShell>
      <PublicHeader company={company} />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-6 sm:py-10">
        <section className="rounded-xl border bg-card p-6 text-center shadow-xs sm:p-8">
          <SearchX className="mx-auto size-8 text-muted-foreground" aria-hidden />
          <h1 className="mt-3 text-lg font-semibold">Link non trovato</h1>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground text-pretty">
            Il link potrebbe essere incompleto o non più valido. Controlla di averlo copiato per intero, oppure contattaci.
          </p>
        </section>
        <PublicContacts company={company} />
      </main>
      <PublicFooter company={company} />
    </PublicShell>
  );
}
