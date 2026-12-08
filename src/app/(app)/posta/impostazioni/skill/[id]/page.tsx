import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SkillEditor } from "@/components/mail/settings/skill-editor";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db/client";
import { getT } from "@/i18n/server";
import messages from "@/i18n/messages/mailset-navigation";
import { requireAdmin } from "@/lib/session";
import { listSkills } from "@/server/ai/skills";
import { listAccounts } from "@/server/mail/accounts";

/** `nuova` opens an empty editor (a skill id is a UUID, never «nuova»). */
export default async function SkillDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  const t = await getT(messages);
  const { id } = await params;
  const db = getDb();
  const skill = id === "nuova" ? null : listSkills(db, admin).find((s) => s.id === id);
  // unknown or just deleted
  if (skill === undefined) redirect("/posta/impostazioni/skill");

  return (
    <div className="space-y-3">
      <Button asChild variant="ghost" className="h-11 -ml-2 md:h-8">
        <Link href="/posta/impostazioni/skill">
          <ChevronLeft aria-hidden />
          {t("allSkills")}
        </Link>
      </Button>
      <SkillEditor
        key={skill ? `${skill.id}-${skill.version}` : "nuova"}
        skillId={skill?.id ?? null}
        accounts={listAccounts(db, admin).map((a) => ({ id: a.id, name: a.name, color: a.color, monogram: a.monogram }))}
        initial={
          skill
            ? {
                name: skill.name,
                title: skill.title,
                description: skill.description,
                body: skill.body,
                files: skill.files,
                enabled: skill.enabled,
                accounts: Object.fromEntries(skill.accounts.map((a) => [a.accountId, a.mode])),
              }
            : { name: "", title: "", description: "", body: "", files: [], enabled: true, accounts: {} }
        }
      />
    </div>
  );
}
