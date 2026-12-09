"use client";

/**
 * The three panes of «Posta». The URL is the state (view in the path, `?m=`, `?q=`, `?ordine=`),
 * changed with the history API so that moving between emails never reloads the page.
 */
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openCompose } from "@/components/mail/compose/compose-dock";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { DraftKind } from "@/domain/mail/types";
import { useLocale, useT } from "@/i18n/client";
import mailClient from "@/i18n/messages/mail-client";
import { cn } from "@/lib/utils";
import type { MailCounts, MessagePage } from "@/server/mail/queries";
import { focusAssistant } from "./focus-assistant";
import { focusMessage } from "./format";
import { useMailShortcuts, type MailCommand } from "./keyboard";
import { neighbourRow, rangeKeys, rowAfterRemoval, rowKey, rowOfMessage, type Row } from "./list-state";
import { ListResizer, useListWidth } from "./list-width";
import { MessageList } from "./message-list";
import { MailRail } from "./rail";
import { Reader } from "./reader";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { targetOfRow, useMailActions, type MailOperation, type Target } from "./use-mail-actions";
import { useMail } from "./use-mail-events";
import { useMailList } from "./use-mail-list";
import { useThread } from "./use-thread";
import { mailSearch, readUrlState, scopeTitle, type MailScope, type MailSort } from "./url-state";

type Props = {
  scope: MailScope;
  initial: { key: string; page: MessagePage };
  counts: MailCounts;
  showSummaries: boolean;
  aiConfigured: boolean;
  isAdmin: boolean;
  now: number;
};

const NOTHING: ReadonlySet<string> = new Set();

/** The open email has an address; leaving it goes «back», so the phone's back button works. */
function openUrl(id: string) {
  const { pathname, search } = window.location;
  const url = pathname + mailSearch(search, { m: id });
  // a fresh object every time: passing history.state back would stop Next from seeing the change
  if (new URLSearchParams(search).has("m")) {
    window.history.replaceState(window.history.state?.mailReader ? { mailReader: true } : null, "", url);
  } else window.history.pushState({ mailReader: true }, "", url);
}

function closeUrl() {
  const { pathname, search } = window.location;
  if (!new URLSearchParams(search).has("m")) return;
  if (window.history.state?.mailReader) window.history.back();
  else window.history.replaceState(null, "", pathname + mailSearch(search, { m: null }));
}

function replaceListUrl(patch: { q?: string; sort?: MailSort }) {
  const { pathname, search } = window.location;
  window.history.replaceState(
    window.history.state?.mailReader ? { mailReader: true } : null,
    "",
    pathname + mailSearch(search, patch),
  );
}

/** A value that changes once a minute, so «9:41» turns into «ieri» while the page stays open. */
function useNow(initial: number): number {
  const [now, setNow] = useState(initial);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function MailClient({ scope, initial, counts: serverCounts, showSummaries, aiConfigured, isAdmin, now: serverNow }: Props) {
  const t = useT(mailClient);
  const locale = useLocale();
  const router = useRouter();
  const url = readUrlState(useSearchParams());
  const now = useNow(serverNow);

  const { counts: liveCounts, seedCounts } = useMail();
  useEffect(() => seedCounts(serverCounts), [serverCounts, seedCounts]);
  const counts = liveCounts ?? serverCounts;

  const root = useRef<HTMLDivElement>(null);
  const readerPane = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const list = useMailList(scope, { q: url.q, sort: url.sort }, initial, scroll);
  const thread = useThread(url.m);

  const opened = thread.data?.thread ?? null;
  const row = url.m
    ? (rowOfMessage(list.items, url.m) ??
      (opened ? (list.items.find((r) => rowKey(r) === `${opened.account.id}:${opened.threadId}`) ?? null) : null))
    : null;
  const openKey = row ? rowKey(row) : opened ? `${opened.account.id}:${opened.threadId}` : null;

  const [cursor, setCursor] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ list: string; keys: ReadonlySet<string> }>({ list: "", keys: NOTHING });
  const selected = selection.list === list.key ? selection.keys : NOTHING;
  const [selectMode, setSelectMode] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [confirm, setConfirm] = useState<{ operation: MailOperation; targets: Target[] } | null>(null);
  const anchor = useRef<string | null>(null);
  const width = useListWidth();

  /** Latest values for the callbacks that must keep their identity (memoised rows, timers). */
  const latest = useRef({ items: list.items, openKey, cursor, selected, listKey: list.key, row, opened, m: url.m });
  useEffect(() => {
    latest.current = { items: list.items, openKey, cursor, selected, listKey: list.key, row, opened, m: url.m };
  });

  const singlePane = () => !window.matchMedia("(min-width: 768px)").matches || (root.current?.clientWidth ?? 0) < 640;

  const select = useCallback((keys: ReadonlySet<string>) => setSelection({ list: latest.current.listKey, keys }), []);

  const open = useCallback((target: Row) => {
    setCursor(rowKey(target));
    openUrl(target.id);
  }, []);

  const onLeaving = useCallback(
    (gone: ReadonlySet<string>) => {
      const { items, openKey: current, cursor: at, selected: chosen } = latest.current;
      if (current && gone.has(current)) {
        const next = singlePane() ? null : rowAfterRemoval(items, current, gone);
        if (next) open(next);
        else closeUrl();
      } else if (at && gone.has(at)) {
        const next = rowAfterRemoval(items, at, gone);
        setCursor(next ? rowKey(next) : null);
      }
      if (chosen.size) select(new Set([...chosen].filter((k) => !gone.has(k))));
    },
    [open, select],
  );

  const run = useMailActions(scope, list, thread, !!url.q.trim(), onLeaving);

  /** Every action goes through here: deleting for good asks first. */
  const perform = useCallback(
    (operation: MailOperation, targets: Target[]) => {
      if (!targets.length) return;
      const inTrash = targets.every((t) => t.folderUse === "trash");
      if (operation.type === "deleteForever" || (operation.type === "trash" && inTrash)) {
        setConfirm({ operation: { type: "deleteForever" }, targets });
        return;
      }
      void run(operation, targets);
    },
    [run],
  );

  /** The open conversation as a target: its row, or the messages of its folder. */
  const openTarget = useCallback((): Target | null => {
    const { row: current, opened: conversation } = latest.current;
    if (current) return targetOfRow(current);
    if (!conversation) return null;
    const first = conversation.messages.find((m) => m.id === conversation.openedId) ?? conversation.messages.at(-1)!;
    return {
      key: `${conversation.account.id}:${conversation.threadId}`,
      ids: conversation.messages.filter((m) => m.folderId === first.folderId).map((m) => m.id),
      folderUse: first.folderUse,
    };
  }, []);

  const onReaderOperation = useCallback(
    (operation: MailOperation, ids?: string[]) => {
      const target = openTarget();
      if (target) perform(operation, [ids ? { ...target, ids } : target]);
    },
    [openTarget, perform],
  );

  const selectedRows = () => latest.current.items.filter((r) => latest.current.selected.has(rowKey(r)));

  const onToggle = useCallback(
    (key: string, range: boolean) => {
      const { items, selected: chosen } = latest.current;
      const next = new Set(chosen);
      if (range && anchor.current) {
        for (const k of rangeKeys(items, anchor.current, key)) next.add(k);
      } else if (next.has(key)) next.delete(key);
      else next.add(key);
      anchor.current = key;
      select(next);
    },
    [select],
  );

  const onSwipe = useCallback(
    (target: Row, direction: "left" | "right") => {
      perform(direction === "left" ? { type: "archive" } : { type: "read", seen: !target.seen }, [targetOfRow(target)]);
    },
    [perform],
  );

  const compose = () => openCompose({ kind: "nuova", accountId: scope.kind === "account" ? scope.accountId : undefined });

  const focusRow = (key: string) =>
    scroll.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"] [data-cell="open"]`)?.focus();

  // one pane at a time: the focus follows the pane
  const previous = useRef(url.m);
  useEffect(() => {
    const before = previous.current;
    previous.current = url.m;
    if (before === url.m || !singlePane()) return;
    if (url.m) readerPane.current?.focus();
    else if (latest.current.cursor) focusRow(latest.current.cursor);
  }, [url.m]);

  const command = (name: MailCommand): boolean => {
    const { items, cursor: at, selected: chosen, row: current, opened: conversation, m } = latest.current;
    const cursorRow = items.find((r) => rowKey(r) === (at ?? latest.current.openKey)) ?? null;
    const inList = !!scroll.current?.contains(document.activeElement);
    // keys follow the row with the focus; without it, the open email
    const fromList = !!cursorRow && (!m || (inList && rowKey(cursorRow) !== latest.current.openKey));
    /** What a key acts on: the selection, else the focused row or the open email. */
    const targets = (): Target[] => {
      if (chosen.size) return selectedRows().map(targetOfRow);
      const target = fromList ? targetOfRow(cursorRow!) : m ? openTarget() : null;
      return target ? [target] : [];
    };
    const act = (operation: MailOperation) => {
      const list = targets();
      perform(operation, list);
      return list.length > 0;
    };
    const reply = (kind: DraftKind) => {
      if (m && conversation && !fromList) {
        openCompose({ kind, accountId: conversation.account.id, replyToMessageId: focusMessage(conversation).id });
      } else if (cursorRow) {
        openCompose({ kind, accountId: cursorRow.accountId, replyToMessageId: cursorRow.id });
      } else return false;
      return true;
    };

    switch (name) {
      case "help":
        setHelpOpen(true);
        return true;
      case "compose":
        compose();
        return true;
      case "search":
        if (!search.current) return false;
        if (m && singlePane()) closeUrl();
        search.current.focus();
        return true;
      case "next":
      case "prev": {
        const next = neighbourRow(items, at ?? latest.current.openKey, name === "next" ? 1 : -1);
        if (!next) return false;
        setCursor(rowKey(next));
        if (m) openUrl(next.id);
        if (!m || inList) focusRow(rowKey(next));
        scroll.current?.querySelector(`[data-row="${CSS.escape(rowKey(next))}"]`)?.scrollIntoView({ block: "nearest" });
        if (next === items.at(-1)) void list.loadMore();
        return true;
      }
      case "open":
        if (!cursorRow) return false;
        open(cursorRow);
        return true;
      case "back":
        if (!m) return false;
        closeUrl();
        if (!singlePane() && latest.current.openKey) focusRow(latest.current.openKey);
        return true;
      case "escape":
        if (chosen.size || selectMode) {
          select(NOTHING);
          setSelectMode(false);
          return true;
        }
        if (!m) return false;
        closeUrl();
        return true;
      case "archive":
        return act({ type: "archive" });
      case "trash":
        return act({ type: "trash" });
      case "spam":
        return act({ type: "spam" });
      case "star": {
        const flagged = chosen.size
          ? selectedRows().every((r) => r.flagged)
          : fromList
            ? cursorRow!.flagged
            : (current?.flagged ?? !!conversation?.messages.some((msg) => msg.flagged));
        return act({ type: "star", flagged: !flagged });
      }
      case "select":
        if (!cursorRow) return false;
        onToggle(rowKey(cursorRow), false);
        return true;
      case "reply":
        return reply("risposta");
      case "replyAll":
        return reply("risposta_tutti");
      case "forward":
        return reply("inoltro");
      case "assistant":
        if (m) focusAssistant();
        else if (cursorRow) open(cursorRow);
        else return false;
        return true;
      case "goInbox":
        router.push("/posta");
        return true;
      case "goApprove":
        router.push("/posta/approvare");
        return true;
    }
  };
  useMailShortcuts(command);

  const title = scopeTitle(scope, counts.accounts, locale);
  const rail = useMemo(() => ({ counts, scope, isAdmin }), [counts, scope, isAdmin]);
  const confirmCount = new Set(confirm?.targets.flatMap((t) => t.ids)).size;

  return (
    <div
      ref={root}
      className="@container/mail relative flex h-full min-h-0 overflow-hidden"
      style={{ "--list-w": `${width}px` } as React.CSSProperties}
    >
      <div className="hidden w-16 shrink-0 border-r @min-[840px]/mail:block @min-[1100px]/mail:w-62">
        <MailRail {...rail} variant="column" onCompose={compose} onExpand={() => setRailOpen(true)} />
      </div>

      <div
        className={cn(
          "w-full min-w-0 shrink-0 border-r md:@min-[640px]/mail:w-80 md:@min-[840px]/mail:w-90 md:@min-[1100px]/mail:w-(--list-w)",
          // one pane: the list stays underneath, so its scroll position survives
          url.m && "invisible md:@min-[640px]/mail:visible",
        )}
      >
        <MessageList
          title={title}
          scope={scope}
          q={url.q}
          sort={url.sort}
          list={list}
          accounts={counts.accounts}
          isAdmin={isAdmin}
          now={now}
          showSummaries={showSummaries}
          openKey={openKey}
          cursorKey={cursor}
          selected={selected}
          selectMode={selectMode}
          scrollRef={scroll}
          searchRef={search}
          onSearch={(q) => replaceListUrl({ q })}
          onSort={(sort) => replaceListUrl({ sort })}
          onOpen={open}
          onCursor={setCursor}
          onToggle={onToggle}
          onSelectAll={(all) => select(all ? new Set(list.items.map(rowKey)) : NOTHING)}
          onSelectMode={(on) => {
            setSelectMode(on);
            if (!on) select(NOTHING);
          }}
          onSwipe={onSwipe}
          onBulk={(operation) => perform(operation, selectedRows().map(targetOfRow))}
          onCompose={compose}
          onShowRail={() => setRailOpen(true)}
          onHelp={() => setHelpOpen(true)}
        />
      </div>
      <ListResizer width={width} />

      <div
        ref={readerPane}
        tabIndex={-1}
        className={cn(
          "min-w-0 flex-1 bg-background outline-none",
          url.m ? "absolute inset-0 z-10 md:@min-[640px]/mail:static" : "hidden md:@min-[640px]/mail:block",
        )}
      >
        <Reader
          messageId={url.m}
          thread={thread}
          row={row}
          accounts={counts.accounts}
          aiConfigured={aiConfigured}
          now={now}
          onBack={closeUrl}
          onOperation={onReaderOperation}
        />
      </div>
      <p role="status" className="sr-only">
        {opened ? t("shell.opened", { subject: opened.subject || t("shell.noSubject") }) : ""}
      </p>

      <Sheet open={railOpen} onOpenChange={setRailOpen}>
        <SheetContent side="left" className="w-72 gap-0 p-0 pt-10">
          <SheetHeader className="sr-only">
            <SheetTitle>{t("shell.railTitle")}</SheetTitle>
            <SheetDescription>{t("shell.railDescription")}</SheetDescription>
          </SheetHeader>
          <MailRail
            {...rail}
            variant="sheet"
            onCompose={() => {
              setRailOpen(false);
              compose();
            }}
            onNavigate={() => setRailOpen(false)}
          />
        </SheetContent>
      </Sheet>

      <ShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} />

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("shell.confirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmCount > 1 ? t.plural("shell.confirmMany", confirmCount) : t("shell.confirmOne")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (confirm) void run(confirm.operation, confirm.targets);
              }}
            >
              {t("shell.deleteForever")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
