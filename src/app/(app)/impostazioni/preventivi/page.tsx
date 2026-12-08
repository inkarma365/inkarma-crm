import { QuoteSettingsForm } from "@/components/settings/quote-settings-form";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { getSettings } from "@/server/settings";

export default async function QuoteSettingsPage() {
  await requireAdmin();
  return <QuoteSettingsForm initial={getSettings(getDb()).quote} />;
}
