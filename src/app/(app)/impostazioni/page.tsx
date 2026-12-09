import Link from "next/link";
import { getT } from "@/i18n/server";
import settingsShared from "@/i18n/messages/settings-shared";
import { CompanyForm } from "@/components/settings/company-form";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { placesEnabled } from "@/server/places";
import { getSettings } from "@/server/settings";

export default async function AziendaPage() {
  await requireAdmin();
  const s = getSettings(getDb());
  const t = await getT(settingsShared);
  return (
    <>
      <Link
        href="/impostazioni/rinnovi"
        className="mb-4 inline-flex min-h-11 items-center rounded-lg border px-3 text-sm font-medium hover:bg-muted md:min-h-9"
      >
        {t("pages.renewalsLink")}
      </Link>
      <CompanyForm initial={{ company: s.company, staleDays: s.staleDays }} />
      {!placesEnabled() && <p className="mt-4 text-sm text-muted-foreground">{t("pages.placesOff")}</p>}
    </>
  );
}
