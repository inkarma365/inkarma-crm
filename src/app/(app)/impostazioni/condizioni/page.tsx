import { ConditionsEditor } from "@/components/settings/conditions-editor";
import { getDb } from "@/db/client";
import { DEFAULT_SETTINGS } from "@/domain/defaults";
import { requireAdmin } from "@/lib/session";
import { getSettings } from "@/server/settings";

export default async function CondizioniPage() {
  await requireAdmin();
  const s = getSettings(getDb());
  return (
    <ConditionsEditor
      initial={{ web: s.conditions.web, mkt: s.conditions.mkt }}
      defaults={DEFAULT_SETTINGS.conditions}
    />
  );
}
