import Link from "next/link";
import { CompanyForm } from "@/components/settings/company-form";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { placesEnabled } from "@/server/places";
import { getSettings } from "@/server/settings";

export default async function AziendaPage() {
  await requireAdmin();
  const s = getSettings(getDb());
  return (
    <>
      <Link
        href="/impostazioni/rinnovi"
        className="mb-4 inline-flex min-h-11 items-center rounded-lg border px-3 text-sm font-medium hover:bg-muted md:min-h-9"
      >
        Rinnovi e monitoraggio
      </Link>
      <CompanyForm initial={{ company: s.company, staleDays: s.staleDays }} />
      {!placesEnabled() && <p className="mt-4 text-sm text-muted-foreground">Autocompletamento indirizzi spento: manca la chiave Google.</p>}
    </>
  );
}
