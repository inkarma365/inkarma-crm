"use client";

import { CircleAlert, CircleCheck, CircleDashed, CirclePause } from "lucide-react";
import Link from "next/link";
import { reorderAccountsAction } from "@/app/(app)/posta/impostazioni/caselle/actions";
import { Stamp } from "@/components/mail/primitives";
import { Button } from "@/components/ui/button";
import type { MailboxColor } from "@/domain/mail/types";
import { cn } from "@/lib/utils";
import accounts from "@/i18n/messages/mailset-accounts";
import { useT } from "@/i18n/client";
import type { SyncSummary } from "./logic";
import { SortableRows } from "./sortable-rows";

export type AccountListItem = {
  id: string;
  name: string;
  email: string;
  color: MailboxColor;
  monogram: string;
  unread: number;
  sync: SyncSummary;
};

const SYNC_ICON = { ok: CircleCheck, errore: CircleAlert, attesa: CircleDashed, spenta: CirclePause } as const;

export function AccountList({ items }: { items: AccountListItem[] }) {
  const t = useT(accounts);
  return (
    <SortableRows items={items} label={t("list.sortLabel")} nameOf={(a) => a.name} onReorder={reorderAccountsAction}>
      {(a) => {
        const Icon = SYNC_ICON[a.sync.tone];
        return (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 py-1">
            <Stamp color={a.color} monogram={a.monogram} name={a.name} size="lg" decorative />
            <div className="min-w-0 flex-1 basis-44">
              <p className="truncate">
                <Link href={`/posta/impostazioni/caselle/${a.id}`} className="font-medium underline-offset-4 hover:underline">
                  {a.name}
                </Link>
                {a.unread > 0 && (
                  <span className="ml-2 text-xs text-muted-foreground tabular-nums">
                    {t.plural("list.unread", a.unread)}
                  </span>
                )}
              </p>
              <p className="truncate text-sm text-muted-foreground">{a.email}</p>
              <p className={cn("flex items-start gap-1.5 text-xs", a.sync.tone === "errore" ? "text-destructive" : "text-muted-foreground")}>
                <Icon className="mt-px size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0">
                  {a.sync.label}
                  {a.sync.tone === "errore" && (
                    <>
                      {" · "}
                      <Link href={`/posta/impostazioni/caselle/${a.id}?scheda=server`} className="underline underline-offset-2">
                        {t("list.checkServer")}
                      </Link>
                    </>
                  )}
                </span>
              </p>
            </div>
            <div className="flex gap-2">
              <Button asChild variant="outline" className="h-11 md:h-8">
                <Link href={`/posta/casella/${a.id}`} aria-label={t("list.openMailAria", { name: a.name })}>
                  {t("list.open")}
                </Link>
              </Button>
              <Button asChild variant="ghost" className="h-11 md:h-8">
                <Link href={`/posta/impostazioni/caselle/${a.id}`} aria-label={t("list.settingsAria", { name: a.name })}>
                  {t("list.settings")}
                </Link>
              </Button>
            </div>
          </div>
        );
      }}
    </SortableRows>
  );
}
