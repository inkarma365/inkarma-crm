import { LinksEditor } from "@/components/settings/links-editor";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { getSettings } from "@/server/settings";

export default async function LinkSettingsPage() {
  await requireAdmin();
  return <LinksEditor initial={getSettings(getDb()).links} />;
}
