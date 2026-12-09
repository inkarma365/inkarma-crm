"use client";

/**
 * The list of conversations: header, search or bulk bar, rows (a `grid` with a roving tab stop:
 * ↑ ↓ move, ← → between the checkbox and the email, Invio opens, `x` selects), infinite scroll.
 */
import {
  AlarmClock,
  Archive,
  FolderInput,
  Keyboard,
  Mail,
  MailOpen,
  Menu,
  PenLine,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useLocale, useT } from "@/i18n/client";
import mailClient from "@/i18n/messages/mail-client";
import type { AccountCount } from "@/server/mail/queries";
import { neighbourRow, rowKey, type Row } from "./list-state";
import { MessageRow, type RowProps } from "./message-row";
import { MoveMenu, SnoozeMenu } from "./menus";
import { SearchBox } from "./search-box";
import { ListSkeleton } from "./skeletons";
import type { MailOperation } from "./use-mail-actions";
import type { MailList } from "./use-mail-list";
import { emptyListText, mailSearch, type MailScope, type MailSort } from "./url-state";

type Props = {
  title: string;
  scope: MailScope;
  q: string;
  sort: MailSort;
  list: MailList;
  accounts: AccountCount[];
  isAdmin: boolean;
  now: number;
  showSummaries: boolean;
  openKey: string | null;
  cursorKey: string | null;
  selected: ReadonlySet<string>;
  /** «Seleziona» on touch screens. */
  selectMode: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  searchRef: RefObject<HTMLInputElement | null>;
  onSearch: (q: string) => void;
  onSort: (sort: MailSort) => void;
  onOpen: (row: Row) => void;
  onCursor: (key: string) => void;
  onToggle: (key: string, range: boolean) => void;
  onSelectAll: (all: boolean) => void;
  onSelectMode: (on: boolean) => void;
  onSwipe: RowProps["onSwipe"];
  onBulk: (operation: MailOperation) => void;
  onCompose: () => void;
  onShowRail: () => void;
  onHelp: () => void;
};

export function MessageList(props: Props) {
  const t = useT(mailClient);
  const locale = useLocale();
  const { list, scope, q, selected, scrollRef } = props;
  const { items, status, nextCursor, held, loadMore } = list;
  const sentinel = useRef<HTMLDivElement>(null);
  const selecting = props.selectMode || selected.size > 0;
  const showStamp = scope.kind === "view" && props.accounts.length > 1;
  const tabKey = items.some((r) => rowKey(r) === props.cursorKey)
    ? props.cursorKey
    : items.some((r) => rowKey(r) === props.openKey)
      ? props.openKey
      : items[0]
        ? rowKey(items[0])
        : null;

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !nextCursor) return;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && void loadMore(), {
      root: scrollRef.current,
      rootMargin: "400px",
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [nextCursor, loadMore, scrollRef, items.length]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-row]");
    if (!row || e.altKey || e.ctrlKey || e.metaKey) return;
    const cell = (e.target as HTMLElement).closest<HTMLElement>("[data-cell]")?.dataset.cell ?? "open";
    const focusIn = (key: string, which: string) =>
      scrollRef.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"] [data-cell="${which}"]`)?.focus();
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const delta = { ArrowDown: 1, ArrowUp: -1, Home: -items.length, End: items.length }[e.key];
      const next = neighbourRow(items, row.dataset.row!, delta);
      if (!next) return;
      props.onCursor(rowKey(next));
      focusIn(rowKey(next), cell);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      focusIn(row.dataset.row!, e.key === "ArrowLeft" ? "select" : "open");
    }
  };

  return (
    <section aria-label={t("list.aria")} className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 border-b p-2">
        <div className="flex min-h-9 items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="size-11 shrink-0 md:size-8 @min-[840px]/mail:hidden"
            onClick={props.onShowRail}
            aria-label={t("shell.railTitle")}
          >
            <Menu aria-hidden />
          </Button>
          <h1 className="min-w-0 flex-1 truncate px-1 text-base font-semibold">{props.title}</h1>
          <Button
            variant="ghost"
            size="sm"
            className="h-11 md:hidden"
            aria-pressed={props.selectMode}
            onClick={() => props.onSelectMode(!props.selectMode)}
          >
            {props.selectMode ? t("list.done") : t("list.select")}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="hidden size-8 shrink-0 md:inline-flex"
            onClick={props.onHelp}
            aria-label={t("shortcuts.title")}
            title={t("list.shortcutsTitle")}
          >
            <Keyboard aria-hidden />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-11 shrink-0 md:size-8 @min-[840px]/mail:hidden"
            onClick={props.onCompose}
            aria-label={t("list.compose")}
          >
            <PenLine aria-hidden />
          </Button>
        </div>
        {selecting ? (
          <BulkBar {...props} />
        ) : (
          <SearchBox q={q} sort={props.sort} accounts={props.accounts} inputRef={props.searchRef} onSearch={props.onSearch} onSort={props.onSort} />
        )}
      </div>

      <div className="relative min-h-0 flex-1">
        {held > 0 && (
          <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center">
            <Button size="sm" className="pointer-events-auto rounded-full shadow-md" onClick={list.showHeld}>
              {t.plural("list.held", held)}
            </Button>
          </div>
        )}
        <p role="status" className="sr-only">
          {held > 0 ? t.plural("list.heldStatus", held) : ""}
        </p>
        <div ref={scrollRef} className="h-full overflow-x-hidden overflow-y-auto overscroll-contain">
          {status === "loading" ? (
            <ListSkeleton />
          ) : status === "error" ? (
            <div role="alert" className="space-y-3 p-6 text-center text-sm">
              <p>{list.error}</p>
              <Button variant="outline" onClick={list.retry}>
                {t("retry")}
              </Button>
            </div>
          ) : items.length === 0 ? (
            <div className="space-y-3 p-8 text-center text-sm text-muted-foreground">
              {props.accounts.length === 0 ? (
                <>
                  <p>{t("list.noMailbox")}</p>
                  {props.isAdmin ? (
                    <Button asChild>
                      <Link href="/posta/impostazioni/caselle/nuova">{t("list.connectMailbox")}</Link>
                    </Button>
                  ) : (
                    <p>{t("list.askAdmin")}</p>
                  )}
                </>
              ) : (
                <>
                  <p>{emptyListText(scope, q, locale)}</p>
                  {q.trim() && (
                    <Button variant="outline" onClick={() => props.onSearch("")}>
                      {t("list.clearSearch")}
                    </Button>
                  )}
                </>
              )}
            </div>
          ) : (
            <>
              <div role="grid" aria-label={props.title} aria-multiselectable onKeyDown={onKeyDown}>
                {items.map((row) => (
                  <MessageRow
                    key={rowKey(row)}
                    row={row}
                    href={mailSearch("", { m: row.id, q, sort: props.sort })}
                    open={rowKey(row) === props.openKey}
                    selected={selected.has(rowKey(row))}
                    selecting={selecting}
                    tabbable={rowKey(row) === tabKey}
                    showStamp={showStamp}
                    showSummary={props.showSummaries}
                    now={props.now}
                    onOpen={props.onOpen}
                    onFocusRow={props.onCursor}
                    onToggle={props.onToggle}
                    onSwipe={props.onSwipe}
                  />
                ))}
              </div>
              {nextCursor && (
                <div ref={sentinel} className="p-3 text-center">
                  <Button variant="ghost" size="sm" disabled={list.loadingMore} onClick={() => void loadMore()}>
                    {list.loadingMore ? t("loading") : t("list.loadMore")}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function BulkBar(props: Props) {
  const t = useT(mailClient);
  const rows = props.list.items.filter((r) => props.selected.has(rowKey(r)));
  const all = rows.length > 0 && rows.length === props.list.items.length;
  const accountIds = [...new Set(rows.map((r) => r.accountId))];
  const account = accountIds.length === 1 ? (props.accounts.find((a) => a.id === accountIds[0]) ?? null) : null;
  const inJunk = rows.length > 0 && rows.every((r) => r.folderUse === "junk");
  const inTrash = rows.length > 0 && rows.every((r) => r.folderUse === "trash");
  const none = rows.length === 0;
  const folderId = props.scope.kind === "account" ? props.scope.folderId : null;

  const action = (label: string, Icon: typeof Archive, onClick: () => void) => (
    <Button variant="ghost" size="icon" className="size-11 md:size-8" disabled={none} onClick={onClick} aria-label={label} title={label}>
      <Icon aria-hidden />
    </Button>
  );

  return (
    <div role="toolbar" aria-label={t("list.bulkAria")} className="flex flex-wrap items-center gap-0.5">
      <label className="flex min-h-11 cursor-pointer items-center gap-2 px-1.5 text-sm md:min-h-8">
        <Checkbox
          checked={all ? true : rows.length ? "indeterminate" : false}
          onCheckedChange={() => props.onSelectAll(!all)}
          aria-label={t("list.selectAll")}
        />
        <span aria-live="polite" className="tabular-nums">
          {t.plural("list.selected", rows.length)}
        </span>
      </label>
      <div className="ml-auto flex flex-wrap items-center gap-0.5">
        {action(t("act.archive"), Archive, () => props.onBulk({ type: "archive" }))}
        {action(inTrash ? t("act.deleteForever") : t("act.delete"), Trash2, () => props.onBulk({ type: inTrash ? "deleteForever" : "trash" }))}
        {action(t("act.markRead"), MailOpen, () => props.onBulk({ type: "read", seen: true }))}
        {action(t("act.markUnread"), Mail, () => props.onBulk({ type: "read", seen: false }))}
        <MoveMenu account={account} currentFolderId={folderId} onMove={(folder, label) => props.onBulk({ type: "move", folder, label })}>
          <Button variant="ghost" size="icon" className="size-11 md:size-8" disabled={none} aria-label={t("act.move")} title={t("act.move")}>
            <FolderInput aria-hidden />
          </Button>
        </MoveMenu>
        {inJunk
          ? action(t("act.notSpam"), ShieldCheck, () => props.onBulk({ type: "notSpam" }))
          : action(t("act.spam"), ShieldAlert, () => props.onBulk({ type: "spam" }))}
        <SnoozeMenu onSnooze={(until) => props.onBulk({ type: "snooze", until })}>
          <Button variant="ghost" size="icon" className="size-11 md:size-8" disabled={none} aria-label={t("act.snooze")} title={t("act.snooze")}>
            <AlarmClock aria-hidden />
          </Button>
        </SnoozeMenu>
        <Button
          variant="ghost"
          size="icon"
          className="size-11 md:size-8"
          onClick={() => {
            props.onSelectMode(false);
            props.onSelectAll(false);
          }}
          aria-label={t("list.clearSelection")}
          title={t("list.clearSelectionTitle")}
        >
          <X aria-hidden />
        </Button>
      </div>
    </div>
  );
}
