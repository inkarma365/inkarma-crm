import { SkillList } from "@/components/mail/settings/skill-list";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { listSkills } from "@/server/ai/skills";
import { listAccounts } from "@/server/mail/accounts";

export default async function SkillPage() {
  const admin = await requireAdmin();
  const db = getDb();
  const accounts = listAccounts(db, admin);
  return (
    <SkillList
      skills={listSkills(db, admin).map((s) => ({
        id: s.id,
        name: s.name,
        title: s.title,
        description: s.description,
        version: s.version,
        enabled: s.enabled,
        accounts: accounts.flatMap((a) => {
          const mode = s.accounts.find((x) => x.accountId === a.id)?.mode;
          return mode ? [{ id: a.id, name: a.name, color: a.color, monogram: a.monogram, mode }] : [];
        }),
      }))}
    />
  );
}
