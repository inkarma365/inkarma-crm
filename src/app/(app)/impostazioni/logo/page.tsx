import { LogoForm } from "@/components/settings/logo-form";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { currentConditions } from "@/server/conditions";
import { getBrandLogo, logoUrl } from "@/server/brand-logo";
import { getSettings } from "@/server/settings";

export default async function LogoSettingsPage() {
  await requireAdmin();
  const db = getDb();
  const settings = getSettings(db);
  const logo = getBrandLogo(db);
  return (
    <LogoForm
      companyName={settings.company.name}
      conditionsText={currentConditions(settings).text}
      initial={
        logo
          ? {
              width: logo.width,
              height: logo.height,
              originalName: logo.originalName,
              updatedAt: logo.updatedAt.toISOString(),
              url: logoUrl("", logo),
            }
          : null
      }
    />
  );
}
