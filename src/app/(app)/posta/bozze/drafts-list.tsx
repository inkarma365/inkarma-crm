"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { openCompose } from "@/components/mail/compose/compose-dock";
import { MailTime, Stamp } from "@/components/mail/primitives";
import type { DraftKind, DraftStatus, MailboxColor } from "@/domain/mail/types";
import { romeTime } from "@/domain/rome-time";
import { useLocale, useT } from "@/i18n/client";
import { INTL_TAG, type Locale } from "@/i18n/locales";
import labels from "@/i18n/messages/labels";
import mailDesk from "@/i18n/messages/mail-desk";
import { tFor } from "@/i18n/translate";
import { cn } from "@/lib/utils";

export type DraftRowData = {
  id: string;
  kind: DraftKind;
  status: DraftStatus;
  subject: string;
  to: string[];
  error: string | null;
  sendAt: number | null;
  updatedAt: number;
  account: { name: string; color: MailboxColor; monogram: string };
};

function statusText(row: DraftRowData, locale: Locale): string {
  if (row.status === "programmata" && row.sendAt) {
    const at = new Date(row.sendAt);
    const date = new Intl.DateTimeFormat(INTL_TAG[locale], { timeZone: "Europe/Rome", day: "numeric", month: "short" }).format(at);
    return tFor(mailDesk, locale)("drafts.sendsAt", { date, time: romeTime(at) });
  }
  return tFor(labels, locale)(`mail.draftStatus.${row.status}`);
}

export function DraftsList({ rows }: { rows: DraftRowData[] }) {
  const t = useT(mailDesk);
  const locale = useLocale();
  const router = useRouter();
  // counts change on every mail event (E dispatches `mail:counts`): the list follows
  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener("mail:counts", refresh);
    return () => window.removeEventListener("mail:counts", refresh);
  }, [router]);

  if (!rows.length) {
    return (
      <p className="rounded-xl border border-dashed px-6 py-12 text-center text-sm text-muted-foreground">
        {t("drafts.empty")}
      </p>
    );
  }
  return (
    <ul aria-label={t("drafts.title")} className="divide-y overflow-hidden rounded-xl border bg-card">
      {rows.map((row) => (
        <li key={row.id}>
          <button
            type="button"
            onClick={() => openCompose({ kind: row.kind, draftId: row.id })}
            className="flex w-full items-start gap-3 px-4 py-3 text-left outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <Stamp color={row.account.color} monogram={row.account.monogram} name={row.account.name} size="sm" className="mt-0.5" />
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="flex items-baseline gap-2">
                <span className="truncate text-sm font-medium">{row.subject || t("noSubject")}</span>
                <MailTime date={row.updatedAt} className="ml-auto shrink-0" />
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {row.to.length ? t("drafts.to", { names: row.to.join(", ") }) : t("drafts.noRecipients")}
              </span>
              <span
                className={cn(
                  "text-xs font-medium",
                  row.status === "errore" ? "text-destructive" : row.status === "programmata" ? "text-brand" : "text-muted-foreground",
                )}
              >
                {statusText(row, locale)}
                {row.status === "errore" && row.error ? ` · ${row.error}` : ""}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
