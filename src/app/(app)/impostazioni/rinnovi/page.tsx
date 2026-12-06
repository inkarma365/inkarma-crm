import { RenewalsEditor } from "@/components/settings/renewals-editor";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { exampleReminderVars } from "@/server/renewal-reminders";
import { getSettings } from "@/server/settings";
import { listTeam } from "@/server/users";

export default async function RinnoviSettingsPage() {
  const admin = await requireAdmin();
  const db = getDb();
  const { renewals, monitoring, company } = getSettings(db);
  const users = listTeam(db).map(({ id, name, email, active }) => ({ id, name, email, active }));

  return (
    <RenewalsEditor
      initial={{ renewals, monitoring }}
      users={users}
      example={exampleReminderVars(company.name)}
      adminEmail={admin.email}
    />
  );
}
