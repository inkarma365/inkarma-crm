import { getLocale, getT } from "@/i18n/server";
import accounts from "@/i18n/messages/mailset-accounts";
import { Plus } from "lucide-react";
import Link from "next/link";
import { AccountList } from "@/components/mail/settings/account-list";
import { syncSummary } from "@/components/mail/settings/logic";
import { MailOptionsForm } from "@/components/mail/settings/mail-options-form";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { listAccounts } from "@/server/mail/accounts";
import { getCounts } from "@/server/mail/queries";
import { getSettings } from "@/server/settings";

export default async function CasellePage() {
  const t = await getT(accounts);
  const locale = await getLocale();
  const admin = await requireAdmin();
  const db = getDb();
  const now = new Date();
  const unread = new Map(getCounts(db, admin, now).accounts.map((a) => [a.id, a.unread]));
  const items = listAccounts(db, admin).map((a) => ({
    id: a.id,
    name: a.name,
    email: a.email,
    color: a.color,
    monogram: a.monogram,
    unread: unread.get(a.id) ?? 0,
    sync: syncSummary(a.syncState, a.enabled, now, locale),
  }));
  const add = (
    <Button asChild className="h-11 md:h-8">
      <Link href="/posta/impostazioni/caselle/nuova">
        <Plus aria-hidden />
        {t("list.add")}
      </Link>
    </Button>
  );

  return (
    <div className="space-y-6">
      <section aria-labelledby="caselle-titolo" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="caselle-titolo" className="text-lg font-semibold tracking-tight">
            {t("list.title")}
          </h2>
          {items.length > 0 && add}
        </div>
        {items.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyTitle>{t("list.empty")}</EmptyTitle>
              <EmptyDescription>{t("list.emptyHint")}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{add}</EmptyContent>
          </Empty>
        ) : (
          <AccountList items={items} />
        )}
      </section>
      <MailOptionsForm initial={getSettings(db).mail} />
    </div>
  );
}
