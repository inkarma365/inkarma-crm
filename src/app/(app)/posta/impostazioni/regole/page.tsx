import { RulesPanel } from "@/components/mail/settings/rules-panel";
import { getDb } from "@/db/client";
import { mailFolder } from "@/db/schema";
import { INTL_TAG } from "@/i18n/locales";
import { getLocale } from "@/i18n/server";
import { requireAdmin } from "@/lib/session";
import { listAccounts } from "@/server/mail/accounts";
import { listRules, previewRuleMatches } from "@/server/mail/rules-service";

export default async function RegolePage() {
  const admin = await requireAdmin();
  const locale = await getLocale();
  const db = getDb();
  const accounts = listAccounts(db, admin);
  const folders = db.select().from(mailFolder).all();

  return (
    <RulesPanel
      stamps={accounts.map((a) => ({ id: a.id, name: a.name, color: a.color, monogram: a.monogram }))}
      accounts={accounts.map((a) => ({
        id: a.id,
        name: a.name,
        folders: folders
          .filter((f) => f.accountId === a.id)
          .sort((x, y) => x.path.localeCompare(y.path, INTL_TAG[locale]))
          .map((f) => ({ id: f.id, path: f.path, specialUse: f.specialUse })),
      }))}
      rules={listRules(db, admin).map((r) => ({
        id: r.id,
        accountId: r.accountId,
        name: r.name,
        enabled: r.enabled,
        conditions: r.conditions,
        actions: r.actions,
        origin: r.origin,
        hits: r.hits,
        matches: previewRuleMatches(db, admin, r),
      }))}
    />
  );
}
