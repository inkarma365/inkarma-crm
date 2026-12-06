import { HealthEditor } from "@/components/settings/health-editor";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { getSettings } from "@/server/settings";
import { listTeam } from "@/server/users";

export default async function StatoServerSettingsPage() {
  await requireAdmin();
  const db = getDb();
  const { health } = getSettings(db);
  const users = listTeam(db).map(({ id, name, email, active }) => ({ id, name, email, active }));
  return <HealthEditor initial={health} users={users} />;
}
