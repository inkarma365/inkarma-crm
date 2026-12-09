import { UsersPanel, type TeamRow } from "@/components/settings/users-panel";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { listTeam } from "@/server/users";

export default async function UtentiPage() {
  const me = await requireAdmin();
  const users: TeamRow[] = listTeam(getDb()).map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    active: u.active,
    locale: u.locale,
    isSelf: u.id === me.id,
  }));
  return <UsersPanel users={users} />;
}
