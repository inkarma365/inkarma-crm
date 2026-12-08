import { Plus, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Stamp } from "@/components/mail/primitives";
import { KB_WARNING } from "@/components/mail/settings/kb-warning";
import { KbList } from "@/components/mail/settings/kb-list";
import { formatInt } from "@/components/mail/settings/logic";
import { SettingsCard } from "@/components/settings/section";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { getDb } from "@/db/client";
import { formatDate } from "@/lib/format";
import { requireAdmin } from "@/lib/session";
import { kbForAccount, listKbDocs } from "@/server/ai/kb";
import { listAccounts } from "@/server/mail/accounts";

export default async function ConoscenzaPage() {
  const admin = await requireAdmin();
  const db = getDb();
  const accounts = listAccounts(db, admin);
  const docs = listKbDocs(db, admin);
  const totals = accounts.map((a) => ({ account: a, ...kbForAccount(db, a.id) }));
  const largest = Math.max(1, ...totals.map((t) => t.chars));
  const add = (
    <Button asChild className="h-11 md:h-8">
      <Link href="/posta/impostazioni/conoscenza/nuovo">
        <Plus aria-hidden />
        Nuovo documento
      </Link>
    </Button>
  );

  return (
    <div className="space-y-6">
      <section aria-labelledby="kb-titolo" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="kb-titolo" className="text-lg font-semibold tracking-tight">
            Knowledge base
          </h2>
          {docs.length > 0 && add}
        </div>
        <p className="flex items-start gap-2 rounded-lg border border-amber-600/30 bg-amber-500/8 p-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden />
          {KB_WARNING}
        </p>
        {docs.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyTitle>Nessun documento</EmptyTitle>
              <EmptyDescription>Listini, orari, condizioni: quello che serve all&apos;assistente per rispondere bene.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{add}</EmptyContent>
          </Empty>
        ) : (
          <KbList
            items={docs.map((d) => ({
              id: d.id,
              name: d.title,
              chars: d.content.length,
              accounts: d.scope === "globale" ? null : accounts.filter((a) => d.accountIds.includes(a.id)),
              enabled: d.enabled,
              updated: formatDate(d.updatedAt),
            }))}
          />
        )}
      </section>
      {accounts.length > 0 && (
        <SettingsCard id="kb-peso" title="Quanto legge ogni casella" description="Documenti attivi, prima di ogni bozza. Più testo, più costo.">
          <ul className="space-y-3">
            {totals.map(({ account, chars, tokens }) => (
              <li key={account.id} className="flex items-center gap-3">
                <Stamp color={account.color} monogram={account.monogram} name={account.name} size="sm" decorative />
                <div className="min-w-0 flex-1">
                  <p className="text-sm">
                    {account.name}: {formatInt(chars)} caratteri, circa {formatInt(tokens)} token
                  </p>
                  <div aria-hidden className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-foreground/60" style={{ width: `${(chars / largest) * 100}%` }} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </SettingsCard>
      )}
    </div>
  );
}
