"use client";

/**
 * The mailbox column: «Scrivi», the views, the mailboxes with their folders. `sheet` is always
 * full; the column shrinks to stamps and icons below 1100 px of available width (names stay
 * readable by screen readers and as tooltips).
 */
import {
  AlarmClock,
  Archive,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FilePen,
  FileText,
  Folder,
  Hourglass,
  Inbox,
  Mails,
  MailX,
  Newspaper,
  PanelLeftOpen,
  PenLine,
  Reply,
  Send,
  Settings,
  ShieldAlert,
  Stamp as StampIcon,
  Star,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Stamp } from "@/components/mail/primitives";
import { Button } from "@/components/ui/button";
import { MAIL_VIEWS, mailViewHref, type MailView, type SpecialUse } from "@/domain/mail/types";
import { useLocale, useT } from "@/i18n/client";
import mailClient from "@/i18n/messages/mail-client";
import { cn } from "@/lib/utils";
import type { AccountCount, MailCounts } from "@/server/mail/queries";
import { folderTree } from "./format";
import { folderLabel, scopeHref, type MailScope } from "./url-state";

const VIEW_ICONS: Record<MailView, LucideIcon> = {
  arrivo: Mails,
  approvare: StampIcon,
  bozze: FilePen,
  importanti: CircleAlert,
  rispondere: Reply,
  attesa: Hourglass,
  stella: Star,
  rimandate: AlarmClock,
  newsletter: Newspaper,
  spam: ShieldAlert,
};

const FOLDER_ICONS: Record<SpecialUse, LucideIcon> = {
  inbox: Inbox,
  sent: Send,
  drafts: FileText,
  archive: Archive,
  junk: ShieldAlert,
  trash: Trash2,
  altro: Folder,
};

type Variant = "column" | "sheet";

/** Classes that differ between the compressed column and the full one. */
const look = (variant: Variant) =>
  variant === "sheet"
    ? { label: "", item: "justify-start gap-2.5 px-2.5", count: "ml-auto", only: "hidden", full: "" }
    : {
        label: "sr-only @min-[1100px]/mail:not-sr-only",
        item: "justify-center gap-0 px-0 @min-[1100px]/mail:justify-start @min-[1100px]/mail:gap-2.5 @min-[1100px]/mail:px-2.5",
        count:
          "absolute top-0.5 right-0.5 text-[10px] @min-[1100px]/mail:static @min-[1100px]/mail:ml-auto @min-[1100px]/mail:text-xs",
        only: "@min-[1100px]/mail:hidden",
        full: "hidden @min-[1100px]/mail:flex",
      };

const ITEM =
  "relative flex min-h-11 w-full items-center rounded-md text-[13px] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring md:min-h-8";
const ACTIVE = "bg-muted font-medium text-foreground";

type Props = {
  counts: MailCounts;
  scope: MailScope;
  isAdmin: boolean;
  variant: Variant;
  onCompose: () => void;
  onNavigate?: () => void;
  /** Opens the full column in a panel (compressed column only). */
  onExpand?: () => void;
};

export function MailRail({ counts, scope, isAdmin, variant, onCompose, onNavigate, onExpand }: Props) {
  const t = useT(mailClient);
  const v = look(variant);
  return (
    <nav aria-label={t("shell.railTitle")} className="flex h-full min-h-0 flex-col">
      <div className="space-y-1 p-2">
        {onExpand && (
          <Button variant="ghost" size="sm" className={cn("w-full", v.only)} onClick={onExpand} title={t("rail.expand")}>
            <PanelLeftOpen aria-hidden />
            <span className="sr-only">{t("rail.expand")}</span>
          </Button>
        )}
        <Button className={cn("h-11 w-full md:h-9", v.item)} onClick={onCompose} title={t("rail.composeTitle")}>
          <PenLine aria-hidden />
          <span className={v.label}>{t("list.compose")}</span>
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <ul aria-label={t("rail.views")} className="space-y-0.5">
          {MAIL_VIEWS.map((view) => {
            const Icon = VIEW_ICONS[view.slug];
            const active = scope.kind === "view" && scope.view === view.slug;
            const count = counts.views[view.slug];
            const assistant = view.slug === "approvare";
            return (
              <li key={view.slug}>
                <Link
                  href={mailViewHref(view.slug)}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  title={t(`views.${view.slug}`)}
                  className={cn(ITEM, v.item, active && ACTIVE, assistant && "text-brand")}
                >
                  <Icon aria-hidden className="size-4 shrink-0" />
                  <span className={cn("truncate", v.label)}>{t(`views.${view.slug}`)}</span>
                  {count > 0 && (
                    <span className={cn("tabular-nums", assistant ? "font-semibold text-brand" : "text-muted-foreground", v.count)}>
                      <span aria-hidden>{count}</span>
                      <span className="sr-only">
                        {assistant || view.slug === "bozze"
                          ? t.plural("rail.srDrafts", count)
                          : view.slug === "arrivo" || view.slug === "importanti" || view.slug === "newsletter"
                            ? t.plural("rail.srUnread", count)
                            : t.plural("rail.srConversations", count)}
                      </span>
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>

        <p className={cn("mt-4 mb-1 px-2.5 text-xs font-medium text-muted-foreground", v.label)} id={`caselle-${variant}`}>
          {t("rail.mailboxes")}
        </p>
        {counts.accounts.length === 0 ? (
          <p className={cn("px-2.5 text-xs text-muted-foreground", v.full)}>{t("list.noMailbox")}</p>
        ) : (
          <ul aria-labelledby={`caselle-${variant}`} className="space-y-0.5">
            {counts.accounts.map((account) => (
              <AccountItem
                key={account.id}
                account={account}
                scope={scope}
                isAdmin={isAdmin}
                variant={variant}
                onNavigate={onNavigate}
              />
            ))}
          </ul>
        )}
      </div>
      <ul className="space-y-0.5 border-t p-2">
        <li>
          <Link href="/posta/iscrizioni" onClick={onNavigate} title={t("rail.subscriptions")} className={cn(ITEM, v.item)}>
            <MailX aria-hidden className="size-4 shrink-0" />
            <span className={v.label}>{t("rail.subscriptions")}</span>
          </Link>
        </li>
        {isAdmin && (
          <li>
            <Link href="/posta/impostazioni" onClick={onNavigate} title={t("rail.settingsTitle")} className={cn(ITEM, v.item)}>
              <Settings aria-hidden className="size-4 shrink-0" />
              <span className={v.label}>{t("rail.settings")}</span>
            </Link>
          </li>
        )}
      </ul>
    </nav>
  );
}

function AccountItem({
  account,
  scope,
  isAdmin,
  variant,
  onNavigate,
}: {
  account: AccountCount;
  scope: MailScope;
  isAdmin: boolean;
  variant: Variant;
  onNavigate?: () => void;
}) {
  const t = useT(mailClient);
  const locale = useLocale();
  const v = look(variant);
  const current = scope.kind === "account" && scope.accountId === account.id;
  const [open, setOpen] = useState(current);
  const folders = folderTree(account.folders);
  const problem = account.error ? `${account.error}${isAdmin ? t("rail.problemSuffix") : ""}` : null;
  const listId = `cartelle-${variant}-${account.id}`;

  return (
    <li>
      <div className="relative flex items-center">
        <Link
          href={scopeHref({ kind: "account", accountId: account.id, folderId: null })}
          onClick={onNavigate}
          aria-current={current && !scope.folderId ? "page" : undefined}
          title={account.name}
          className={cn(ITEM, v.item, "min-w-0 flex-1", current && !scope.folderId && ACTIVE)}
        >
          <Stamp color={account.color} monogram={account.monogram} name={account.name} size="md" decorative />
          <span className={cn("truncate", v.label)}>{account.name}</span>
          {account.unread > 0 && (
            <span className={cn("text-muted-foreground tabular-nums", v.count)}>
              <span aria-hidden>{account.unread}</span>
              <span className="sr-only">{t.plural("rail.srUnread", account.unread)}</span>
            </span>
          )}
        </Link>
        {problem &&
          (isAdmin ? (
            <Link
              href={`/posta/impostazioni/caselle/${account.id}`}
              onClick={onNavigate}
              title={problem}
              aria-label={`${account.name}: ${problem}`}
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring",
                variant === "column" && "absolute -top-0.5 left-0 @min-[1100px]/mail:static",
              )}
            >
              <span aria-hidden className="size-2 rounded-full bg-destructive" />
            </Link>
          ) : (
            <span
              role="img"
              title={problem}
              aria-label={`${account.name}: ${problem}`}
              className={cn(
                "grid size-6 shrink-0 place-items-center",
                variant === "column" && "absolute -top-0.5 left-0 @min-[1100px]/mail:static",
              )}
            >
              <span aria-hidden className="size-2 rounded-full bg-destructive" />
            </span>
          ))}
        {folders.length > 0 && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-label={t("rail.foldersOf", { name: account.name })}
            onClick={() => setOpen((o) => !o)}
            className={cn(
              "grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring md:size-7",
              v.full,
              v.full && "items-center justify-center",
            )}
          >
            {open ? <ChevronDown aria-hidden className="size-4" /> : <ChevronRight aria-hidden className="size-4" />}
          </button>
        )}
      </div>
      {open && (
        <ul id={listId} className={cn("flex-col", v.full || "flex")}>
          {folders.map(({ folder, depth }) => {
            const Icon = FOLDER_ICONS[folder.specialUse];
            const active = current && scope.folderId === folder.id;
            return (
              <li key={folder.id}>
                <Link
                  href={scopeHref({ kind: "account", accountId: account.id, folderId: folder.id })}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(ITEM, "gap-2 pr-2.5 text-muted-foreground", active && ACTIVE)}
                  style={{ paddingLeft: `${2.25 + depth * 0.875}rem` }}
                >
                  <Icon aria-hidden className="size-3.5 shrink-0" />
                  <span className="truncate">{folderLabel(folder, locale)}</span>
                  {folder.unread > 0 && (
                    <span className="ml-auto text-xs tabular-nums">
                      <span aria-hidden>{folder.unread}</span>
                      <span className="sr-only">{t.plural("rail.srUnread", folder.unread)}</span>
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
