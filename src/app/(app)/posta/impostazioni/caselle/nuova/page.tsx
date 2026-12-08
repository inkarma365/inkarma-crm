import { AccountWizard } from "@/components/mail/settings/account-wizard";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { listAccounts } from "@/server/mail/accounts";
import { getSettings } from "@/server/settings";
import { listTeam } from "@/server/users";

export default async function NuovaCasellaPage() {
  const admin = await requireAdmin();
  const db = getDb();
  const operators = listTeam(db)
    .filter((u) => u.active && u.role !== "admin")
    .map((u) => ({ id: u.id, name: u.name, email: u.email }));
  return (
    <AccountWizard
      presetHost={getSettings(db).mail.presetHost}
      operators={operators}
      usedColors={listAccounts(db, admin).map((a) => a.color)}
    />
  );
}
